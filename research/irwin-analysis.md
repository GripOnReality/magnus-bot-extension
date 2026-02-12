# Irwin Cheat Detection System — Complete Analysis

> **Source:** https://github.com/clarkerubber/irwin (Lichess's AI-based cheat detection)
> **Scraped:** 2026-02-12
> **Purpose:** Understand detection signals to improve Magnus Bot's human-like play

---

## Table of Contents

1. [System Architecture](#1-system-architecture)
2. [Two Neural Network Models](#2-two-neural-network-models)
3. [Per-Move Feature Tensor (10 Features)](#3-per-move-feature-tensor-10-features)
4. [Basic Game Tensor (8 Features per Move)](#4-basic-game-tensor-8-features-per-move)
5. [Winning Chances Formula](#5-winning-chances-formula)
6. [Player-Level Aggregation & Thresholds](#6-player-level-aggregation--thresholds)
7. [Key Detection Signals Explained](#7-key-detection-signals-explained)
8. [Recommendations for Human-Like Play](#8-recommendations-for-human-like-play)
9. [Code Snippets from Irwin](#9-code-snippets-from-irwin)

---

## 1. System Architecture

Irwin uses a **two-tier neural network** approach:

```
Player Games → Stockfish Analysis (5 PVs per position, 4.5M nodes)
                    ↓
            ┌───────┴───────┐
            │               │
    BasicGameModel    AnalysedGameModel
    (8 features/move)  (10 features/move)
    (LSTM + Conv1D)    (LSTM + Conv1D + Isolated)
            │               │
            ↓               ↓
    Game Activations   Game Activations (0-100)
            │               │
            └───────┬───────┘
                    ↓
         Player Report (0-100 activation score)
                    ↓
         Threshold → Flag for moderator review
```

### Key Infrastructure
- **Stockfish analysis:** 5 PVs per position, 4,500,000 nodes per position
- **Game length filter:** Only games with 40-120 plies (20-60 moves) are analyzed
- **EMT (Elapsed Move Time):** Required — games without move times are skipped
- **MongoDB** for storage, **TensorFlow/Keras** for neural networks

---

## 2. Two Neural Network Models

### Model A: BasicGameModel (lightweight, uses Lichess analysis)

**Input:** 60 moves × 8 features per move + piece type embedding
**Architecture:**
- Conv1D(64, k=3) → Dense(32) → Conv1D(64, k=5) → Dense(32) → Conv1D(64, k=10) → Dense(16) → Dense(8) → Flatten → Dense(64) → Dense(16) [ConvNet branch]
- Dense(32) → Dropout(0.3) → Dense(16) → Conv1D(64, k=5) → LSTM(64) → LSTM(32) → Conv1D(64, k=10) → LSTM(32) → LSTM(16) → LSTM(16) [LSTM branch]
- Merge → Dense(16) → Dense(1, sigmoid)
**Output:** Single game activation (0-100)

### Model B: AnalysedGameModel (deep analysis with 5 PVs)

**Input:** 60 moves × 13 features per move (10 move + 3 board) + piece type embedding
**Architecture:**
- ConvNet branch (same structure as Basic)
- LSTM branch: Conv1D(128, k=5) → LSTM(128) → LSTM(128) → Conv1D(64, k=10) → LSTM(64) → LSTM(32) → LSTM(32) → Dense(16)
- **Isolated move branch:** Dense(64) → Dense(16) → Dense(1, sigmoid) — evaluates each move independently
- **LSTM move output:** Dense(16) → Dense(1, sigmoid) — evaluates moves in context
- Merge LSTM + ConvNet → Dense(16) → Dense(1, sigmoid) — game-level output
**Output:** Game activation + per-move activations (LSTM + isolated)
**Loss weights:** Game=1.0, LSTM moves=0.3, Isolated moves=0.2

---

## 3. Per-Move Feature Tensor (10 Features) — AnalysedGameModel

This is the **core of Irwin's detection**. For each move, 10 features are extracted:

```python
def tensor(self, timeAvg, wclAvg):
    return [
        self.rank() + 1,                              # 1. Move rank among PVs (1-5, or projected)
        self.ambiguity() + 1,                          # 2. How many top moves are similarly good
        self.advantage(),                              # 3. Winning chances after the move (0-1)
        self.emt / (timeAvg + 1e-8),                   # 4. Time ratio: this move / average time
        abs(self.emt - timeAvg) / (timeAvg + 1e-8),    # 5. Time variance from average
        self.difToNextBest(),                          # 6. Gap to next better move
        self.difToNextWorst(),                         # 7. Gap to next worse move
        self.winningChancesLoss(),                     # 8. How much advantage was lost
        self.winningChancesLoss() - wclAvg,            # 9. Loss relative to player's average
        self.averageWinningChancesLoss()               # 10. Average loss across all PVs
    ]
```

### Feature Breakdown

| # | Feature | What It Detects | Engine Tell |
|---|---------|----------------|-------------|
| 1 | **Move Rank** | Was the played move the engine's #1 choice? | Engines always play rank 1 |
| 2 | **Ambiguity** | Are multiple moves equally good? (within 5% WC) | Not suspicious if ambiguity is high |
| 3 | **Advantage** | Current winning chances (sigmoid of cp) | Context for other features |
| 4 | **Time Ratio** | Move time / average move time | Engines have uniform time distribution |
| 5 | **Time Variance** | Absolute deviation from average | Humans vary more; engines are consistent |
| 6 | **Gap to Next Best** | How much better was a superior move? | Shows if player found best in complex position |
| 7 | **Gap to Next Worst** | How close was the next worse option? | Shows margin of the played move |
| 8 | **Winning Chances Loss** | Centipawn loss in winning-chances space | Engines lose 0; humans average 3-8% |
| 9 | **Relative Loss** | Loss compared to player's own average | Detects inconsistency (sometimes perfect, sometimes human) |
| 10 | **Average PV Loss** | Average loss across all 5 PVs | Measures overall position difficulty |

---

## 4. Basic Game Tensor (8 Features per Move) — BasicGameModel

```python
@staticmethod
def moveTensor(analysis, emt, boardTensor, avgEmt, colour):
    return [
        analysis[1].winningChances(colour),                    # 1. Position eval after move
        (analysis[0].winningChances(colour) -
         analysis[1].winningChances(colour)),                  # 2. Eval change (loss/gain)
        emt,                                                    # 3. Raw elapsed move time
        emt - avgEmt,                                          # 4. Time deviation from average
        100 * ((emt - avgEmt) / (avgEmt + 1e-8)),              # 5. Percentage time deviation
    ] + boardTensor  # + [rank_advancement, legal_moves, is_capture]
```

**Board tensor (3 features):**
```python
def boardTensors(self, colour):
    yield (
        [
            advancement(chess.square_rank(move.to_square)),  # 6. Piece advancement (0-7)
            board.pseudo_legal_moves.count(),                 # 7. Number of legal moves
            int(board.is_capture(move))                       # 8. Is this a capture?
        ],
        board.piece_at(move.to_square).piece_type             # Piece type (embedded)
    )
```

| # | Feature | Detection Purpose |
|---|---------|------------------|
| 1 | Position eval | Context |
| 2 | Eval change | Detects consistently good moves |
| 3 | Raw EMT | Time pattern analysis |
| 4 | EMT deviation | Uniform timing = suspicious |
| 5 | % EMT deviation | Normalized time variance |
| 6 | Piece advancement | Playing pattern |
| 7 | Legal move count | Position complexity (more moves = harder choice) |
| 8 | Is capture | Captures are "forced" (less suspicious to play quickly) |

---

## 5. Winning Chances Formula

Irwin converts centipawn evaluation to winning chances using a **sigmoid function**:

```python
def winningChances(engineEval):
    if engineEval.mate is not None:
        return 1 if engineEval.mate > 0 else 0
    else:
        return 1 / (1 + exp(-0.004 * engineEval.cp))
```

**Key values:**
| Centipawns | Winning Chances |
|:----------:|:--------------:|
| 0 | 50.0% |
| +50 | 52.0% |
| +100 | 59.9% |
| +150 | 64.6% |
| +200 | 68.9% |
| +300 | 76.9% |
| +500 | 88.1% |
| +1000 | 98.2% |
| Mate | 100% |

**"Similar chances" threshold:** Two evaluations are considered similar if the difference is < 5% (0.05).

This means a 50cp difference at +0 is noticeable (~4%), but at +500 it's negligible (~1.4%).

---

## 6. Player-Level Aggregation & Thresholds

### Game Activation (from AnalysedGameModel)

```python
def weightedGamePrediction(self):
    moveActivations = sorted(self.weightedMovePredictions(), reverse=True)

    highest = avg([i for i in moveActivations if i > 80])  # Average of "hot" moves
    topX = avg(moveActivations[:30%])                        # Top 30% of moves
    topY = avg(moveActivations[:90%])                        # Top 90% of moves

    return avg([highest, topX, topY])
```

### Player Activation (final verdict)

```python
def playerPrediction(player, analysedGamePredictions):
    sortedActivations = sorted([gp.weightedGamePrediction() for gp in predictions], reverse=True)
    topGameActivations = sortedActivations[:15%]  # Top 15% of games
    topAvg = avg(topGameActivations)

    aboveUpper = count(activations > 90)  # "Very suspicious" games
    aboveLower = count(activations > 80)  # "Suspicious" games

    if aboveUpper > 2 and player.gamesPlayed < 500:
        result = topAvg                    # New account + multiple flagged games → full score
    elif aboveLower > 0:
        result = min(92, topAvg)           # At least one suspicious game → capped at 92
    else:
        result = min(62, topAvg)           # No suspicious games → capped at 62
```

### Threshold Summary

| Activation | Meaning |
|:----------:|---------|
| 0-62 | **Clean** — even if top 15% average is high, capped here if no single game > 80 |
| 63-79 | **Watching** — some unusual patterns but no single game flags high |
| 80-89 | **Suspicious** — at least one game activated > 80 |
| 90-100 | **Very likely cheating** — multiple games > 90, especially on newer accounts |

### Critical Insight: Account Age Matters
Irwin is **more aggressive** with accounts that have < 500 games played. If `aboveUpper > 2 && gamesPlayed < 500`, the player gets the full unmodified score.

---

## 7. Key Detection Signals Explained

### Signal 1: Move Rank Distribution
**What Irwin looks for:** The distribution of move ranks (1st, 2nd, 3rd, 4th, 5th choice).
- **Human pattern:** ~45-55% rank 1, ~20-25% rank 2, ~10-15% rank 3, tail for lower
- **Engine pattern:** ~85-95% rank 1, ~5-10% rank 2, negligible rank 3+
- **Detection:** CNN/LSTM learns that consistently hitting rank 1, especially in complex positions (low ambiguity), is extremely suspicious

### Signal 2: Time-Move Quality Correlation
**What Irwin looks for:** Whether thinking time correlates with move difficulty.
- **Human pattern:** Think longer on complex positions, play quickly on obvious moves
- **Engine pattern:** Relatively uniform thinking time regardless of position complexity
- **Key features:** `emt / timeAvg` and `abs(emt - timeAvg) / timeAvg`
- **Detection:** If move quality (rank 1) is equally high on fast moves and slow moves, that's suspicious

### Signal 3: Winning Chances Loss Consistency
**What Irwin looks for:** Whether the player's centipawn loss is unnaturally consistent.
- **Human pattern:** Average WCL of 3-8% with high variance (occasional blunders up to 20%+)
- **Engine pattern:** Average WCL of 0-1% with very low variance
- **Key feature:** `winningChancesLoss() - wclAvg` — measures consistency relative to own average
- **Detection:** A player who never deviates from their average WCL is suspicious

### Signal 4: Performance in Ambiguous Positions
**What Irwin looks for:** How well the player performs when multiple moves look similar.
- **Low ambiguity** (only 1 good move): Humans might find it, but it's harder
- **High ambiguity** (3-5 good moves): Even random play hits a "good" move
- **Detection:** Consistently finding the single best move in low-ambiguity positions is the strongest signal

### Signal 5: Time Distribution Shape
**What Irwin looks for:** The shape of the elapsed move time histogram.
- **Human pattern:** Log-normal or right-skewed distribution (many quick moves, occasional long thinks)
- **Engine pattern:** Narrow, symmetric distribution centered around search time
- **Key features:** Raw EMT, EMT deviation, percentage EMT deviation
- **Detection:** The LSTM processes the full time series and learns that human time profiles are "bursty"

### Signal 6: Per-Move "Activation" Spikes
**What Irwin looks for:** Individual moves that look extremely engine-like.
- **Key mechanism:** The model outputs per-move activations (both LSTM-context and isolated)
- **Game score uses:** Average of top-80% moves, top-30%, and top-90%
- **Detection:** A few "too perfect" moves in otherwise human play still raise the game activation

---

## 8. Recommendations for Human-Like Play

### R1: Vary Move Rank Distribution
**Target distribution for ~2500 Elo:**
- Rank 1: 55-65%
- Rank 2: 18-22%
- Rank 3: 8-12%
- Rank 4+: 5-8%
- "Outside PV": 3-5%

**Implementation:** The existing "Drunk Magnus" mode is a good start. But instead of random selection, weight by:
- Position ambiguity (play worse moves more often when ambiguity is HIGH — it looks more natural)
- Time pressure (play best move more often when clock is low — humans try harder)

### R2: Correlate Thinking Time with Move Difficulty
**Key principle:** Spend MORE time on moves where the best move is hard to find.

```javascript
// Irwin feature: emt / timeAvg
// Target: vary between 0.3x and 3.0x average

function humanizeThinkTime(baseTime, ambiguity, rank, evalChange) {
    let multiplier = 1.0;

    // Think longer on moves with low ambiguity (only one good move)
    if (ambiguity <= 1) multiplier *= 1.5 + Math.random() * 0.5;

    // Think longer after a big eval change (complex moment)
    if (Math.abs(evalChange) > 100) multiplier *= 1.3;

    // Think faster on captures (obvious moves)
    if (isCapture) multiplier *= 0.5 + Math.random() * 0.3;

    // Think faster on recaptures (almost forced)
    if (isRecapture) multiplier *= 0.3 + Math.random() * 0.2;

    // Add log-normal noise
    const noise = Math.exp(gaussianRandom() * 0.4);

    return baseTime * multiplier * noise;
}
```

### R3: Introduce Realistic Blunder Patterns
**Target ACPL by rating:**
| Rating | Average CPL | Blunder Rate (>100cp) |
|:------:|:----------:|:--------------------:|
| 1200 | 80-120 | 15-20% |
| 1600 | 50-80 | 8-12% |
| 2000 | 30-50 | 4-7% |
| 2400 | 15-30 | 2-4% |
| 2700 | 8-15 | 0.5-1.5% |

**Implementation:** Instead of just playing 2nd/3rd best move, occasionally make a THEMATIC mistake:
- Tactical oversight (miss a pin, fork, discovery)
- Strategic error (wrong pawn structure, bad piece exchange)
- Time pressure blunder (bad move when clock is low)

### R4: Use a Log-Normal Time Distribution
**Human move times follow a log-normal distribution**, not uniform:

```javascript
function logNormalTime(median, sigma) {
    const u1 = Math.random();
    const u2 = Math.random();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return median * Math.exp(sigma * z);
}

// Typical sigma for bullet: 0.5-0.8
// Typical sigma for blitz: 0.6-1.0
```

### R5: Simulate "Thinking Patterns"
**Humans think in patterns that Irwin's LSTM detects:**
- **Opening:** Fast, confident moves (book knowledge)
- **Critical moment:** One or two very long thinks per game
- **Post-blunder:** Often a pause (realizes mistake) followed by faster play
- **Time scramble:** Accelerating pace as clock drops
- **Winning position:** Slightly faster (confident)
- **Losing position:** Either faster (desperate) or slower (looking for tricks)

### R6: Match Play Style to Rating
**If claiming to be 2000 rated:**
- Don't play the engine's #1 move 85% of the time
- Have a realistic blunder rate
- Show a realistic WCL distribution (mean ~35cp, σ ~25cp)

### R7: Avoid the "New Account + Perfect Play" Flag
Irwin is **significantly more aggressive** with accounts < 500 games:
```python
if aboveUpper > 2 and player.gamesPlayed < 500:
    result = topGameActivationsAvg  # FULL UNMODIFIED SCORE
```

### R8: Don't Be Consistent — Be Human
The single most powerful signal is **consistency**. Engines are consistent; humans are not.
- Vary your centipawn loss per game (some games play great, some poorly)
- Vary time distribution between games
- Occasionally "throw" a game with several inaccuracies (not obvious)
- Never maintain the same Drunk Magnus percentage — vary it game-to-game

---

## 9. Code Snippets from Irwin

### Winning Chances (sigmoid)
```python
def winningChances(engineEval):
    if engineEval.mate is not None:
        return 1 if engineEval.mate > 0 else 0
    else:
        return 1 / (1 + exp(-0.004 * engineEval.cp))
```

### Ambiguity Calculation
```python
def ambiguity(self):
    # Count how many of the top 5 PV moves are within 5% winning chances of #1
    return sum(
        int(similarChances(
            winningChances(self.top().engineEval),
            winningChances(analysis.engineEval)
        ))
        for analysis in self.analyses
    )

def similarChances(c1, c2):
    return abs(c1 - c2) < 0.05
```

### Move Rank Calculation
```python
def trueRank(self):
    return next((x+1 for x, am in enumerate(self.analyses) if am.uci == self.uci), None)

def rank(self):
    return min(15, next(
        (x for x, am in enumerate(self.analyses) if am.uci == self.uci),
        self.projectedRank()
    ) + 1)
```

### Time Features
```python
# Feature 4: Time ratio
self.emt / (timeAvg + 1e-8)

# Feature 5: Time variance
abs(self.emt - timeAvg) / (timeAvg + 1e-8)
```

### Game-Level Aggregation
```python
def weightedGamePrediction(self):
    moveActivations = sorted(self.weightedMovePredictions(), reverse=True)
    highest = avg([i for i in moveActivations if i > 80])
    topX = avg(moveActivations[:ceil(0.3*len)])
    topY = avg(moveActivations[:ceil(0.9*len)])
    return avg([highest, topX, topY])
```

### Player-Level Verdict
```python
topGameActivations = sortedGameActivations[:ceil(0.15*len)]
topAvg = avg(topGameActivations)

if aboveUpper > 2 and player.gamesPlayed < 500:
    result = topAvg                 # Full score for new accounts
elif aboveLower > 0:
    result = min(92, topAvg)        # Capped at 92 if any game > 80
else:
    result = min(62, topAvg)        # Capped at 62 if no flagged games
```

---

## Appendix A: Feature Vector Summary

### AnalysedGameModel (per move, 13 features)
| Index | Feature | Source |
|:-----:|---------|--------|
| 0 | Move rank (1-15) | AnalysedMove.rank() |
| 1 | Ambiguity (1-5) | AnalysedMove.ambiguity() |
| 2 | Advantage (0-1) | winningChances(eval) |
| 3 | Time ratio | emt / avgEmt |
| 4 | Time variance | abs(emt - avgEmt) / avgEmt |
| 5 | Gap to next best | WC(betterPV) - WC(played) |
| 6 | Gap to next worst | WC(worsePV) - WC(played) |
| 7 | Winning chances loss | WC(PV1) - WC(played) |
| 8 | Relative loss | loss - avgLoss |
| 9 | Average PV loss | avg(WC(PV1) - WC(PVn)) |
| 10 | Piece advancement | rank of destination square |
| 11 | Legal move count | pseudo_legal_moves.count() |
| 12 | Is capture | 0 or 1 |
| +embed | Piece type | 1-6 → 8-dim embedding |

### BasicGameModel (per move, 8 features)
| Index | Feature | Source |
|:-----:|---------|--------|
| 0 | Position eval (0-100%) | winningChances(afterMove) |
| 1 | Eval change | WC(before) - WC(after) |
| 2 | Raw EMT | Elapsed move time in centiseconds |
| 3 | EMT deviation | emt - avgEmt |
| 4 | % EMT deviation | 100 * (emt - avgEmt) / avgEmt |
| 5 | Piece advancement | rank of destination square |
| 6 | Legal move count | pseudo_legal_moves.count() |
| 7 | Is capture | 0 or 1 |
| +embed | Piece type | 1-6 → 8-dim embedding |

---

*End of Irwin Analysis — Magnus Bot v7.4 Research*
