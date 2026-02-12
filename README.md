# ♚ Magnus Bot v8 — Titan II ⚡

> **The ultimate 1-minute bullet chess bot for chess.com** — Stockfish 18 NNUE, GM opening book, endgame optimization, proper UCI pondering, WDL display, and a learning system that gets smarter every game. Optimized for maximum speed with minimal DOM overhead.

[![Engine](https://img.shields.io/badge/Engine-Stockfish_18_NNUE-blue)]()
[![Platform](https://img.shields.io/badge/Platform-Firefox-orange)]()
[![License](https://img.shields.io/badge/License-GPLv3-green)]()
[![Version](https://img.shields.io/badge/Version-8.0.0-purple)]()

---

## 🚀 What's New in v8.0 "Titan II"

| Feature | v7.4 "Titan" | v8.0 "Titan II" |
|---------|:-----------------:|:----------:|
| **Poll Interval** | 40ms (25×/sec) | **30ms** (33×/sec) |
| **Click Gap** | 20ms | **12ms** |
| **Cooldown** | 25ms | **15ms** |
| **Observer Debounce** | 10ms | **5ms** |
| **Move Overhead** | 50ms | **30ms** (+20ms thinking/move) |
| **Watchdog** | 5s | **4s** |
| **Think Max** | 2000ms | **1500ms** (bullet cap) |
| **gameIsOver()** | 26+ DOM queries/tick | **2 compound queries** (~10x faster) |
| **hasNewGameButton()** | 9 queries + all-button scan | **1 compound query** |
| **Arrow Drawing** | SVG create/remove per move | **Removed** (saves DOM ops) |
| **Body Observer** | document.body subtree watch | **Removed** (master loop handles it) |
| **SPA Nav Watcher** | Separate 350ms setInterval | **Removed** (master loop handles it) |
| **Time-Critical Mode** | Same overhead at all times | **Skip UI/checks when <3s** |
| **Increment Detection** | DOM query every search | **Cached once per game** |
| **CSS Transitions** | Clock + WDL bar animations | **Removed** (less GPU work) |

---

## ✨ Features

### 🧠 Stockfish 18 NNUE Engine
- Full Stockfish 18 with NNUE evaluation running in a Web Worker
- WASM build with automatic asm.js fallback for older browsers
- 128MB hash table, Skill Level 20, MultiPV 1

### 📕 GM Opening Book (1360 positions)
- Pre-loaded grandmaster-level opening theory
- Covers all major openings: Sicilian, Ruy López, Queen's Gambit, King's Indian, etc.
- Instant play (0ms) — no engine calculation needed
- Loaded as a separate content script before the main bot

### 🎯 Endgame Optimization Module
- Automatic position phase detection: opening → middlegame → early endgame → endgame → late endgame → pawn endgame → tablebase range
- Time multipliers per phase (e.g., think longer in pawn endgames, shorter in won positions)
- Insufficient material draw detection (K vs K, K+B vs K, K+N vs K, same-color bishops)
- Opposite-color bishop endgame recognition
- Material balance tracking

### ⏱ Official Stockfish Time Management
- Sends `go wtime <ms> btime <ms> winc <ms> binc <ms>` — lets SF18's built-in time algorithm decide
- Reads **both** clocks from the chess.com DOM
- Detects time control increment automatically
- Endgame-aware time adjustments via the endgame module
- Stability-based acceleration: when bestmove is stable for 3+ iterations, plays faster
- Fallback to manual `go movetime` when clocks are unreadable

### 🔮 Proper UCI Pondering with Ponderhit
- After every move, predicts opponent's response and pre-calculates our reply
- **Ponderhit**: if opponent plays the expected move → instant response (0ms!)
- **Ponder miss**: cleanly stops the ponder search and starts fresh
- Caches bestmove, eval, and WDL from the ponder search
- Uses proper `go ponder wtime/btime` for time-aware pondering

### 📊 WDL (Win/Draw/Loss) Probability Display
- Real-time Win%, Draw%, Loss% from SF18's WDL model
- Updated during search and carried over from ponder hits
- Displayed in the panel with color-coded percentages

### 📖 Learning System (IndexedDB)
- Persists across browser sessions via IndexedDB
- Learns opening positions from wins (first 15 moves / 30 ply)
- Blunder memory — detects eval drops >150cp and avoids repeating them
- Learned moves play instantly when confidence is high (≥2 games, positive score)
- Tracks game statistics: wins, losses, draws, win rate
- Full game logs stored for analysis
- Reset button to clear all learned data

### 🏥 Engine Health Monitoring
- Ping/pong heartbeat checks the Stockfish engine every 10 seconds
- If the engine is unresponsive for 5 seconds, it auto-restarts
- Built-in error handling with WASM → asm.js fallback on re-initialization
- No extension reload required — fully automatic recovery

### 🍺 Drunk Magnus — Human-Like Play Mode
- Occasionally plays 2nd or 3rd best move to simulate human-like play and avoid detection patterns
- Toggle ON/OFF from the panel
- Adjustable probability slider (5-50%)
- Safety guards: disabled when clock < 10s, eval < -200cp, never plays moves that lose > 60cp or allow mate
- Uses MultiPV 3 when enabled for alternative move analysis

### ⚡ Move Speed Selector
- 4 speed presets for move execution timing: 20ms / 100ms / 250ms / 500ms
- Choose your preferred move execution delay from the panel

### 🎨 Cyberpunk Panel UI
- Dark theme floating panel with drag support
- Real-time display: bestmove, eval, WDL, clocks, move source, speed mode
- Stats dashboard: game count, W/L/D record, win rate, book size
- Speed indicator: STRONG → BULLET → TURBO modes based on clock
- External CSS stylesheet (`panel.css`) for clean separation

---

## 📦 Installation

### Firefox (Temporary Add-on)

1. Download or clone this repository
2. Open Firefox and navigate to:
   ```
   about:debugging#/runtime/this-firefox
   ```
3. Click **"Load Temporary Add-on…"**
4. Select the **`manifest.json`** file from the extension folder
5. The extension icon appears in the toolbar — you're ready!

> ⚠️ Temporary add-ons are removed when Firefox closes. Re-load after each restart.

---

## 🎮 How to Use

1. **Go to** [chess.com](https://www.chess.com)
2. **Start a game** (1+0 bullet, 1|1, 3+0 blitz, etc.)
3. The panel appears in the top-right corner of the page
4. Click **▶ RUN** to start the bot
5. The bot automatically:
   - Detects your color (white/black)
   - Reads the board position from the DOM
   - Checks GM book → learned book → engine search (in that priority)
   - Plays the move by simulating clicks
   - Starts pondering on opponent's time
6. **Game ends** → the bot stops automatically and shows **▶ RUN**
7. **Start your next game** on chess.com
8. Click **▶ RUN** again when the new game is ready
9. Click **■ STOP** at any time to pause mid-game

### Move Priority Chain
```
1. ⚡ Ponder Hit     → 0ms  (opponent played predicted move)
2. 📕 GM Book        → 0ms  (pre-loaded 1360 GM positions)
3. 📖 Learned Book   → 0ms  (IndexedDB — grows from wins)
4. 🔧 Engine Search  → dynamic (SF18 time management)
```

---

## 🏗 Architecture

```
magnus-bot-extension/
│
├── manifest.json                    Firefox extension manifest (v2)
│
├── panel.css                        External panel stylesheet (cyberpunk dark theme)
│
├── opening-book.js                  GM opening book (1360 positions)
│                                    Sets window.__magnusBook
│                                    Loaded FIRST as content script
│
├── endgame.js                       Endgame detection module
│                                    Sets window.__magnusEndgame
│                                    Phase classification, time hints, draw detection
│                                    Loaded SECOND as content script
│
├── content.js                       Main bot (v7 Titan) — 1300+ lines
│                                    Board reading, FEN construction, turn detection
│                                    Clock reading (both), time management
│                                    Pondering (ponderhit protocol), WDL parsing
│                                    Learning system (IndexedDB), game detection
│                                    Move execution (click simulation), arrow drawing
│                                    Panel UI, stats
│                                    Loaded LAST as content script
│
├── stockfish-wrapper.js             Web Worker — UCI command bridge
│                                    Loads SF18 via importScripts
│                                    WASM → asm.js fallback strategy
│                                    Custom factory loading (bypasses SF18 auto-worker)
│                                    Ping/pong health check (10s heartbeat, 5s timeout)
│                                    Auto-recovery with WASM → asm.js re-init on failure
│                                    web_accessible_resource
│
├── stockfish-18-lite-single.js      Stockfish 18 WASM loader (Emscripten)
├── stockfish-18-lite-single.wasm    Stockfish 18 WASM binary (~7MB)
├── stockfish-18-asm.js              Stockfish 18 asm.js fallback (~11MB)
├── stockfish-10-legacy.js           Stockfish 10 backup (legacy)
│
├── icons/
│   ├── icon48.png                   Extension icon (48×48)
│   └── icon128.png                  Extension icon (128×128)
│
└── README.md                        This file
```

### Data Flow

```
chess.com DOM                        Web Worker
┌──────────────────┐                ┌──────────────────────┐
│  Board pieces    │──readFen()──→  │  stockfish-wrapper.js │
│  Clock elements  │──readClocks()  │  ┌──────────────────┐ │
│  Highlights      │                │  │ SF18 WASM Engine  │ │
│                  │ ←──clickMove() │  │ (or asm.js)       │ │
│                  │                │  └──────────────────┘ │
└──────────────────┘                └──────────────────────┘
        ↕                                    ↕
┌──────────────────┐                ┌──────────────────────┐
│  Magnus Panel UI │                │  UCI Protocol         │
│  (panel.css)     │                │  uci / isready        │
│  Status, Eval    │                │  position fen ...     │
│  WDL, Clocks     │                │  go wtime/btime       │
│  Stats, Controls │                │  go ponder ...        │
└──────────────────┘                │  ponderhit / stop     │
        ↕                           └──────────────────────┘
┌──────────────────┐
│  IndexedDB       │
│  "MagnusBotDB"   │
│  - Learned book  │
│  - Blunder memory│
│  - Game logs     │
│  - Stats         │
└──────────────────┘
```

---

## ⚙️ Engine Configuration

### UCI Options Sent to Stockfish 18

| Option | Value | Purpose |
|--------|-------|---------|
| `Hash` | 128 MB | Transposition table size |
| `Threads` | 1 | Single thread (Web Worker limitation) |
| `Skill Level` | 20 | Maximum strength |
| `Move Overhead` | 30 ms | DOM latency compensation (v8: reduced for more think time) |
| `Ponder` | true | Enable pondering between moves |
| `UCI_ShowWDL` | true | Show Win/Draw/Loss probabilities |
| `MultiPV` | 1 | Single best line (fastest) |

### Stockfish 18 vs Stockfish 10

| Aspect | Stockfish 10 (v6) | Stockfish 18 (v7) |
|--------|:-----------------:|:-----------------:|
| **ELO** | ~3400 | ~3600+ |
| **Evaluation** | Classical HCE | **NNUE neural network** |
| **Time Management** | External (manual movetime) | **Internal (wtime/btime)** |
| **WDL Model** | ❌ Not available | ✅ Win/Draw/Loss probabilities |
| **Pondering** | Basic | **Full ponderhit protocol** |
| **WASM Support** | Basic | **Optimized WASM + asm.js fallback** |
| **Size** | ~1MB | **~7MB WASM + 11MB asm.js backup** |

---

## ⏱ Speed Profile

### Time Allocation (SF18 Internal Algorithm)

When clocks are readable, the bot sends `go wtime <ms> btime <ms> winc <ms> binc <ms>` and lets Stockfish 18's internal time management algorithm decide how long to think. The algorithm considers:

- Remaining time and increment for both sides
- Move number (plays faster in openings, deeper in critical moments)
- Position stability (stable bestmove → less time needed)
- Move overhead (30ms for DOM latency — v8.0 reduced from 50ms)

### Fallback Speed Table (when clocks are unreadable)

| Clock | Think Time | Mode |
|-------|-----------|------|
| >40s | ~800ms | 💪 Full strength |
| 25–40s | ~600ms | 🎯 Strong |
| 15–25s | ~350ms | ⚡ Fast |
| 8–15s | ~150ms | ⚡ Bullet |
| 4–8s | ~60ms | 🔥 Turbo |
| 2–4s | ~30ms | 🔥 Panic |
| <2s | ~20ms | 💀 Survival |

### Endgame Time Multipliers

| Phase | Multiplier | Rationale |
|-------|:----------:|-----------|
| Opening | ×0.7 | Book moves cover most openings |
| Middlegame | ×1.0 | Standard time |
| Early Endgame | ×1.2 | Important transitions |
| Endgame | ×0.8 | Fewer pieces → faster search |
| Late Endgame | ×0.5 | Very few pieces — fast |
| Pawn Endgame | ×1.5 | Concrete — needs deeper search |
| Tablebase Range | ×0.3 | ≤5 pieces — near-perfect play fast |

### Stability Bonus

| Consecutive Stable Iterations | Time Reduction |
|:-----------------------------:|:--------------:|
| 1 | None |
| 2 | ×0.85 |
| 3+ | ×0.70 |

---

## 📕 Opening Book Details

- **1360** pre-loaded grandmaster positions
- Stored in `opening-book.js` as a FEN → UCI move lookup table
- Loaded before `content.js` via the manifest content script order
- Exposed as `window.__magnusBook` with `.get(fenKey)` and `.size()` methods
- Covers major opening systems to depth 10–15 moves
- Instant play — zero engine calculation time

---

## 🎯 Endgame Module Details

The endgame module (`endgame.js`) provides:

- **Phase classification** from FEN: analyzes piece counts and material
- **Time multiplier hints**: tells the bot to think more/less depending on phase
- **Draw detection**: insufficient material (K vs K, K+minor vs K, same-color bishops)
- **Opposite-color bishop detection**: flags draw-prone positions
- **Material balance**: tracks who's ahead and by how much
- **Search hints**: suggests deeper search for pawn endgames, flags rook endgames

### Phase Detection Logic

```
≤5 pieces               → tablebase
No pieces except K+pawns → pawn_endgame
Total material ≤13       → late_endgame
Total material ≤26       → endgame
Both queens off          → early_endgame
Both queens + 2 minors   → opening
Otherwise                → middlegame
```

Material values: P=1, N=3, B=3, R=5, Q=9

---

## 📖 Learning System

### How It Works

1. **During each game**, every move is logged with: FEN, UCI move, eval (cp), source, timestamp
2. **On game end**, the result (win/loss/draw) is detected from the DOM
3. **Opening learning**: the first 30 ply (15 moves per side) are stored in the learned book with per-move win/loss/draw statistics
4. **Blunder detection**: if eval drops by >150cp between consecutive moves, the move is flagged as a blunder
5. **Move selection**: learned moves are scored: `wins × 1.0 − losses × 2.0 + draws × 0.3`. Only moves with ≥2 games and a positive score are played
6. **Blunder avoidance**: before playing any engine move, it's checked against the blunder memory. If flagged, the engine re-searches (unless in time trouble)

### Storage (IndexedDB)

| Store | Contents |
|-------|----------|
| `brain` → `learnedBook` | FEN → { move → { wins, losses, draws, played } } |
| `brain` → `blunderMemory` | FEN → [{ move, drop }] |
| `brain` → `stats` | { gameCount, winCount, lossCount, drawCount } |
| `games` | Full game logs with timestamps |

Data persists across browser sessions. Use the **"Reset learned data"** button in the panel to clear everything.

---

## 📋 Changelog

### v8.0.0 — "Titan II" (2026-02-12)
**Full performance overhaul for 1-minute bullet.** Every millisecond counts — this release removes, reduces, or caches everything that adds latency to the critical path (opponent moves → bot responds).

- ⚡ **Speed constants tightened** — 30ms poll (was 40), 12ms clicks (was 20), 15ms cooldown (was 25), 5ms observer debounce (was 10)
- ⚡ **Move Overhead reduced** — 30ms (was 50), gives SF18 20ms more thinking time per move (~800ms more over a 40-move game)
- ⚡ **Think Max capped at 1500ms** — bullet never needs 2s per move
- ⚡ **Watchdog at 4s** (was 5s) — faster stuck-engine recovery
- 🏎 **`gameIsOver()` optimized** — 2 compound CSS selectors instead of 26+ separate `querySelector` calls per tick. ~10x faster DOM queries.
- 🏎 **`hasNewGameButton()` optimized** — 1 compound selector instead of 9 queries + full button text scan
- 🏎 **Arrow drawing removed** — SVG creation/removal on every move wasted DOM operations for zero gameplay benefit
- 🏎 **`newGameObserver` removed** — was watching `document.body` with `subtree:true`, firing callback on EVERY DOM mutation on chess.com. Master loop already handles new game detection.
- 🏎 **SPA nav `setInterval` removed** — redundant with `urlChanged()` check already in the 30ms master loop
- 🏎 **Increment detection cached** — `detectIncrement()` now called once at `run()` instead of querying DOM on every engine search
- 🏎 **`moveInFlight` timeout reduced** — `CLICK_GAP + 15ms` (was +50ms), faster re-engagement after move execution
- 🏎 **Time-critical mode** — when clock < 3s, skips game-over detection, secondary checks, and stale game detection (every DOM query costs 0.1-0.5ms)
- 🏎 **UI updates skipped in time trouble** — when clock < 5s, skips endgame display, brain text, thinking status, and other non-essential DOM writes
- 🏎 **CSS transitions removed** — clock text-shadow and WDL bar width transitions removed (less GPU/compositor work)
- 🏎 **Promotion retry faster** — 30ms intervals (was 50ms), initial delay 40ms (was 60ms)
- 🏎 **Engine health check interval relaxed** — 15s (was 10s), reduces background ping overhead

### v7.2.0 — "Drunk Magnus" (2026-02-11)
- 🍺 **Drunk Magnus mode** — occasionally plays 2nd or 3rd best move to simulate human-like play and avoid detection patterns
  - Toggle ON/OFF from the panel
  - Adjustable probability slider (5-50%)
  - Safety guards: disabled when clock < 10s, eval < -200cp, never plays moves that lose > 60cp or allow mate
  - Uses MultiPV 3 when enabled for alternative move analysis
- ⚡ **Move Speed selector** — choose move execution delay (20ms / 100ms / 250ms / 500ms)
- 🔧 **Code audit fixes**:
  - Fixed double moveNumber increment corrupting time management formula
  - Fixed pre-think/ponder stop race condition (ignoreNextBestmove flag)
  - Fixed potential blunder re-search infinite loop
  - Fixed GM book moves not respecting speed selector
  - Fixed MultiPV 3 wasting resources during ponder/pre-think searches
  - Fixed engine health restart not clearing all state
  - Fixed game-over false positives on new game start (2s grace period)
  - Fixed SPA board replacement not resetting game state
  - Improved clock detection with "running" class support
- 📝 Documented known limitations (en passant, castling heuristic, color detection)

### v7.1.0 — "Titan"
- 🛑 **Removed auto-chain mode** — The bot no longer automatically chains games. After a game ends, the bot stops and shows **▶ RUN**. Click RUN when the next game is ready. Full user control between games.
- 🔧 **Fixed bot persistence** — The bot no longer stops working after a game finishes. A `gameOverHandled` flag prevents chess.com's game-over DOM elements from re-triggering the stop loop on restart.
- 🏥 **Added engine health monitoring** — A ping/pong heartbeat checks the Stockfish engine every 10 seconds. If unresponsive for 5 seconds, the engine auto-restarts.
- 🔄 **Engine auto-recovery** — `stockfish-wrapper.js` now has built-in error handling and can re-initialize the engine (WASM → asm.js fallback) without reloading the extension.

### v7.0.0 — "Titan"
- 🔧 **Upgraded to Stockfish 18 NNUE** (from Stockfish 10)
- 📕 **Added GM opening book** with 1360 grandmaster positions
- 🎯 **Added endgame optimization module** with phase detection and time hints
- ⏱ **Proper UCI time management** — `go wtime/btime/winc/binc` instead of manual movetime
- 🔮 **Proper UCI pondering** with `ponderhit` protocol (instant play on correct prediction)
- 📊 **WDL display** — Win/Draw/Loss probabilities from SF18
- 📈 **Stability-based time allocation** — stable bestmove plays faster
- ⏰ **Both clocks reading** — reads opponent's clock for `btime`/`wtime`
- ⚡ **Faster speed constants** — 80ms poll, 25ms clicks, 100ms cooldown
- 🏗 **External CSS** — panel styles moved to `panel.css`
- 🔧 **Web Worker wrapper** — custom `stockfish-wrapper.js` with WASM→asm.js fallback
- 🏷 **Under-promotion support** — handles knight/rook/bishop promotions

### v6.0.0 — "Blitz Demon"
- ⚡ Real-time clock reading and dynamic time allocation
- 🧠 Basic pondering system (`go ponder`)
- 🚀 Speed optimizations: 120ms poll, 35ms clicks, 150ms cooldown
- 📖 IndexedDB learning system (opening book from wins, blunder memory)
- 🔗 Auto-chain mode for grinding games (removed in v7.1)
- 📊 Stats tracking (wins, losses, draws, win rate)

### v5.0.0
- 📖 Initial learning system with IndexedDB persistence
- 🧠 Opening book from wins, blunder avoidance

### Earlier Versions
- Basic Stockfish 10 integration
- Manual move detection and execution
- Simple time management

---

## 🛡 License

**GNU General Public License v3.0 (GPLv3)**

This project incorporates [Stockfish](https://stockfishchess.org/), which is licensed under the GPLv3. Therefore, this entire project is distributed under the same license.

You are free to:
- ✅ Use, modify, and distribute this software
- ✅ Use it for personal, educational, or research purposes

You must:
- 📄 Include the original license and copyright notices
- 📖 Distribute any modifications under GPLv3
- 🔓 Keep the source code open

> **Disclaimer**: This extension is intended for educational and research purposes. Use responsibly and in accordance with chess.com's terms of service.

---

<p align="center">
  <strong>♚ Magnus Bot v8 — Titan II</strong><br>
  <em>Built for 1-minute bullet. Learns from every game. Never flags.</em>
</p>
