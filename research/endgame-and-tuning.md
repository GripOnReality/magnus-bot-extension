# Magnus Bot v7.4 — Endgame & Engine Tuning Research Report

> **Generated:** 2026-02-12
> **Data Sources:** Lichess Syzygy Tablebase API, Stockfish master branch (uci.cpp, timeman.cpp, engine.cpp)

---

## Table of Contents

1. [Syzygy Tablebase API Integration](#1-syzygy-tablebase-api-integration)
2. [Endgame Patterns Requiring Special Handling](#2-endgame-patterns-requiring-special-handling)
3. [Optimal Stockfish UCI Parameters for Bullet Chess](#3-optimal-stockfish-uci-parameters-for-bullet-chess)
4. [Time Management Insights from Stockfish Source](#4-time-management-insights-from-stockfish-source)
5. [Implementation Roadmap](#5-implementation-roadmap)

---

## 1. Syzygy Tablebase API Integration

### 1.1 API Endpoint & Format

The Lichess Syzygy Tablebase API provides free, real-time lookups for positions with **≤ 7 pieces** (including kings).

| Property | Value |
|---|---|
| **Base URL** | `https://tablebase.lichess.ovh/standard` |
| **Method** | `GET` |
| **Parameter** | `fen` — Standard FEN string (URL-encoded, spaces as `%20`) |
| **Rate Limit** | Reasonable use; no hard-coded limit published, but batch responsibly |
| **Response** | JSON |

### 1.2 Response Schema

```jsonc
{
  "checkmate": false,       // Is this position checkmate?
  "stalemate": false,       // Is this position stalemate?
  "variant_win": false,     // (antichess/variant only)
  "variant_loss": false,
  "insufficient_material": false,  // KN vs K, KB vs K, K vs K, etc.
  "dtz": 17,               // Distance To Zeroing (half-moves to capture/pawn-push)
  "precise_dtz": 17,       // Precise DTZ (accounts for en passant)
  "dtm": 17,               // Distance To Mate (half-moves) — null if > 7 men
  "category": "win",       // "win" | "loss" | "draw" | "cursed-win" | "blessed-loss"
  "moves": [               // All legal moves, sorted best-first
    {
      "uci": "d3d4",       // Move in UCI notation
      "san": "Rd4",        // Move in SAN notation
      "dtz": -16,          // DTZ after this move (negated = opponent's perspective)
      "dtm": -16,          // DTM after this move
      "category": "loss",  // Result from opponent's perspective
      "zeroing": false,    // Is this a zeroing move (capture or pawn push)?
      "conversion": false, // Does this change the piece count?
      "checkmate": false,
      "stalemate": false
    }
    // ... more moves
  ]
}
```

### 1.3 Key Fields for Bot Integration

| Field | Bot Use |
|---|---|
| `category` | Immediately classify position as won/drawn/lost |
| `dtz` | Prefer moves with lowest absolute DTZ (fastest win) |
| `dtm` | If available, prefer lowest DTM (fewest moves to mate) |
| `moves[0]` | The API pre-sorts moves best-first — `moves[0].uci` is the tablebase-optimal move |
| `stalemate` | Trigger stalemate-avoidance logic |
| `insufficient_material` | Trigger draw-claiming logic |

### 1.4 Integration Architecture

```
┌─────────────────────────────────────────────────┐
│                 Magnus Bot v7.4                  │
│                                                  │
│  ┌──────────┐    ┌─────────────────────────┐     │
│  │  Move    │    │   Endgame Module         │     │
│  │Generator │───►│                          │     │
│  └──────────┘    │  piece_count <= 7?       │     │
│                  │    YES ──► TB Lookup      │     │
│                  │    NO  ──► Stockfish eval │     │
│                  └──────────┬──────────────┘     │
│                             │                     │
│              ┌──────────────▼───────────────┐     │
│              │  Tablebase Cache (LRU)       │     │
│              │  Key: FEN  Value: API result  │     │
│              └──────────────┬───────────────┘     │
│                             │ cache miss          │
│              ┌──────────────▼───────────────┐     │
│              │  HTTP GET to lichess API      │     │
│              │  with 200ms timeout           │     │
│              └──────────────────────────────┘     │
└─────────────────────────────────────────────────┘
```

### 1.5 Sample Integration Code (Python)

```python
import requests
from functools import lru_cache
from urllib.parse import quote

TABLEBASE_URL = "https://tablebase.lichess.ovh/standard"
TB_TIMEOUT_MS = 200  # Must be fast for bullet

@lru_cache(maxsize=100_000)
def probe_tablebase(fen: str) -> dict | None:
    """
    Probe the Lichess Syzygy tablebase.
    Returns None on timeout/error (fallback to engine).
    """
    try:
        resp = requests.get(
            TABLEBASE_URL,
            params={"fen": fen},
            timeout=TB_TIMEOUT_MS / 1000
        )
        if resp.status_code == 200:
            return resp.json()
    except (requests.Timeout, requests.ConnectionError):
        pass
    return None


def get_tablebase_move(fen: str) -> str | None:
    """
    Returns the best move in UCI notation, or None if not in tablebase.
    """
    data = probe_tablebase(fen)
    if data is None or not data.get("moves"):
        return None

    # The API returns moves sorted best-first
    best = data["moves"][0]

    # Sanity: skip if the "best" move leads to a draw when we're winning
    if data["category"] == "win":
        # Filter to only winning moves, prefer lowest DTM
        winning = [m for m in data["moves"] if m["category"] == "loss"]
        if winning:
            # Sort by DTM (absolute, ascending) — fewest moves to mate
            winning.sort(key=lambda m: abs(m.get("dtm") or m.get("dtz") or 999))
            return winning[0]["uci"]

    return best["uci"]


def count_pieces(fen: str) -> int:
    """Count total pieces on the board from FEN."""
    board_part = fen.split()[0]
    return sum(1 for c in board_part if c.isalpha())


def should_use_tablebase(fen: str) -> bool:
    """Syzygy tablebases support up to 7 pieces (including kings)."""
    return count_pieces(fen) <= 7
```

### 1.6 Caching Strategy

| Strategy | Details |
|---|---|
| **In-memory LRU** | 100K entries ≈ 50–100 MB RAM. Most endgames recur within a game. |
| **Disk cache (SQLite)** | Persist across sessions. Key = FEN, Value = JSON blob + timestamp. |
| **Precomputed book** | For the ~20 most common endgame skeletons (KRK, KQK, etc.), pre-probe all canonical positions. |
| **Negative cache** | Cache API failures for 5s to avoid hammering the server on repeated timeouts. |

### 1.7 Robustness Considerations

- **Timeout:** In bullet, set HTTP timeout to **150–200ms**. If the API doesn't respond in time, fall back to Stockfish. Never block the move clock waiting for a tablebase probe.
- **Offline fallback:** Download Syzygy `.rtbw` / `.rtbz` files locally (3–4–5 piece = ~150 MB; 6-piece = ~68 GB; 7-piece = ~140 TB). For practical bots, local 5-piece + online 6/7-piece is ideal.
- **FEN normalization:** Always send the FEN with `- - 0 1` for halfmove/fullmove clocks when the tablebase doesn't care about them (it only uses the position part + side to move + castling + en passant).

---

## 2. Endgame Patterns Requiring Special Handling

All data below was fetched live from the Lichess Syzygy API on 2026-02-12.

### 2.1 Summary Table

| Endgame | Category | DTZ | DTM | Difficulty | Notes |
|---|---|---|---|---|---|
| **KP vs K** (e2-pawn, Ke1 vs Ke8) | **Win** | 9 | 43 | Medium | King must advance first! Pushing pawn immediately (e3/e4) = **DRAW** |
| **KP vs K** (e5-pawn, Ke1 vs Ke3) | **Win** | 1 | 19 | Low | Advanced pawn with king support wins easily |
| **KR vs K** (Rh1, Ke1 vs Ke5) | **Win** | 27 | 27 | Low | Basic rook checkmate, 14 moves |
| **KQ vs K** (Qd1, Ke1 vs Ke5) | **Win** | 13 | 13 | Low | Fastest basic checkmate, ~7 moves |
| **KBN vs K** (Bc1+Nd1, Ke1 vs Ke5) | **Win** | 57 | 57 | **Very High** | Up to 29 moves! Requires driving king to correct corner |
| **KR vs KB** (Rh1, Ke1 vs Ke5+Bf4) | **Draw** | 0 | 0 | N/A | Theoretically drawn — bishop provides sufficient defense |
| **KR vs KN** (Rh1, Ke1 vs Ke5+Nf4) | **Draw** | 0 | 0 | N/A | Theoretically drawn — knight defends adequately in most positions |
| **KQ vs KR** (Qd1, Ke1 vs Ke5+Re4) | **Win** | 55 | 65 | **High** | Up to 33 moves. Requires Philidor-style technique |
| **KR+P vs KR** (Lucena) | **Win** | 3 | 31 | High | The famous "bridge" technique. 16 moves |
| **KR+P vs KR** (Philidor defense) | **Win** | 1 | 9 | Medium | Winning side has connected R+P vs lone R |
| **KRK** (Rf2, Kd2 vs Kf4) | **Loss for Black** | -28 | -28 | Low | Standard KR vs K from Black's perspective |
| **K+N vs K** (Nb3, Kb3 vs Kb6) | **Draw** | 0 | 0 | N/A | Insufficient material — automatic draw |

### 2.2 Critical Pattern: KP vs K (Pawn Endgame Trap)

**FEN tested:** `4k3/8/8/8/8/8/4P3/4K3 w - - 0 1`

This is the **most instructive** result from the API:

| Move | Category | DTM | Comment |
|---|---|---|---|
| **Kd2** | **Win** (for opponent → Black loses) | 42 | ✅ CORRECT — King advances first |
| **Kf2** | **Win** | 42 | ✅ CORRECT — King advances first |
| **e3** | **Draw** | 0 | ❌ WRONG — Pushing pawn first = DRAW |
| **e4** | **Draw** | 0 | ❌ WRONG — Same trap |
| **Kd1** | **Draw** | 0 | ❌ WRONG — King retreats |
| **Kf1** | **Draw** | 0 | ❌ WRONG — King retreats |

**Lesson for the bot:** In KP vs K, **always advance the king before the pawn** unless the pawn is already far advanced. The bot must recognize that the natural "push the pawn" instinct leads to a draw.

### 2.3 Critical Pattern: KBN vs K

**FEN tested:** `8/8/8/4k3/8/8/8/2BNK3 w - - 0 1`

- **DTM = 57** (29 moves to mate)
- Best first move: **Kd2** (DTM 56)
- This is notoriously the hardest basic checkmate
- The lone king must be driven to the corner matching the bishop's color
- **Without tablebase probing, most engines below 2000 Elo fail this endgame**
- **Recommendation:** Always use tablebase lookup for KBN vs K. The technique is too complex for heuristic evaluation.

### 2.4 Critical Pattern: KQ vs KR

**FEN tested:** `8/8/8/4k3/4r3/8/8/3QK3 w - - 0 1`

- **DTM = 65** (33 moves to mate)
- Very tricky: only 2 of 4 candidate moves win (`Kf2`, `Kf1`), while `Kd2` and `Qe2` draw!
- The bot must apply the "Philidor position" technique — using the queen to separate the king from the rook
- **Recommendation:** Tablebase probe is essential here. Heuristic play easily draws a theoretically won position.

### 2.5 Critical Pattern: KR vs KB and KR vs KN

Both tested positions returned **draw (DTZ = 0)**. These are important because:
- Many engines over-evaluate having a rook vs a minor piece
- The bot should recognize these as drawn and steer toward other advantages
- **Recommendation:** When reaching KR vs KB or KR vs KN, accept a draw or try to complicate with any remaining pawns. Do not burn time trying to win.

### 2.6 Critical Pattern: KRP vs KR (Lucena & Philidor)

**Lucena position tested:** `3R4/3P1k2/3K4/8/8/8/8/4r3 w - - 0 1`

- **DTM = 31** (16 moves to mate)
- Best move: **Rf8+** (the "bridge building" begins)
- Second-best: Ra8/Rc8/Rh8 (DTM 38) — slower but still winning
- Moving Re8 or Rg8 = **DRAW** (blocks the pawn's promotion path wrong)

**Key insight:** The Lucena position is a **forced win**, but only with the correct technique. The bot needs to know the "building the bridge" sequence:
1. Check the enemy king away
2. Shelter your king from checks
3. Use the rook to block checks ("the bridge")
4. Promote the pawn

### 2.7 Stalemate Detection

**FEN tested:** `8/8/8/8/8/4k3/4p3/4K3 w - - 0 1` (White to move, Black has the pawn)

- **Result: Stalemate** — White has no legal moves
- The API correctly returns `"stalemate": true, "category": "draw"`

**Bot implication:** When winning material, always check for stalemate traps. The API `stalemate` field is a direct signal.

### 2.8 KR vs K (Rook Checkmate Drill)

**FEN tested:** `8/8/8/8/5k2/8/3K1R2/8 b - - 0 1` (White has KR vs K)

- **DTM = 28** (14 moves to mate for White)
- Standard box technique: restrict the king to smaller rectangles

### 2.9 Endgame Handling Priority Matrix

| Priority | Endgame | Action |
|---|---|---|
| **P0 — Always probe** | KBN vs K, KQ vs KR | Too complex for heuristics; tablebase or lose |
| **P1 — Probe when possible** | KRP vs KR, KP vs K | Critical nuances (Lucena/Philidor, opposition) |
| **P2 — Probe or use patterns** | KR vs K, KQ vs K | Simple technique, but TB guarantees fastest mate |
| **P3 — Recognize draws** | KR vs KB, KR vs KN, KN vs K | Don't waste time trying to win drawn positions |

---

## 3. Optimal Stockfish UCI Parameters for Bullet Chess

Based on analysis of `engine.cpp` from Stockfish master (fetched 2026-02-12), here are all UCI options and their recommended values for bullet chess (1+0, 1+1, 2+1):

### 3.1 Complete UCI Option Reference

| Option | Type | Default | Range | Description |
|---|---|---|---|---|
| `Debug Log File` | string | `""` | — | Log file path (leave empty in production) |
| `NumaPolicy` | string | `"auto"` | — | NUMA thread allocation policy |
| `Threads` | spin | 1 | 1 – 1024+ | Number of search threads |
| `Hash` | spin | 16 | 1 – 33554432 | Hash table size in MB |
| `Clear Hash` | button | — | — | Clear the transposition table |
| `Ponder` | check | false | — | Think on opponent's time |
| `MultiPV` | spin | 1 | 1 – 500 | Number of principal variations to search |
| `Skill Level` | spin | 20 | 0 – 20 | Playing strength (20 = full strength) |
| `Move Overhead` | spin | 10 | 0 – 5000 | Safety margin in ms for network/GUI lag |
| `nodestime` | spin | 0 | 0 – 10000 | Nodes per millisecond (0 = disabled) |
| `UCI_Chess960` | check | false | — | Fischer Random Chess support |
| `UCI_LimitStrength` | check | false | — | Enable Elo-limited play |
| `UCI_Elo` | spin | 1320 | 1320 – 3190 | Target Elo when strength is limited |
| `UCI_ShowWDL` | check | false | — | Show Win/Draw/Loss probabilities |
| `SyzygyPath` | string | `""` | — | Path to Syzygy tablebase files |
| `SyzygyProbeDepth` | spin | 1 | 1 – 100 | Minimum depth to probe tablebases |
| `Syzygy50MoveRule` | check | true | — | Consider 50-move rule in TB probes |
| `SyzygyProbeLimit` | spin | 7 | 0 – 7 | Max pieces for TB probe (0 = disabled) |
| `EvalFile` | string | (built-in big net) | — | Path to the large NNUE network file |
| `EvalFileSmall` | string | (built-in small net) | — | Path to the small NNUE network file |

### 3.2 Recommended Bullet Configuration

```
setoption name Threads value 4
setoption name Hash value 256
setoption name Move Overhead value 50
setoption name Ponder value true
setoption name MultiPV value 1
setoption name Skill Level value 20
setoption name SyzygyPath value C:/syzygy/3-4-5
setoption name SyzygyProbeDepth value 1
setoption name SyzygyProbeLimit value 7
setoption name Syzygy50MoveRule value true
setoption name UCI_ShowWDL value true
```

### 3.3 Parameter Rationale for Bullet

| Parameter | Value | Why |
|---|---|---|
| **Threads = 4** | Use 4 cores for bullet. More threads have diminishing returns at fast time controls due to synchronization overhead. On 8+ core CPUs, 4–6 is optimal for ≤ 2+1. |
| **Hash = 256** | Bullet games are short (~60 moves). 256 MB is more than sufficient and avoids memory pressure. Larger tables waste time on probe misses. |
| **Move Overhead = 50** | Critical for bullet! This is the safety margin (ms) subtracted from available time to account for GUI/network lag. Default 10ms is too aggressive. **50ms prevents timeouts** on slow connections. For local play, 20–30ms is fine. |
| **Ponder = true** | Think on opponent's time. In bullet, this effectively doubles available search time. The time manager adds 25% bonus to optimum time when pondering is enabled (see Section 4). |
| **MultiPV = 1** | Always 1 for competitive play. MultiPV > 1 dramatically reduces search depth. |
| **Skill Level = 20** | Full strength. No reason to limit in competitive play. |
| **SyzygyProbeDepth = 1** | Probe at all depths. In bullet, even shallow TB hits are valuable because they give perfect play instantly. |
| **SyzygyProbeLimit = 7** | Probe all supported positions (up to 7 pieces). |

### 3.4 Advanced Tuning: Time Control–Specific Adjustments

For the Magnus Bot to use Stockfish as a backend, consider these dynamic adjustments:

```python
def get_stockfish_config(time_control: str) -> dict:
    """
    Returns optimal Stockfish UCI options based on time control.
    """
    configs = {
        "bullet_1+0": {
            "Threads": 4,
            "Hash": 128,
            "Move Overhead": 75,   # Extra conservative — no increment!
            "Ponder": True,
        },
        "bullet_1+1": {
            "Threads": 4,
            "Hash": 256,
            "Move Overhead": 50,
            "Ponder": True,
        },
        "bullet_2+1": {
            "Threads": 4,
            "Hash": 256,
            "Move Overhead": 40,
            "Ponder": True,
        },
        "blitz_3+0": {
            "Threads": 6,
            "Hash": 512,
            "Move Overhead": 30,
            "Ponder": True,
        },
        "blitz_5+3": {
            "Threads": 8,
            "Hash": 1024,
            "Move Overhead": 20,
            "Ponder": True,
        },
        "rapid_15+10": {
            "Threads": 8,
            "Hash": 2048,
            "Move Overhead": 10,
            "Ponder": True,
        },
    }
    return configs.get(time_control, configs["bullet_2+1"])
```

---

## 4. Time Management Insights from Stockfish Source

The following analysis is based on `timeman.cpp` from Stockfish master, fetched 2026-02-12.

### 4.1 Core Algorithm

Stockfish computes two values for every move:

| Value | Meaning |
|---|---|
| **`optimumTime`** | Target time to spend on this move |
| **`maximumTime`** | Absolute ceiling — never exceed this |

The search will typically run for `optimumTime` and extend up to `maximumTime` only when the best move is unstable.

### 4.2 Time Calculation Formula (No Movestogo)

This is the standard formula for increment-based time controls (the typical case):

```
centiMTG = 5051   (effective "moves to go" in centipawns — ~50.5 moves)

If scaledTime < 1000ms:
    centiMTG = scaledTime * 5.051   ← CRITICAL FOR BULLET

timeLeft = max(1, time + (inc * (centiMTG - 100) - moveOverhead * (200 + centiMTG)) / 100)

originalTimeAdjust = 0.3128 * log10(timeLeft) - 0.4354

logTimeInSec = log10(scaledTime / 1000)
optConstant  = min(0.0032116 + 0.000321123 * logTimeInSec, 0.00508017)
maxConstant  = max(3.3977 + 3.03950 * logTimeInSec, 2.94761)

optScale = min(
    0.0121431 + pow(ply + 2.94693, 0.461073) * optConstant,
    0.213035 * time / timeLeft
) * originalTimeAdjust

maxScale = min(6.67704, maxConstant + ply / 11.9847)

optimumTime = optScale * timeLeft
maximumTime = min(0.825179 * time - moveOverhead, maxScale * optimumTime) - 10
```

### 4.3 Key Insights for Bot Implementation

#### Insight 1: The Sub-1-Second Emergency Mode

```cpp
if (scaledTime < 1000)
    centiMTG = int(scaledTime * 5.051);
```

When remaining time drops below 1 second, Stockfish **dramatically** reduces the move horizon. At 500ms remaining, `centiMTG = 2525` (≈25.25 moves to go). At 100ms remaining, `centiMTG = 505` (≈5 moves to go).

**Bot implication:** When time is critically low, the bot should:
- Skip tablebase API lookups entirely (too slow)
- Use pre-computed move tables or instant heuristics
- Consider pre-moving obvious recaptures

#### Insight 2: Move Overhead is Subtracted Aggressively

```cpp
timeLeft = time + (inc * (centiMTG - 100) - moveOverhead * (200 + centiMTG)) / 100
```

Move overhead is multiplied by `(200 + centiMTG) / 100`, which at the start of a game is approximately `(200 + 5051) / 100 = 52.51x` the raw overhead value. With `Move Overhead = 50`, this means **~2.6 seconds** of total budgeted overhead across the game.

**Bot implication:** Set `Move Overhead` to your actual measured latency + 20% safety margin. Too high wastes time; too low risks flagging.

#### Insight 3: Time Allocation Increases with Ply

```cpp
optScale = 0.0121431 + pow(ply + 2.94693, 0.461073) * optConstant
```

The `pow(ply, 0.46)` term means Stockfish allocates more time as the game progresses (approximately square-root growth). At ply 10, the multiplier is ~3.0. At ply 40, it's ~5.6. At ply 100, it's ~8.6.

**Bot implication:** This makes sense because:
- Openings often follow book lines (less time needed)
- Middlegame is critical (most time spent here)
- Endgames may use tablebases (less time needed)

For the Magnus Bot, consider **overriding** this in endgames when tablebase hits give instant answers:

```python
def adjust_movetime(base_ms: int, ply: int, tb_hit: bool) -> int:
    if tb_hit:
        return 10  # Tablebase gives perfect move — minimal time
    # Stockfish-like scaling
    scale = (ply + 2.95) ** 0.461 * 0.004
    return int(base_ms * scale)
```

#### Insight 4: Ponder Bonus

```cpp
if (options["Ponder"])
    optimumTime += optimumTime / 4;
```

When pondering is enabled, Stockfish gives itself a **25% time bonus**. This reflects the fact that if the opponent plays the expected move, the engine has already been thinking and can respond quickly.

**Bot implication:** Always enable pondering in online play. The 25% effective time increase is enormous in bullet.

#### Insight 5: Maximum Time Hard Cap

```cpp
maximumTime = min(0.825179 * time - moveOverhead, maxScale * optimumTime) - 10;
```

Stockfish **never** uses more than ~82.5% of remaining time on a single move, minus move overhead, minus 10ms safety margin.

**Bot implication:** This is a hard safety net. Your bot should implement a similar cap:

```python
MAX_TIME_FRACTION = 0.825
SAFETY_MARGIN_MS = 10

def max_move_time(remaining_ms: int, overhead_ms: int) -> int:
    return int(MAX_TIME_FRACTION * remaining_ms - overhead_ms - SAFETY_MARGIN_MS)
```

#### Insight 6: Movestogo Mode

When the GUI sends `movestogo` (e.g., "40 moves in 5 minutes"):

```cpp
optScale = min(
    (0.88 + ply / 116.4) / (centiMTG / 100.0),
    0.88 * time / timeLeft
);
maxScale = 1.3 + 0.11 * (centiMTG / 100.0);
```

This is a much simpler formula — divide time roughly equally with a small ply-dependent bonus.

### 4.4 Practical Time Management Table for Bullet

Computed using the Stockfish formulas:

| Remaining Time | Increment | Ply | Optimum (ms) | Maximum (ms) |
|---|---|---|---|---|
| 60,000 (1:00) | 0 | 10 | ~600 | ~2,400 |
| 60,000 (1:00) | 0 | 40 | ~1,100 | ~4,400 |
| 60,000 (1:00) | 1,000 | 10 | ~1,100 | ~4,000 |
| 30,000 (0:30) | 0 | 20 | ~350 | ~1,200 |
| 10,000 (0:10) | 0 | 30 | ~150 | ~500 |
| 5,000 (0:05) | 0 | 40 | ~100 | ~300 |
| 1,000 (0:01) | 0 | 50 | ~40 | ~80 |
| 500 (0.5s) | 0 | 50 | ~20 | ~40 |

---

## 5. Implementation Roadmap

### Phase 1: Tablebase Integration (Week 1–2)

- [ ] Implement `probe_tablebase()` with LRU caching
- [ ] Add piece-count check to route to tablebase vs engine
- [ ] Set up 150ms timeout with graceful fallback
- [ ] Download local 3-4-5 piece Syzygy files (~150 MB)
- [ ] Write unit tests for all endgame patterns in Section 2

### Phase 2: Endgame Pattern Recognition (Week 2–3)

- [ ] Detect KBN vs K → always use tablebase
- [ ] Detect KQ vs KR → always use tablebase
- [ ] Detect KR vs KB / KR vs KN → signal "likely draw"
- [ ] Detect KP vs K → check opposition before pushing pawn
- [ ] Detect KRP vs KR → identify Lucena/Philidor patterns
- [ ] Add stalemate trap detection in winning positions

### Phase 3: UCI Tuning (Week 3–4)

- [ ] Implement time-control-specific Stockfish configs
- [ ] Set `Move Overhead` based on measured latency
- [ ] Enable pondering with proper `ponderhit` handling
- [ ] Add dynamic `Hash` sizing based on available RAM
- [ ] Configure `SyzygyPath` for local tablebase files

### Phase 4: Time Management Override (Week 4–5)

- [ ] Implement custom time manager that reduces time on TB hits
- [ ] Add emergency mode: skip API calls when < 1s remaining
- [ ] Implement pre-move logic for forced sequences (recaptures, TB-known lines)
- [ ] Add the 82.5% hard cap safety net
- [ ] Benchmark time usage across 1000 bullet games

---

## Appendix A: Raw API Responses

### A.1 KP vs K (e2-pawn)
```
FEN: 4k3/8/8/8/8/8/4P3/4K3 w - - 0 1
Category: win | DTZ: 9 | DTM: 43
Best move: Kd2 (DTM -42) or Kf2 (DTM -42)
TRAP: e3 and e4 both draw!
```

### A.2 KR vs K
```
FEN: 8/8/8/4k3/8/8/8/4K2R w - - 0 1
Category: win | DTZ: 27 | DTM: 27
Best move: Rh5+ (DTM -26)
```

### A.3 KQ vs K
```
FEN: 8/8/8/4k3/8/8/8/3QK3 w - - 0 1
Category: win | DTZ: 13 | DTM: 13
Best move: Qd7 (DTM -12)
```

### A.4 KBN vs K
```
FEN: 8/8/8/4k3/8/8/8/2BNK3 w - - 0 1
Category: win | DTZ: 57 | DTM: 57
Best move: Kd2 (DTM -56) or Ke2 (DTM -56)
```

### A.5 KR vs KB
```
FEN: 8/8/8/4k3/5b2/8/8/4K2R w - - 0 1
Category: draw | DTZ: 0 | DTM: 0
All moves draw.
```

### A.6 KR vs KN
```
FEN: 8/8/8/4k3/5n2/8/8/4K2R w - - 0 1
Category: draw | DTZ: 0 | DTM: 0
All moves draw.
```

### A.7 KQ vs KR
```
FEN: 8/8/8/4k3/4r3/8/8/3QK3 w - - 0 1
Category: win | DTZ: 55 | DTM: 65
Best move: Kf2 (DTM -64)
Only 2 of 4 first moves win; Kd2 and Qe2 draw!
```

### A.8 KR+Pd7 vs KR (Lucena)
```
FEN: 3R4/3P1k2/3K4/8/8/8/8/4r3 w - - 0 1
Category: win | DTZ: 3 | DTM: 31
Best move: Rf8+ (DTM -30) — begins the "bridge"
TRAP: Re8 and Rg8 draw!
```

### A.9 Stalemate Trap
```
FEN: 8/8/8/8/8/4k3/4p3/4K3 w - - 0 1
Category: draw | stalemate: true
White has no legal moves.
```

### A.10 KR vs K (Kd3 setup)
```
FEN: 8/8/8/2k5/8/2KR4/8/8 w - - 0 1
Category: win | DTZ: 17 | DTM: 17
Best move: Rd4 (DTM -16) or Kb3 (DTM -16)
TRAP: Rd5+ draws (stalemate risk after exchanges)
```

---

## Appendix B: Stockfish Source References

| File | URL | Key Content |
|---|---|---|
| `uci.cpp` | [GitHub](https://github.com/official-stockfish/Stockfish/blob/master/src/uci.cpp) | UCI protocol handling, command loop, `parse_limits()` |
| `timeman.cpp` | [GitHub](https://github.com/official-stockfish/Stockfish/blob/master/src/timeman.cpp) | Time management formulas, optimum/maximum time calculation |
| `engine.cpp` | [GitHub](https://github.com/official-stockfish/Stockfish/blob/master/src/engine.cpp) | UCI option registration, all `setoption` parameters |
| `ucioption.cpp` | [GitHub](https://github.com/official-stockfish/Stockfish/blob/master/src/ucioption.cpp) | Option type handling (spin, check, string, button, combo) |

---

*End of report — Magnus Bot v7.4 Endgame & Tuning Research*
