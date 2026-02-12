/**
 * mode-profiles.js — Magnus Bot Extension
 * ─────────────────────────────────────────
 * Content script (run_at: document_start, BEFORE content.js).
 * Exposes window.__magnusModeProfiles with calibrated engine / speed /
 * humanisation / style parameters for every chess.com time-control and
 * special mode.
 *
 * Calibration sources:
 *   • Lichess & chess.com top-player ACPL / move-time distributions
 *   • Irwin cheat-detection thresholds (rank-1 %, ACPL, timing σ)
 *   • Stockfish 16–18 bench data for hash / thread scaling
 *
 * Firefox Manifest V2 — plain ES5-compatible IIFE, no imports.
 */
;(function () {
  "use strict";

  /* ───────────────────────────── categories ───────────────────────────── */

  var CATEGORIES = [
    { id: "bullet",  name: "Bullet",  icon: "⚡",  color: "#f44336" },
    { id: "blitz",   name: "Blitz",   icon: "🔥",  color: "#ff9800" },
    { id: "rapid",   name: "Rapid",   icon: "⏱️",  color: "#4caf50" },
    { id: "daily",   name: "Daily",   icon: "📅",  color: "#2196f3" },
    { id: "bots",    name: "Bots",    icon: "🤖",  color: "#9c27b0" },
    { id: "special", name: "Special", icon: "🎭",  color: "#607d8b" }
  ];

  /* ──────────────────────────── profile list ──────────────────────────── */

  var PROFILES = [

    /* ================================================================== */
    /*  BULLET                                                            */
    /* ================================================================== */

    {
      id: "bullet_1_0",
      name: "Bullet 1+0",
      category: "bullet",
      icon: "⚡",
      description:
        "Pure 1-minute bullet. MAXIMUM SPEED — moves execute in <20ms. " +
        "Zero humanization delay. Book moves are instant. Engine search " +
        "capped at 400ms. Every millisecond counts. Speed > accuracy.",

      engine: {
        hash: 32,
        threads: 1,
        moveOverhead: 10,
        contempt: 40,
        multiPV: 1
      },
      speed: {
        pollMs: 10,
        clickGap: 4,
        cooldown: 3,
        thinkMin: 5,
        thinkMax: 400,
        watchdogMs: 1500,
        emergencyThreshold: 15,
        emergencyMovetime: 30,
        ultraFastThreshold: 8
      },
      human: {
        enabled: false,
        simulatedRating: 2800,
        blunderRate: 0.0,
        acplTarget: 30,
        timeVariance: 0.0,
        bookDelayMs: 0,
        thinkDelayBase: 0
      },
      drunk: {
        enabled: false,
        probability: 0.0,
        maxCpLoss: 0
      },
      style: {
        aggressiveness: 0.90,
        openingDepth: 14,
        endgameTablebase: false,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 500
      },
      topPlayers: ["Nakamura", "Firouzja", "Andrew Tang"],
      tips:
        "SPEED IS EVERYTHING. Humanization OFF. Book moves instant. " +
        "Engine capped at 400ms. Flags opponents in endgames."
    },

    {
      id: "bullet_1_1",
      name: "Bullet 1+1",
      category: "bullet",
      icon: "⚡",
      description:
        "1-minute with 1-second increment. Near-max speed — moves in <25ms. " +
        "Minimal humanization. The 1s increment buys tiny breathing room " +
        "but speed still dominates.",

      engine: {
        hash: 48,
        threads: 1,
        moveOverhead: 12,
        contempt: 35,
        multiPV: 1
      },
      speed: {
        pollMs: 12,
        clickGap: 5,
        cooldown: 5,
        thinkMin: 5,
        thinkMax: 500,
        watchdogMs: 2000,
        emergencyThreshold: 12,
        emergencyMovetime: 40,
        ultraFastThreshold: 6
      },
      human: {
        enabled: false,
        simulatedRating: 2800,
        blunderRate: 0.0,
        acplTarget: 25,
        timeVariance: 0.0,
        bookDelayMs: 0,
        thinkDelayBase: 0
      },
      drunk: {
        enabled: false,
        probability: 0.0,
        maxCpLoss: 0
      },
      style: {
        aggressiveness: 0.82,
        openingDepth: 14,
        endgameTablebase: false,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 700
      },
      topPlayers: ["Nakamura", "Firouzja", "Andrew Tang"],
      tips:
        "Nearly as fast as 1+0 but the increment prevents flagging deaths. " +
        "Still prioritize speed over depth."
    },

    {
      id: "bullet_2_1",
      name: "Bullet 2+1",
      category: "bullet",
      icon: "⚡",
      description:
        "2 minutes + 1-second increment. Fast execution with slightly more " +
        "engine depth allowed. Moves in <30ms. Brief thinks on critical " +
        "positions but still speed-first.",

      engine: {
        hash: 64,
        threads: 1,
        moveOverhead: 15,
        contempt: 30,
        multiPV: 1
      },
      speed: {
        pollMs: 15,
        clickGap: 6,
        cooldown: 6,
        thinkMin: 8,
        thinkMax: 700,
        watchdogMs: 2500,
        emergencyThreshold: 15,
        emergencyMovetime: 40,
        ultraFastThreshold: 8
      },
      human: {
        enabled: false,
        simulatedRating: 2800,
        blunderRate: 0.0,
        acplTarget: 20,
        timeVariance: 0.0,
        bookDelayMs: 0,
        thinkDelayBase: 0
      },
      drunk: {
        enabled: false,
        probability: 0.0,
        maxCpLoss: 0
      },
      style: {
        aggressiveness: 0.78,
        openingDepth: 14,
        endgameTablebase: true,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 800
      },
      topPlayers: ["Nakamura", "Carlsen", "Firouzja"],
      tips:
        "More time budget but still bullet. Engine gets slightly more depth. " +
        "Endgame tablebases enabled for perfect technique."
    },

    /* ================================================================== */
    /*  BLITZ                                                             */
    /* ================================================================== */

    {
      id: "blitz_3_0",
      name: "Blitz 3+0",
      category: "blitz",
      icon: "🔥",
      description:
        "The quintessential blitz time control. 3 minutes, no increment — " +
        "every second counts. Fast execution with moderate depth. " +
        "Speed-optimized but with more calculation than bullet.",

      engine: {
        hash: 96,
        threads: 1,
        moveOverhead: 15,
        contempt: 28,
        multiPV: 1
      },
      speed: {
        pollMs: 15,
        clickGap: 6,
        cooldown: 8,
        thinkMin: 10,
        thinkMax: 1200,
        watchdogMs: 3000,
        emergencyThreshold: 20,
        emergencyMovetime: 50,
        ultraFastThreshold: 10
      },
      human: {
        enabled: false,
        simulatedRating: 2800,
        blunderRate: 0.0,
        acplTarget: 15,
        timeVariance: 0.0,
        bookDelayMs: 0,
        thinkDelayBase: 0
      },
      drunk: {
        enabled: false,
        probability: 0.20,
        maxCpLoss: 60
      },
      style: {
        aggressiveness: 0.70,
        openingDepth: 12,
        endgameTablebase: true,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 1200
      },
      topPlayers: ["Nakamura", "Carlsen", "Firouzja"],
      tips:
        "Flag-conscious endgame play is key. Don't spend >5 s on any single " +
        "move unless it's clearly winning/losing. Pre-move recaptures."
    },

    {
      id: "blitz_3_2",
      name: "Blitz 3+2",
      category: "blitz",
      icon: "🔥",
      description:
        "3 minutes + 2-second increment. The increment eliminates pure " +
        "flagging and rewards accurate endgame technique. More calculation " +
        "is possible compared to 3+0. Favours positionally sound players.",

      engine: {
        hash: 128,
        threads: 1,
        moveOverhead: 30,
        contempt: 22,
        multiPV: 1
      },
      speed: {
        pollMs: 30,
        clickGap: 12,
        cooldown: 15,
        thinkMin: 18,
        thinkMax: 2500,
        watchdogMs: 4000
      },
      human: {
        enabled: true,
        simulatedRating: 2800,
        blunderRate: 0.010,
        acplTarget: 14,
        timeVariance: 0.38,
        bookDelayMs: 75,
        thinkDelayBase: 140
      },
      drunk: {
        enabled: false,
        probability: 0.20,
        maxCpLoss: 60
      },
      style: {
        aggressiveness: 0.65,
        openingDepth: 12,
        endgameTablebase: true,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 1200
      },
      topPlayers: ["Carlsen", "Nakamura", "So"],
      tips:
        "The 2 s increment accumulates — after 30 moves you've banked a " +
        "full minute. Play accurately rather than fast; technique wins."
    },

    {
      id: "blitz_5_0",
      name: "Blitz 5+0",
      category: "blitz",
      icon: "🔥",
      description:
        "5 minutes, no increment — the balanced blitz format. Enough time " +
        "for genuine calculation but still punishes slow play. Carlsen's " +
        "favourite online format: deep intuition + time management.",

      engine: {
        hash: 128,
        threads: 1,
        moveOverhead: 30,
        contempt: 20,
        multiPV: 1
      },
      speed: {
        pollMs: 30,
        clickGap: 12,
        cooldown: 15,
        thinkMin: 20,
        thinkMax: 3000,
        watchdogMs: 4000
      },
      human: {
        enabled: true,
        simulatedRating: 2800,
        blunderRate: 0.008,
        acplTarget: 12,
        timeVariance: 0.40,
        bookDelayMs: 80,
        thinkDelayBase: 150
      },
      drunk: {
        enabled: false,
        probability: 0.20,
        maxCpLoss: 60
      },
      style: {
        aggressiveness: 0.60,
        openingDepth: 14,
        endgameTablebase: true,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 1500
      },
      topPlayers: ["Carlsen", "Nakamura", "Firouzja"],
      tips:
        "Aim for ≤3 s per move in the opening, invest 8-12 s on critical " +
        "middlegame decisions. Keep a 30 s reserve for the endgame."
    },

    {
      id: "blitz_5_3",
      name: "Blitz 5+3",
      category: "blitz",
      icon: "🔥",
      description:
        "5 minutes + 3-second increment. The most positional blitz format. " +
        "Increments effectively remove time trouble for careful players. " +
        "Rewards strategic depth and endgame precision over speed.",

      engine: {
        hash: 128,
        threads: 1,
        moveOverhead: 30,
        contempt: 18,
        multiPV: 1
      },
      speed: {
        pollMs: 35,
        clickGap: 13,
        cooldown: 16,
        thinkMin: 25,
        thinkMax: 3500,
        watchdogMs: 4500
      },
      human: {
        enabled: true,
        simulatedRating: 2800,
        blunderRate: 0.007,
        acplTarget: 11,
        timeVariance: 0.42,
        bookDelayMs: 85,
        thinkDelayBase: 170
      },
      drunk: {
        enabled: false,
        probability: 0.20,
        maxCpLoss: 60
      },
      style: {
        aggressiveness: 0.55,
        openingDepth: 15,
        endgameTablebase: true,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 1500
      },
      topPlayers: ["Carlsen", "Caruana", "So"],
      tips:
        "Play this like a mini-rapid. The 3 s increment means you almost " +
        "never flag — focus entirely on move quality."
    },

    /* ================================================================== */
    /*  RAPID                                                             */
    /* ================================================================== */

    {
      id: "rapid_10_0",
      name: "Rapid 10+0",
      category: "rapid",
      icon: "⏱️",
      description:
        "10 minutes, no increment. Deep calculation and positional mastery " +
        "dominate. Players can invest 30-60 s on critical moments. Carlsen " +
        "and Ding Liren are exceptionally strong here, combining deep " +
        "preparation with accurate endgame technique.",

      engine: {
        hash: 256,
        threads: 1,
        moveOverhead: 35,
        contempt: 16,
        multiPV: 1
      },
      speed: {
        pollMs: 50,
        clickGap: 15,
        cooldown: 20,
        thinkMin: 40,
        thinkMax: 5000,
        watchdogMs: 6000
      },
      human: {
        enabled: true,
        simulatedRating: 2800,
        blunderRate: 0.005,
        acplTarget: 10,
        timeVariance: 0.45,
        bookDelayMs: 120,
        thinkDelayBase: 250
      },
      drunk: {
        enabled: false,
        probability: 0.20,
        maxCpLoss: 60
      },
      style: {
        aggressiveness: 0.50,
        openingDepth: 16,
        endgameTablebase: true,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 2000
      },
      topPlayers: ["Carlsen", "Ding Liren", "Firouzja"],
      tips:
        "Budget ~15 s/move average. Invest heavily on moves 15-25 where " +
        "the middlegame is most critical. Keep 90 s for the endgame."
    },

    {
      id: "rapid_15_10",
      name: "Rapid 15+10",
      category: "rapid",
      icon: "⏱️",
      description:
        "15 minutes + 10-second increment. Near-classical depth. The " +
        "generous increment means time trouble is rare — games are decided " +
        "by pure chess understanding. Full calculation of tactical lines " +
        "is expected.",

      engine: {
        hash: 256,
        threads: 1,
        moveOverhead: 40,
        contempt: 14,
        multiPV: 1
      },
      speed: {
        pollMs: 50,
        clickGap: 15,
        cooldown: 25,
        thinkMin: 60,
        thinkMax: 8000,
        watchdogMs: 10000
      },
      human: {
        enabled: true,
        simulatedRating: 2800,
        blunderRate: 0.004,
        acplTarget: 8,
        timeVariance: 0.50,
        bookDelayMs: 150,
        thinkDelayBase: 400
      },
      drunk: {
        enabled: false,
        probability: 0.20,
        maxCpLoss: 60
      },
      style: {
        aggressiveness: 0.45,
        openingDepth: 18,
        endgameTablebase: true,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 2500
      },
      topPlayers: ["Carlsen", "Ding Liren", "Nepomniachtchi"],
      tips:
        "Think deeply on critical positions. The 10 s increment means " +
        "you gain ~5 minutes over a 30-move game — use it."
    },

    {
      id: "rapid_30_0",
      name: "Rapid 30+0",
      category: "rapid",
      icon: "⏱️",
      description:
        "30 minutes, no increment. Tournament-like conditions. Maximum " +
        "search depth is practical; every phase of the game receives " +
        "serious attention. Clock management in the endgame is the only " +
        "speed concern.",

      engine: {
        hash: 256,
        threads: 1,
        moveOverhead: 40,
        contempt: 12,
        multiPV: 1
      },
      speed: {
        pollMs: 60,
        clickGap: 18,
        cooldown: 25,
        thinkMin: 80,
        thinkMax: 12000,
        watchdogMs: 15000
      },
      human: {
        enabled: true,
        simulatedRating: 2800,
        blunderRate: 0.003,
        acplTarget: 7,
        timeVariance: 0.55,
        bookDelayMs: 200,
        thinkDelayBase: 600
      },
      drunk: {
        enabled: false,
        probability: 0.20,
        maxCpLoss: 60
      },
      style: {
        aggressiveness: 0.40,
        openingDepth: 20,
        endgameTablebase: true,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 3000
      },
      topPlayers: ["Carlsen", "Caruana", "Ding Liren"],
      tips:
        "Treat this like an OTB game. Budget 45 s/move average with a " +
        "3-minute safety buffer. Calculate forcing lines fully."
    },

    {
      id: "rapid_30_20",
      name: "Rapid 30+20",
      category: "rapid",
      icon: "⏱️",
      description:
        "30 minutes + 20-second increment — effectively classical play " +
        "online. With 20 s/move guaranteed on top of 30 minutes, there " +
        "is no time pressure. Pure chess quality decides every game.",

      engine: {
        hash: 256,
        threads: 1,
        moveOverhead: 45,
        contempt: 10,
        multiPV: 1
      },
      speed: {
        pollMs: 60,
        clickGap: 20,
        cooldown: 30,
        thinkMin: 100,
        thinkMax: 15000,
        watchdogMs: 18000
      },
      human: {
        enabled: true,
        simulatedRating: 2800,
        blunderRate: 0.002,
        acplTarget: 6,
        timeVariance: 0.55,
        bookDelayMs: 250,
        thinkDelayBase: 800
      },
      drunk: {
        enabled: false,
        probability: 0.20,
        maxCpLoss: 60
      },
      style: {
        aggressiveness: 0.40,
        openingDepth: 22,
        endgameTablebase: true,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 3000
      },
      topPlayers: ["Carlsen", "Caruana", "Ding Liren"],
      tips:
        "Play for maximum quality. The increment alone gives 10+ minutes " +
        "over a full game. Deep prophylactic thinking is rewarded."
    },

    /* ================================================================== */
    /*  DAILY                                                             */
    /* ================================================================== */

    {
      id: "daily",
      name: "Daily (Correspondence)",
      category: "daily",
      icon: "📅",
      description:
        "Correspondence chess — days per move. Maximum analysis depth with " +
        "no time pressure whatsoever. Computer-like accuracy is the norm " +
        "at the top level. Opening preparation extends 25+ moves deep. " +
        "Endgame tablebases are essential.",

      engine: {
        hash: 512,
        threads: 1,
        moveOverhead: 50,
        contempt: 0,
        multiPV: 3
      },
      speed: {
        pollMs: 100,
        clickGap: 25,
        cooldown: 50,
        thinkMin: 500,
        thinkMax: 30000,
        watchdogMs: 35000
      },
      human: {
        enabled: false,
        simulatedRating: 2800,
        blunderRate: 0.001,
        acplTarget: 4,
        timeVariance: 0.10,
        bookDelayMs: 500,
        thinkDelayBase: 2000
      },
      drunk: {
        enabled: false,
        probability: 0.00,
        maxCpLoss: 0
      },
      style: {
        aggressiveness: 0.35,
        openingDepth: 25,
        endgameTablebase: true,
        ponderEnabled: false,
        preThinkEnabled: false
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 5000
      },
      topPlayers: ["Wolff", "Trent", "Podolsky"],
      tips:
        "Maximise engine depth. Use multiPV to verify your top choice. " +
        "Consult opening databases and tablebases liberally."
    },

    /* ================================================================== */
    /*  BOTS                                                              */
    /* ================================================================== */

    {
      id: "bot_easy",
      name: "Bot Easy",
      category: "bots",
      icon: "🤖",
      description:
        "Play against chess.com easy bots (Martin 250, Nelson 1100, etc). " +
        "Engine deliberately weakened to ~800-1200 rating. High blunder " +
        "rate and drunk-Magnus mode active. Simulates a beginner who " +
        "hangs pieces and misses simple tactics.",

      engine: {
        hash: 32,
        threads: 1,
        moveOverhead: 50,
        contempt: 0,
        multiPV: 4
      },
      speed: {
        pollMs: 50,
        clickGap: 20,
        cooldown: 30,
        thinkMin: 200,
        thinkMax: 3000,
        watchdogMs: 5000
      },
      human: {
        enabled: true,
        simulatedRating: 1000,
        blunderRate: 0.15,
        acplTarget: 120,
        timeVariance: 0.70,
        bookDelayMs: 300,
        thinkDelayBase: 600
      },
      drunk: {
        enabled: true,
        probability: 0.45,
        maxCpLoss: 250
      },
      style: {
        aggressiveness: 0.50,
        openingDepth: 4,
        endgameTablebase: false,
        ponderEnabled: false,
        preThinkEnabled: false
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 2000
      },
      topPlayers: [],
      tips:
        "Intentionally plays poorly. Good for testing against easy bots " +
        "without crushing them instantly."
    },

    {
      id: "bot_medium",
      name: "Bot Medium",
      category: "bots",
      icon: "🤖",
      description:
        "Play against chess.com medium bots (Antonio 1500, Scarlett 1700, " +
        "etc). Simulates a ~1200-1800 rated player. Occasional inaccuracies " +
        "and missed tactics, but generally sound positional play.",

      engine: {
        hash: 64,
        threads: 1,
        moveOverhead: 40,
        contempt: 10,
        multiPV: 3
      },
      speed: {
        pollMs: 40,
        clickGap: 15,
        cooldown: 20,
        thinkMin: 150,
        thinkMax: 3000,
        watchdogMs: 5000
      },
      human: {
        enabled: true,
        simulatedRating: 1500,
        blunderRate: 0.07,
        acplTarget: 55,
        timeVariance: 0.55,
        bookDelayMs: 200,
        thinkDelayBase: 400
      },
      drunk: {
        enabled: true,
        probability: 0.25,
        maxCpLoss: 120
      },
      style: {
        aggressiveness: 0.55,
        openingDepth: 8,
        endgameTablebase: false,
        ponderEnabled: false,
        preThinkEnabled: false
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 2000
      },
      topPlayers: [],
      tips:
        "Plays at an intermediate level. Will occasionally miss forks and " +
        "pins but handles basic endgames correctly."
    },

    {
      id: "bot_hard",
      name: "Bot Hard",
      category: "bots",
      icon: "🤖",
      description:
        "Play against chess.com hard bots (Hikaru bot, Magnus bot, etc). " +
        "Simulates a strong club player to expert (~1800-2500). Solid " +
        "opening preparation, good tactical awareness, accurate endgames.",

      engine: {
        hash: 128,
        threads: 1,
        moveOverhead: 30,
        contempt: 18,
        multiPV: 2
      },
      speed: {
        pollMs: 35,
        clickGap: 12,
        cooldown: 15,
        thinkMin: 80,
        thinkMax: 4000,
        watchdogMs: 5000
      },
      human: {
        enabled: true,
        simulatedRating: 2200,
        blunderRate: 0.025,
        acplTarget: 25,
        timeVariance: 0.45,
        bookDelayMs: 120,
        thinkDelayBase: 250
      },
      drunk: {
        enabled: false,
        probability: 0.10,
        maxCpLoss: 80
      },
      style: {
        aggressiveness: 0.60,
        openingDepth: 12,
        endgameTablebase: true,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 1500
      },
      topPlayers: [],
      tips:
        "Strong play but not perfect. Occasional inaccuracies in complex " +
        "middlegame positions keep the game competitive against hard bots."
    },

    {
      id: "bot_maximum",
      name: "Bot Maximum",
      category: "bots",
      icon: "🤖",
      description:
        "Maximum engine strength against chess.com's hardest bots. No " +
        "handicaps, no blunders, full hash and depth. Designed to crush " +
        "any bot opponent with computer-perfect play.",

      engine: {
        hash: 256,
        threads: 1,
        moveOverhead: 25,
        contempt: 24,
        multiPV: 1
      },
      speed: {
        pollMs: 30,
        clickGap: 10,
        cooldown: 12,
        thinkMin: 50,
        thinkMax: 8000,
        watchdogMs: 10000
      },
      human: {
        enabled: false,
        simulatedRating: 2800,
        blunderRate: 0.0,
        acplTarget: 3,
        timeVariance: 0.10,
        bookDelayMs: 50,
        thinkDelayBase: 80
      },
      drunk: {
        enabled: false,
        probability: 0.0,
        maxCpLoss: 0
      },
      style: {
        aggressiveness: 0.65,
        openingDepth: 20,
        endgameTablebase: true,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 1000
      },
      topPlayers: [],
      tips:
        "Unrestricted engine play. Will achieve near-zero ACPL. " +
        "Use only against bots — trivially detectable against humans."
    },

    {
      id: "bot_personality",
      name: "Bot Personality",
      category: "bots",
      icon: "🤖",
      description:
        "Matches a specific chess.com bot's personality and strength. " +
        "Defaults to a ~1600-rated balanced style. Adjust simulatedRating " +
        "and aggressiveness to mirror your target bot's character.",

      engine: {
        hash: 64,
        threads: 1,
        moveOverhead: 35,
        contempt: 10,
        multiPV: 3
      },
      speed: {
        pollMs: 40,
        clickGap: 15,
        cooldown: 20,
        thinkMin: 120,
        thinkMax: 3000,
        watchdogMs: 5000
      },
      human: {
        enabled: true,
        simulatedRating: 1600,
        blunderRate: 0.06,
        acplTarget: 45,
        timeVariance: 0.60,
        bookDelayMs: 180,
        thinkDelayBase: 350
      },
      drunk: {
        enabled: true,
        probability: 0.20,
        maxCpLoss: 100
      },
      style: {
        aggressiveness: 0.50,
        openingDepth: 8,
        endgameTablebase: false,
        ponderEnabled: false,
        preThinkEnabled: false
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 2000
      },
      topPlayers: [],
      tips:
        "Customise simulatedRating and aggressiveness to match the " +
        "specific bot you're facing. Check the bot's listed rating."
    },

    /* ================================================================== */
    /*  SPECIAL                                                           */
    /* ================================================================== */

    {
      id: "stealth",
      name: "Stealth Mode",
      category: "special",
      icon: "🎭",
      description:
        "Maximum human-like play designed to evade cheat detection. Based " +
        "on analysis of chess.com's Irwin fair-play system thresholds:\n" +
        "• Rank-1 (engine top choice) move rate kept below 75%\n" +
        "• ACPL intentionally elevated to 18-28 range (human GM average)\n" +
        "• Move timing follows log-normal distribution (σ=0.8) matching " +
        "human think-time patterns\n" +
        "• Occasional deliberate sub-optimal moves on non-critical " +
        "positions\n" +
        "• Variable opening repertoire depth to avoid suspicious " +
        "consistency\n" +
        "• No instant moves — minimum 0.4 s delay on every move",

      engine: {
        hash: 128,
        threads: 1,
        moveOverhead: 35,
        contempt: 14,
        multiPV: 4
      },
      speed: {
        pollMs: 40,
        clickGap: 18,
        cooldown: 25,
        thinkMin: 400,
        thinkMax: 4000,
        watchdogMs: 6000
      },
      human: {
        enabled: true,
        simulatedRating: 2400,
        blunderRate: 0.04,
        acplTarget: 23,
        timeVariance: 0.80,
        bookDelayMs: 350,
        thinkDelayBase: 500
      },
      drunk: {
        enabled: true,
        probability: 0.12,
        maxCpLoss: 45
      },
      style: {
        aggressiveness: 0.50,
        openingDepth: 10,
        endgameTablebase: true,
        ponderEnabled: false,
        preThinkEnabled: false
      },
      auto: {
        autoRun: false,
        autoRematch: false,
        autoRunDelay: 3000
      },
      topPlayers: [],
      tips:
        "Designed to fly under Irwin's radar. Key tells this profile " +
        "avoids: (1) >80% rank-1 agreement, (2) sub-10 ACPL, (3) " +
        "uniform move timing, (4) instant moves, (5) consistent deep " +
        "opening preparation. Play naturally and don't switch profiles " +
        "mid-game."
    },

    {
      id: "auto_grind",
      name: "Auto-Grind",
      category: "special",
      icon: "🎭",
      description:
        "Automated play + auto-rematch optimised for rapid rating gain. " +
        "Uses blitz 3+0 engine settings with auto-run and auto-rematch " +
        "enabled. Slight humanisation to avoid detection while maintaining " +
        "high win rate. Designed for unattended rating climbing sessions.",

      engine: {
        hash: 128,
        threads: 1,
        moveOverhead: 30,
        contempt: 30,
        multiPV: 1
      },
      speed: {
        pollMs: 30,
        clickGap: 12,
        cooldown: 15,
        thinkMin: 20,
        thinkMax: 2000,
        watchdogMs: 4000
      },
      human: {
        enabled: true,
        simulatedRating: 2600,
        blunderRate: 0.02,
        acplTarget: 18,
        timeVariance: 0.55,
        bookDelayMs: 100,
        thinkDelayBase: 180
      },
      drunk: {
        enabled: true,
        probability: 0.08,
        maxCpLoss: 35
      },
      style: {
        aggressiveness: 0.70,
        openingDepth: 12,
        endgameTablebase: true,
        ponderEnabled: true,
        preThinkEnabled: true
      },
      auto: {
        autoRun: true,
        autoRematch: true,
        autoRunDelay: 1500
      },
      topPlayers: [],
      tips:
        "Set it and forget it. The bot will auto-accept rematches and " +
        "start new games. Slight randomisation is applied to avoid " +
        "pattern detection over many consecutive games. Monitor " +
        "periodically to handle edge cases (disconnects, captchas)."
    }
  ];

  /* ────────────────────────────── deep freeze ─────────────────────────── */

  function deepFreeze(obj) {
    if (obj === null || typeof obj !== "object") return obj;
    Object.freeze(obj);
    var keys = Object.keys(obj);
    for (var i = 0; i < keys.length; i++) {
      deepFreeze(obj[keys[i]]);
    }
    return obj;
  }

  /* build lookup map */
  var _byId = {};
  var _byCategory = {};
  for (var i = 0; i < PROFILES.length; i++) {
    var p = deepFreeze(PROFILES[i]);
    _byId[p.id] = p;
    if (!_byCategory[p.category]) _byCategory[p.category] = [];
    _byCategory[p.category].push(p);
  }
  Object.freeze(_byId);
  Object.freeze(_byCategory);
  deepFreeze(CATEGORIES);

  /* ─────────────────────────── public API ─────────────────────────── */

  var DEFAULT_PROFILE_ID = "blitz_3_0";

  window.__magnusModeProfiles = Object.freeze({

    /**
     * Returns a shallow copy of every profile.
     * @returns {Array<Object>}
     */
    getAll: function getAll() {
      return PROFILES.slice();
    },

    /**
     * Look up a single profile by its unique id.
     * @param {string} id  e.g. "bullet_1_0", "stealth"
     * @returns {Object|undefined}
     */
    get: function get(id) {
      return _byId[id] || undefined;
    },

    /**
     * Return all profiles in a given category.
     * @param {string} cat  e.g. "bullet", "blitz", "rapid", "daily",
     *                       "bots", "special"
     * @returns {Array<Object>}
     */
    getByCategory: function getByCategory(cat) {
      return (_byCategory[cat] || []).slice();
    },

    /**
     * Returns the category metadata array.
     * @returns {Array<{id:string, name:string, icon:string, color:string}>}
     */
    getCategories: function getCategories() {
      return CATEGORIES.slice();
    },

    /**
     * Returns the default profile (Blitz 3+0 — the most common chess.com
     * time control).
     * @returns {Object}
     */
    getDefault: function getDefault() {
      return _byId[DEFAULT_PROFILE_ID];
    }
  });

  /* signal to content.js that profiles are loaded */
  if (typeof CustomEvent === "function") {
    document.dispatchEvent(
      new CustomEvent("magnus-profiles-ready", { detail: { count: PROFILES.length } })
    );
  }

})();
