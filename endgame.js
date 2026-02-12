// endgame.js — Magnus Bot v7 Endgame Module
// Loaded BEFORE content.js — sets window.__magnusEndgame
// Lightweight phase detection, time allocation hints, and draw detection
(() => {
  "use strict";

  // ─── Material values ───
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

  // ─── Time multipliers by phase ───
  const TIME_MULT = {
    opening:       0.7,
    middlegame:    1.0,
    early_endgame: 1.2,
    endgame:       0.8,
    late_endgame:  0.5,
    pawn_endgame:  1.5,
    tablebase:     0.3,
  };

  // ─── Search depth hints by phase ───
  const DEPTH_HINT = {
    opening:       0,
    middlegame:    0,
    early_endgame: 0,
    endgame:       0,
    late_endgame:  0,
    pawn_endgame:  4,   // deeper — pawn endgames are concrete
    tablebase:     0,
  };

  /**
   * Parse the piece-placement part of a FEN (the first field).
   * Returns { white: {p,n,b,r,q,k, material, bishops:[]}, black: same, pieceCount }
   * bishops[] stores square colors (0=dark,1=light) for opposite-color bishop detection.
   */
  function parsePieces(fenKey) {
    const w = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0, material: 0, bishops: [] };
    const b = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0, material: 0, bishops: [] };
    const ranks = fenKey.split("/");
    let total = 0;

    for (let rank = 0; rank < ranks.length; rank++) {
      let file = 0;
      for (const ch of ranks[rank]) {
        if (ch >= "1" && ch <= "8") {
          file += parseInt(ch);
        } else {
          const lower = ch.toLowerCase();
          const isWhite = ch >= "A" && ch <= "Z";
          const side = isWhite ? w : b;
          if (VAL[lower] !== undefined) {
            side[lower]++;
            side.material += VAL[lower];
            total++;
            if (lower === "b") {
              // Square color: (rank + file) % 2 — 0 = dark, 1 = light
              side.bishops.push((rank + file) & 1);
            }
          }
          file++;
        }
      }
    }

    return { white: w, black: b, pieceCount: total };
  }

  /**
   * Classify position phase from the FEN position key (piece placement field).
   */
  function classify(fenKey) {
    // Strip everything after position key if full FEN passed
    const key = fenKey.includes(" ") ? fenKey.split(" ")[0] : fenKey;
    const { white: w, black: b, pieceCount } = parsePieces(key);

    const totalMat = w.material + b.material;
    const balance  = w.material - b.material;
    const absBalance = Math.abs(balance);

    // --- Phase detection (order matters: most specific first) ---
    let phase;

    if (pieceCount <= 5) {
      phase = "tablebase";
    } else if (
      w.q === 0 && b.q === 0 &&
      w.r === 0 && b.r === 0 &&
      w.n === 0 && b.n === 0 &&
      w.b === 0 && b.b === 0
    ) {
      phase = "pawn_endgame";
    } else if (totalMat <= 13) {
      phase = "late_endgame";
    } else if (totalMat <= 26) {
      phase = "endgame";
    } else if (w.q === 0 && b.q === 0) {
      phase = "early_endgame";
    } else if (
      w.q >= 1 && b.q >= 1 &&
      (w.n + w.b) >= 2 && (b.n + b.b) >= 2
    ) {
      phase = "opening";
    } else {
      phase = "middlegame";
    }

    // --- Time multiplier (adjusted for material advantage) ---
    let timeMult = TIME_MULT[phase];

    if (absBalance > 6) {
      timeMult = Math.min(timeMult, 0.4);
    } else if (absBalance > 3) {
      timeMult = Math.min(timeMult, 0.6);
    }

    // --- Draw detection ---
    const drawn = isDrawnMaterial(w, b);

    // --- Search hints ---
    let depthBonus = DEPTH_HINT[phase];
    let searchHint = null;

    if (phase === "pawn_endgame") {
      searchHint = "pawn_endgame_deep";
    } else if (isOppositeBishops(w, b)) {
      searchHint = "opposite_bishops_draw";
    } else if (
      w.q === 0 && b.q === 0 &&
      w.b === 0 && b.b === 0 &&
      w.n === 0 && b.n === 0 &&
      (w.r >= 1 || b.r >= 1)
    ) {
      searchHint = "rook_endgame";
    }

    return {
      phase,
      whiteMaterial: w.material,
      blackMaterial: b.material,
      balance,
      totalMaterial: totalMat,
      pieceCount,
      timeMultiplier: timeMult,
      isDrawnByMaterial: drawn,
      depthBonus,
      searchHint,
    };
  }

  /**
   * Check for insufficient material draws.
   *  K vs K  ·  K+B vs K  ·  K+N vs K  ·  K+B vs K+B (same-color bishops)
   */
  function isDrawnMaterial(w, b) {
    // Only kings and at most minor pieces — no pawns, rooks, queens
    if (w.p || b.p || w.r || b.r || w.q || b.q) return false;

    const wMinor = w.n + w.b;
    const bMinor = b.n + b.b;

    // K vs K
    if (wMinor === 0 && bMinor === 0) return true;

    // K+N vs K  or  K+B vs K
    if (wMinor === 0 && bMinor === 1) return true;
    if (bMinor === 0 && wMinor === 1) return true;

    // K+B vs K+B with same-color bishops
    if (
      w.b === 1 && b.b === 1 && w.n === 0 && b.n === 0 &&
      w.bishops.length === 1 && b.bishops.length === 1 &&
      w.bishops[0] === b.bishops[0]
    ) {
      return true;
    }

    return false;
  }

  /**
   * Detect opposite-color bishop endgame (strong draw tendency).
   */
  function isOppositeBishops(w, b) {
    if (w.b !== 1 || b.b !== 1) return false;
    if (w.bishops.length !== 1 || b.bishops.length !== 1) return false;
    return w.bishops[0] !== b.bishops[0];
  }

  // ─── Public API ───
  window.__magnusEndgame = {
    /**
     * Full classification of the position.
     * @param {string} fenKey — FEN position key or full FEN string
     */
    classify(fenKey) {
      return classify(fenKey);
    },

    /**
     * Quick time multiplier for the current position.
     * @returns {number} multiplier (< 1 = think less, > 1 = think more)
     */
    getTimeMultiplier(fenKey) {
      return classify(fenKey).timeMultiplier;
    },

    /**
     * Is the position a theoretical draw by insufficient material?
     */
    isDrawn(fenKey) {
      const key = fenKey.includes(" ") ? fenKey.split(" ")[0] : fenKey;
      const { white: w, black: b } = parsePieces(key);
      return isDrawnMaterial(w, b);
    },

    /**
     * Material balance (positive = white advantage).
     */
    getMaterialBalance(fenKey) {
      const key = fenKey.includes(" ") ? fenKey.split(" ")[0] : fenKey;
      const { white: w, black: b } = parsePieces(key);
      return w.material - b.material;
    },
  };

  console.log("[MagnusBot] Endgame module loaded ✓");
})();
