// tablebase.js — Magnus Bot v8 Syzygy Tablebase Module
// Loaded AFTER endgame.js, BEFORE content.js — sets window.__magnusTablebase
// Provides perfect endgame play via Lichess Syzygy Tablebase API (≤7 pieces)
(() => {
  "use strict";

  // ─── Constants ───
  const API_BASE = "https://tablebase.lichess.ovh/standard";
  const TIMEOUT_MS = 200;           // bullet-friendly: bail fast
  const CACHE_MAX = 5000;           // LRU in-memory cache cap
  const NEGATIVE_TTL_MS = 5000;     // cache null results for 5s to avoid hammering
  const MAX_PIECES = 7;             // Syzygy 7-piece tables

  // ─── LRU Cache (Map iteration order = insertion order) ───
  const cache = new Map();

  /**
   * Get from cache. Returns { value, expired } or undefined.
   * Promotes hit to most-recent (LRU eviction from front).
   */
  function cacheGet(key) {
    if (!cache.has(key)) return undefined;
    const entry = cache.get(key);
    // Check negative-cache expiry
    if (entry.value === null && Date.now() - entry.ts > NEGATIVE_TTL_MS) {
      cache.delete(key);
      return undefined;
    }
    // Promote to most-recent
    cache.delete(key);
    cache.set(key, entry);
    return entry;
  }

  /**
   * Set cache entry. Evicts oldest if over capacity.
   */
  function cacheSet(key, value) {
    // If already exists, delete first so re-insert puts it at end
    if (cache.has(key)) cache.delete(key);
    cache.set(key, { value, ts: Date.now() });
    // Evict oldest entries if over cap
    while (cache.size > CACHE_MAX) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
  }

  // ─── Piece counting ───

  /**
   * Count total pieces from the position key (first field) of a FEN string.
   * Counts all letters (both upper- and lowercase) in the rank data.
   * @param {string} fen — full FEN or just position key
   * @returns {number}
   */
  function countPieces(fen) {
    const key = fen.includes(" ") ? fen.split(" ")[0] : fen;
    let count = 0;
    for (const ch of key) {
      if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z")) {
        count++;
      }
    }
    return count;
  }

  /**
   * Should we probe the tablebase for this FEN?
   * Only if total piece count ≤ MAX_PIECES (7).
   * @param {string} fen
   * @returns {boolean}
   */
  function shouldProbe(fen) {
    return countPieces(fen) <= MAX_PIECES;
  }

  // ─── API fetch with timeout ───

  /**
   * Fetch with an AbortController timeout.
   * @param {string} url
   * @returns {Promise<Response|null>}
   */
  async function fetchWithTimeout(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      return resp;
    } catch (_) {
      clearTimeout(timer);
      return null;
    }
  }

  // ─── Response parsing ───

  /**
   * Parse the Lichess tablebase API response into our standardised result.
   *
   * API response shape:
   *   { category, dtm, dtz, checkmate, stalemate, insufficient_material,
   *     moves: [{ uci, san, category, dtm, dtz, ... }, ...] }
   *
   * `moves` is sorted best-first by the API.
   *
   * Strategy:
   *   - Winning: pick move with lowest |DTM| among winning moves (fastest mate)
   *   - Drawn:   return first move (any draw move is fine)
   *   - Losing:  pick move with highest |DTZ| among losing moves (longest resistance)
   *
   * @param {object} data — parsed JSON from the API
   * @returns {object} normalised result
   */
  function parseResponse(data) {
    if (!data || !data.moves || data.moves.length === 0) {
      return {
        category: data ? data.category : "unknown",
        bestMove: null,
        dtz: data ? data.dtz : null,
        dtm: data ? data.dtm : null,
        stalemate: data ? !!data.stalemate : false,
        insufficientMaterial: data ? !!data.insufficient_material : false,
      };
    }

    const category = data.category; // "win", "loss", "draw", "maybe-win", "maybe-loss", "cursed-win", "blessed-loss"
    let bestMove = null;

    if (category === "win" || category === "cursed-win" || category === "maybe-win") {
      // Filter to winning moves only (from the side to move's perspective, the API
      // lists moves; a move that leads to a "loss" for the opponent is winning for us)
      const dominated = data.moves.filter(
        m => m.category === "loss" || m.category === "blessed-loss" || m.category === "maybe-loss"
      );
      if (dominated.length > 0) {
        // Pick lowest |DTM| if available, otherwise lowest |DTZ|
        const withDtm = dominated.filter(m => m.dtm != null);
        if (withDtm.length > 0) {
          // After our move it's opponent's turn, so dtm is negative for them (loss).
          // Lowest absolute dtm = fastest mate.
          withDtm.sort((a, b) => Math.abs(a.dtm) - Math.abs(b.dtm));
          bestMove = withDtm[0].uci;
        } else {
          // Fallback to DTZ
          const withDtz = dominated.filter(m => m.dtz != null);
          if (withDtz.length > 0) {
            withDtz.sort((a, b) => Math.abs(a.dtz) - Math.abs(b.dtz));
            bestMove = withDtz[0].uci;
          } else {
            bestMove = dominated[0].uci;
          }
        }
      } else {
        // Fallback: first move (API sorts best-first)
        bestMove = data.moves[0].uci;
      }
    } else if (category === "loss" || category === "blessed-loss" || category === "maybe-loss") {
      // We're losing — pick the move that makes the opponent take the longest to win.
      // After our move the opponent is in a "win" position. Higher |DTZ| = longer to convert.
      const losingMoves = data.moves.filter(
        m => m.category === "win" || m.category === "cursed-win" || m.category === "maybe-win"
      );
      if (losingMoves.length > 0) {
        const withDtz = losingMoves.filter(m => m.dtz != null);
        if (withDtz.length > 0) {
          withDtz.sort((a, b) => Math.abs(b.dtz) - Math.abs(a.dtz));
          bestMove = withDtz[0].uci;
        } else {
          bestMove = losingMoves[losingMoves.length - 1].uci;
        }
      } else {
        // No losing moves found in list — just pick first (should not happen)
        bestMove = data.moves[0].uci;
      }
    } else {
      // Draw — any move is fine, first is best-sorted
      bestMove = data.moves[0].uci;
    }

    return {
      category,
      bestMove,
      dtz: data.dtz,
      dtm: data.dtm,
      stalemate: !!data.stalemate,
      insufficientMaterial: !!data.insufficient_material,
    };
  }

  // ─── Main probe function ───

  /**
   * Probe the Lichess Syzygy Tablebase for perfect endgame play.
   *
   * @param {string} fen — full FEN string
   * @returns {Promise<{category:string, bestMove:string|null, dtz:number|null, dtm:number|null, stalemate:boolean, insufficientMaterial:boolean}|null>}
   *   Returns null on timeout, error, or non-tablebase positions.
   */
  async function probe(fen) {
    try {
      if (!fen || !shouldProbe(fen)) return null;

      // Check cache
      const cached = cacheGet(fen);
      if (cached !== undefined) return cached.value;

      // Build URL
      const url = `${API_BASE}?fen=${encodeURIComponent(fen)}`;

      const resp = await fetchWithTimeout(url);
      if (!resp) {
        // Timeout or network error — negative cache
        cacheSet(fen, null);
        return null;
      }

      if (!resp.ok) {
        console.warn(`[MagnusBot][Tablebase] API returned ${resp.status} for FEN: ${fen}`);
        cacheSet(fen, null);
        return null;
      }

      const data = await resp.json();
      const result = parseResponse(data);

      cacheSet(fen, result);
      return result;
    } catch (err) {
      console.error("[MagnusBot][Tablebase] Probe error:", err);
      try { cacheSet(fen, null); } catch (_) { /* ignore */ }
      return null;
    }
  }

  // ─── Public API ───
  window.__magnusTablebase = {
    probe,
    shouldProbe,
    countPieces,
  };

  console.log("[MagnusBot] Tablebase module loaded ✓");
})();
