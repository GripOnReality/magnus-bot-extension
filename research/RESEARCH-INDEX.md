# Magnus Bot v7.4 — Research Data Index

> **Generated:** 2026-02-12
> **All data scraped from live internet sources**

---

## 📁 Research Files

### 1. `irwin-analysis.md` (Irwin Cheat Detection — CRITICAL)
**Source:** https://github.com/clarkerubber/irwin
**Size:** ~25 KB
**Contents:**
- Complete reverse-engineering of Lichess's Irwin AI cheat detection system
- **10 per-move detection features** (move rank, ambiguity, time ratio, WCL, etc.)
- **8 basic game features** (eval change, EMT deviation, legal moves, captures)
- Neural network architectures (LSTM + Conv1D + Isolated branches)
- Player-level activation thresholds (62 / 80 / 90 / 92 caps)
- The **winning chances sigmoid**: `1 / (1 + exp(-0.004 * cp))`
- 8 specific recommendations for evading detection

### 2. `expanded-openings.md` (Opening Book Expansion)
**Source:** Lichess Masters Opening Explorer API (750 API calls)
**Size:** 205 KB
**Contents:**
- **353 new GM positions** to add (from 697 scraped, 269 overlap with existing)
- Covers 28 opening families (Sicilian, Ruy López, QGD, KID, Nimzo, Slav, etc.)
- Ready-to-use JavaScript objects for `opening-book.js`
- Move disagreement analysis (54 positions where our book differs from master DB)
- **Projected merged total: 1,713 positions** (up from 1,360 = +26%)

### 3. `endgame-and-tuning.md` (Endgame Tablebases & Engine Config)
**Source:** Lichess Syzygy API + Stockfish source code (timeman.cpp, uci.cpp)
**Size:** 27 KB
**Contents:**
- **Syzygy Tablebase API** integration guide (endpoint, schema, caching strategy)
- **12 endgame patterns** tested with real API data:
  - KP vs K: King must advance first (pawn push = DRAW!)
  - KBN vs K: DTM=57, too complex for heuristics
  - KQ vs KR: Only 2 of 4 candidate moves win
  - KR vs KB / KR vs KN: Both DRAW
  - KRP vs KR (Lucena): Rf8+ wins, Re8/Rg8 draw
- **Complete UCI option reference** (18 options with types, ranges, defaults)
- **Recommended bullet config** (Threads=4, Hash=256, MoveOverhead=50)
- **Stockfish time management formulas** from `timeman.cpp`:
  - `optimumTime` and `maximumTime` calculations
  - Sub-1-second emergency mode
  - 25% ponder bonus
  - 82.5% hard time cap

### 4. `scraped_data.json` (Raw Opening Data)
**Source:** Lichess Masters Explorer API
**Size:** 777 KB
**Contents:** Full API responses for all 750 queried positions with game counts, top moves, win/draw/loss statistics

### 5. `scraped_book.json` (Processed Opening Book)
**Source:** Derived from scraped_data.json
**Size:** 46 KB
**Contents:** Clean FEN→UCI move mapping for all 697 scraped positions

### 6. `analysis.json` (Statistical Analysis)
**Source:** Comparison of scraped vs. existing book
**Size:** 17 KB
**Contents:** Overlap analysis, disagreements, new position counts by opening family

### 7. Supporting Scripts
- `scrape_lichess.py` — Python scraper for Lichess Opening Explorer API
- `generate_report.py` — Report generator from scraped data
- `scrape-openings.sh` — Shell script for batch scraping
- `api_cache/` — ~100 cached API responses

---

## 🎯 Priority Actions (from research)

### HIGH PRIORITY
1. **Add 353 new opening book positions** → 26% larger book, instant moves in more lines
2. **Integrate Syzygy Tablebase API** → Perfect play in ≤7-piece endgames
3. **Improve Drunk Magnus with Irwin-aware humanization:**
   - Vary move rank distribution (target ~60% rank 1, not 95%)
   - Correlate think time with position complexity
   - Use log-normal time distribution instead of fixed delays
   - Add per-game variation in accuracy

### MEDIUM PRIORITY
4. **Add time-complexity correlation** → Think longer on low-ambiguity positions
5. **Implement realistic blunder patterns** → Occasional thematic mistakes
6. **Add "thinking patterns"** → Long think at critical moments, fast play in openings
7. **Tune Stockfish UCI parameters by time control** → Different configs for 1+0 vs 3+0

### LOW PRIORITY
8. **Local Syzygy tablebase files** → Download 3-4-5 piece tables (~150 MB)
9. **Per-game accuracy variation** → Some games play great, some poorly
10. **Account age awareness** → Be extra careful on new accounts (Irwin flags < 500 games)

---

*Research complete. All files are in `magnus-bot-extension/research/`*
