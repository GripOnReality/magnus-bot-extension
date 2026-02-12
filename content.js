/* =============================================================
   MAGNUS BOT v9.1 — "Titan IV"
   Maximum-speed 1-min bullet chess bot · SF18 NNUE · surgical precision

   ✔ ZERO artificial delay — instant move execution
   ✔ go wtime/btime/winc/binc — SF18 manages time optimally
   ✔ Proper UCI pondering (ponderhit / stop+re-search)
   ✔ 30ms poll, 12ms click, 15ms cooldown — absolute fastest
   ✔ 4s watchdog — auto-recovers from stuck states
   ✔ Move priority: PonderHit → GM Book → Learned → Engine
   ✔ SF18 WDL display, stability tracking, endgame tables
   ✔ Lean DOM: no arrows, minimal UI updates in time trouble
   ✔ gameIsOver() optimized: 2 queries vs 26+ previously
   ✔ IndexedDB learning, stats, Drunk Magnus mode
   ✔ Syzygy tablebase API — perfect play ≤7 pieces
   ✔ Irwin-aware humanizer — log-normal timing, accuracy variance
   ✔ Auto-play & auto-rematch — fully automatic game loop
   ✔ En passant detection — reads last move from DOM highlights
   ✔ Opponent rating detection — adaptive humanizer strength
   ✔ Keyboard shortcut — Ctrl+Shift+R to toggle run/stop
   ✔ v9.1: GAME CHAINING FIX — seamless new game detection
   ✔ v9.1: SPA navigation watcher — intercepts pushState for instant recovery
   ✔ v9.1: RUN button never locked — always clickable between games
   ✔ v9.1: ucinewgame between games — fresh engine state per game
   ============================================================= */
(() => {
  "use strict";
  if (window.__magnusBotLoaded) return;
  if (document.getElementById("mb-panel")) return;
  window.__magnusBotLoaded = true;

  // ─── SPEED CONSTANTS (v8.0 — absolute maximum speed for 1-min bullet) ───
  const POLL_MS        = 30;      // poll 33×/second — fastest safe rate
  const CLICK_GAP      = 12;      // piece movement gap (ms) — tightest reliable
  const COOLDOWN       = 15;      // react almost instantly after our move
  const OBS_DEBOUNCE   = 5;       // observer debounce (ms)
  const THINK_MIN      = 15;      // minimum movetime in ms (panic floor)
  const THINK_MAX      = 1500;    // maximum movetime (safety cap — bullet never needs 2s)
  const HASH_MB        = 128;     // hash table for transpositions
  const MOVE_OVERHEAD  = 30;      // DOM latency compensation (ms) — gives SF 20ms more thinking
  const WATCHDOG_MS    = 4000;    // thinking stuck detection (4s for bullet)
  const DB_NAME        = "MagnusBotDB";
  const DB_VER         = 1;

  // ─── STATE ───
  let engine       = null;
  let engineReady  = false;
  let running      = false;
  let thinking     = false;
  let myColor      = null;
  let lastFen      = "";
  let lastMoveAt   = 0;
  let lastThinkAt  = 0;       // debounce think() itself (Issue 1: observer + poll overlap)
  let lastUrl      = location.href;
  let lastBoardEl  = null;
  let currentObserver = null;
  let gameOverHandled = false;
  let runStartedAt = 0;   // timestamp when run() was called — used for game-over grace period
  let moveNumber   = 0;   // track ply count for SF18 time formula
  let lastSuccessfulMoveAt = 0; // timestamp of last successful move execution (for stale detection)
  let newGameDetectedAt = 0;    // timestamp when starting position was first seen after game-over
  let moveInFlight = false; // true while a move is queued in setTimeout but not yet clicked
  let thinkingStartedAt = 0; // timestamp when thinking was set to true (for watchdog)
  let cachedIncrement = 0;   // cached time control increment (detected once at run())

  // ─── PONDERING STATE (v7 — proper UCI protocol) ───
  let isPondering      = false;   // currently in "go ponder" state?
  let ponderMove       = null;    // the opponent move we expect (from "bestmove X ponder Y")
  let ponderFenAfter   = null;    // FEN after opponent plays ponder move (for verification)
  let ponderPositionCmd = null;   // full "position fen ... moves ..." for ponder
  let cachedBest       = null;    // cached bestmove from ponder search
  let cachedPonder     = null;    // cached next ponder move from ponder search
  let cachedEvalCp     = null;    // cached eval from ponder search
  let cachedWdl        = null;    // cached WDL from ponder
  let lastOurMove      = null;    // our last played move (UCI string)
  let lastOurFen       = null;    // FEN before our last move
  let currentMoveTime  = 500;     // current movetime allocation for display

  // ─── PRE-THINKING STATE (think during opponent's turn) ───
  let isPreThinking    = false;   // currently pre-thinking on opponent's time?
  let lastPreThinkFen  = "";      // FEN we last sent for pre-thinking
  let bestmovesToIgnore = 0;      // counter: how many bestmove responses to discard (from stopped searches)

  // ─── STABILITY TRACKING (v7) ───
  let lastStableBest   = null;    // last bestmove from search
  let stabilityCount   = 0;       // how many consecutive searches returned same bestmove

  // ─── WDL STATE (v7) ───
  let currentWdl       = null;    // { w, d, l } from current search
  let blunderResearchMove = null; // guard against infinite blunder re-search loop

  // ─── DRUNK MAGNUS MODE ───
  let drunkMagnusEnabled = false;  // toggle from UI
  let drunkProbability   = 0.20;   // 20% chance to play 2nd/3rd best move
  let drunkMaxCpLoss     = 60;     // never pick a move losing more than 60cp vs best
  let multiPvMoves       = [];     // collected PV moves from MultiPV search [{move, cp, mate}]

  // ─── HUMANIZATION ENGINE (Irwin-aware) ───
  let humanizerEnabled = true;         // master toggle
  let gameAccuracyTarget = 0;          // per-game accuracy target (set at game start)
  let movesThisGame = 0;               // count of moves played this game
  let humanBlunderBudget = 0;          // how many "human mistakes" to make this game
  let humanBlundersUsed = 0;           // how many we've used
  let lastMoveWasBook = false;         // track if last move was from book
  let moveTimeHistory = [];            // rolling window of move times for variance tracking
  const HUMAN_ACPL_TARGETS = {         // target ACPL by "simulated rating"
    2800: { acpl: 10, blunderRate: 0.01, rank1Pct: 0.75 },
    2600: { acpl: 18, blunderRate: 0.025, rank1Pct: 0.65 },
    2400: { acpl: 28, blunderRate: 0.04, rank1Pct: 0.58 },
    2200: { acpl: 40, blunderRate: 0.06, rank1Pct: 0.52 },
    2000: { acpl: 55, blunderRate: 0.08, rank1Pct: 0.45 },
  };
  let simulatedRating = 2800;          // default: play at GM level

  // ─── LEARNING STATE ───
  let db              = null;
  let currentGameLog  = [];
  let currentGameStart = null;
  let gameCount       = 0;
  let winCount        = 0;
  let lossCount       = 0;
  let drawCount       = 0;
  let learnedBook     = {};
  let blunderMemory   = {};
  let lastEvalCp      = 0;
  let statsLoaded     = false;

  // ─── AUTO-PLAY / AUTO-REMATCH STATE ───
  let autoRunEnabled = false;
  let autoRematchEnabled = false;
  let autoRematchTimer = null;

  // ─── OPPONENT RATING DETECTION ───
  let detectedOpponentRating = null;
  let ratingDetectedAt = 0;

  // ─── MODE PROFILE STATE ───
  let activeProfile = null;           // currently selected mode profile object
  let activeProfileId = "blitz_3_0";  // profile ID string

  // ─── STYLES — loaded from panel.css via manifest ───

  // ─── HELPER: build mode-select HTML from mode-profiles.js ───
  function buildModeSelectHTML() {
    const mp = window.__magnusModeProfiles;
    if (!mp) return '<div class="mode-select-title">MODE PROFILES NOT LOADED</div>';

    const cats = mp.getCategories();
    const catClassMap = { bullet: "cat-bullet", blitz: "cat-blitz", rapid: "cat-rapid", daily: "cat-daily", bots: "cat-bots", special: "cat-special" };
    let html = '<div class="mode-select-title">SELECT MODE</div>';

    for (const cat of cats) {
      const profiles = mp.getByCategory(cat.id);
      if (!profiles.length) continue;
      const cls = catClassMap[cat.id] || "";
      html += '<div class="mode-category ' + cls + '">';
      html += '<div class="mode-category-header">' + cat.icon + ' ' + cat.name + ' <span class="chevron">\u25BC</span></div>';
      html += '<div class="mode-category-body">';
      for (const p of profiles) {
        html += '<div class="mode-btn" data-mode-id="' + p.id + '">';
        html += '<span class="mode-icon">' + p.icon + '</span>';
        html += '<span class="mode-name">' + p.name + '</span>';
        html += '<span class="mode-desc">' + (p.topPlayers && p.topPlayers.length ? p.topPlayers.slice(0, 2).join(", ") : p.description.slice(0, 30)) + '</span>';
        html += '</div>';
      }
      html += '</div></div>';
    }

    // Settings toggle
    html += '<button class="mode-settings-toggle" id="mb-settings-toggle-btn"><span class="settings-icon">\u2699</span> Advanced Settings</button>';

    // Settings drawer
    html += '<div id="mb-settings-drawer">';
    html += '<div class="settings-section-title">Simulated Rating</div>';
    html += '<div class="rating-sim-group">';
    for (const r of [2000, 2200, 2400, 2600, 2800]) {
      html += '<span class="rating-chip' + (r === 2800 ? ' active' : '') + '" data-rating="' + r + '">' + r + '</span>';
    }
    html += '</div>';
    html += '<div class="settings-section-title">Engine Tuning</div>';
    html += '<div class="engine-tuning-group">';
    html += '<div class="tuning-row"><label>Hash</label><input type="range" class="setting-slider" id="mb-tune-hash" min="16" max="512" value="128" step="16"><span class="tuning-val" id="mb-tune-hash-val">128</span></div>';
    html += '<div class="tuning-row"><label>Contempt</label><input type="range" class="setting-slider" id="mb-tune-contempt" min="0" max="50" value="24" step="2"><span class="tuning-val" id="mb-tune-contempt-val">24</span></div>';
    html += '<div class="tuning-row"><label>Overhead</label><input type="range" class="setting-slider" id="mb-tune-overhead" min="10" max="100" value="30" step="5"><span class="tuning-val" id="mb-tune-overhead-val">30ms</span></div>';
    html += '</div>';
    html += '</div>';

    return html;
  }

  // ─── PANEL (v9 — dual-screen: mode select + active game) ───
  const panel = document.createElement("div");
  panel.id = "mb-panel";
  panel.innerHTML = `
    <div id="mb-head">\uD83D\uDC02\u26A1 Magnus Bot v9.0 — Titan IV</div>
    <div id="mb-engine-info">Loading engine\u2026</div>
    <div id="mb-mode-indicator" style="display:none">
      <span class="mode-dot"></span>
      <span class="mode-name" id="mb-mode-name">Blitz 3+0</span>
      <button class="mode-change-btn" id="mb-mode-change">CHANGE</button>
    </div>
    <div id="mb-mode-select">
      ${buildModeSelectHTML()}
    </div>
    <div id="mb-active-game" class="hidden">
      <div id="mb-body">
        <div id="mb-status">Scanning for game\u2026</div>
        <div id="mb-phase"></div>
        <div id="mb-clock-row">
          <span>\u23F1</span>
          <span id="mb-clock-val">\u2014</span>
          <span style="color:#4b5563">vs</span>
          <span id="mb-opp-clock-val">\u2014</span>
          <span id="mb-movetime-val"></span>
        </div>
        <div id="mb-movebox">
          <div id="mb-bestmove">\u2014</div>
          <div id="mb-eval"></div>
          <div id="mb-wdl"></div>
          <div id="mb-wdl-bar"><span class="wdl-bar-w"></span><span class="wdl-bar-d"></span><span class="wdl-bar-l"></span></div>
          <div id="mb-stability"></div>
          <div id="mb-source"></div>
        </div>
        <div id="mb-stats">
          <div class="stat-row"><span>Games</span><span class="val" id="mb-games">0</span></div>
          <div class="stat-row"><span>Record</span><span><span class="win" id="mb-wins">0</span>W <span class="loss" id="mb-losses">0</span>L <span class="draw" id="mb-draws">0</span>D</span></div>
          <div class="stat-row"><span>Win rate</span><span class="val" id="mb-winrate">\u2014</span></div>
          <div class="stat-row"><span>Book size</span><span class="val" id="mb-booksize">0</span></div>
          <div id="mb-brain"></div>
        </div>
        <div id="mb-humanizer-section" style="background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);border-radius:8px;padding:8px 10px;margin-bottom:4px">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <span style="font-size:10px;font-weight:600;color:#22c55e;letter-spacing:.3px">\uD83C\uDFAD Humanizer</span>
            <button id="mb-humanizer-toggle" style="width:36px;height:20px;border-radius:10px;border:none;cursor:pointer;background:#22c55e;position:relative;transition:background .2s"><span style="position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .2s;transform:translateX(16px)"></span></button>
          </div>
          <div style="font-size:9px;color:#6b7280;margin-top:4px" id="mb-humanizer-status">Simulating ~2800 Elo</div>
        </div>
        <div id="mb-autoplay-section" style="background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);border-radius:8px;padding:8px 10px;margin-bottom:4px">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <span style="font-size:10px;font-weight:600;color:#60a5fa;letter-spacing:.3px">\uD83D\uDD04 Auto-Play</span>
            <button id="mb-autoplay-toggle" style="width:36px;height:20px;border-radius:10px;border:none;cursor:pointer;background:#374151;position:relative;transition:background .2s"><span style="position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .2s;transform:translateX(0)"></span></button>
          </div>
          <div style="font-size:9px;color:#6b7280;margin-top:4px" id="mb-autoplay-status">Off — manual RUN required</div>
        </div>
        <div id="mb-drunk-section">
          <div class="drunk-header">
            <span class="drunk-label">\uD83C\uDF7A Drunk Magnus</span>
            <button id="mb-drunk-toggle"></button>
          </div>
          <div id="mb-drunk-controls" style="display:none">
            <div class="drunk-slider-row">
              <span>Probability</span>
              <input type="range" id="mb-drunk-prob" min="5" max="50" value="20" step="5">
              <span id="mb-drunk-prob-val">20%</span>
            </div>
            <div id="mb-drunk-status"></div>
          </div>
        </div>
        <button id="mb-run" class="waiting">WAITING FOR GAME</button>
        <div id="mb-debug"></div>
        <div id="mb-bottom-actions">
          <button id="mb-restart-btn">\u21BB Restart Client</button>
          <button id="mb-reset-btn">\uD83D\uDDD1 Reset Data</button>
        </div>
        <div id="mb-footer">v9.1 \u2022 Titan IV \u2022 SF18 NNUE \u2022 Tablebase \u2022 Humanizer</div>
      </div>
    </div>
  `;
  document.body.appendChild(panel);

  const $s         = panel.querySelector("#mb-status");
  const $m         = panel.querySelector("#mb-bestmove");
  const $e         = panel.querySelector("#mb-eval");
  const $wdl       = panel.querySelector("#mb-wdl");
  const $src       = panel.querySelector("#mb-source");
  const $b         = panel.querySelector("#mb-run");
  const $d         = panel.querySelector("#mb-debug");
  const $brain     = panel.querySelector("#mb-brain");
  const $games     = panel.querySelector("#mb-games");
  const $wins      = panel.querySelector("#mb-wins");
  const $losses    = panel.querySelector("#mb-losses");
  const $draws     = panel.querySelector("#mb-draws");
  const $winrate   = panel.querySelector("#mb-winrate");
  const $booksize  = panel.querySelector("#mb-booksize");
  const $clockVal  = panel.querySelector("#mb-clock-val");
  const $oppClock  = panel.querySelector("#mb-opp-clock-val");
  const $mtVal     = panel.querySelector("#mb-movetime-val");
  const $engInfo   = panel.querySelector("#mb-engine-info");
  const $phase     = panel.querySelector("#mb-phase");
  const $stab      = panel.querySelector("#mb-stability");
  const $wdlBar    = panel.querySelector("#mb-wdl-bar");
  const $wdlBarW   = $wdlBar.querySelector(".wdl-bar-w");
  const $wdlBarD   = $wdlBar.querySelector(".wdl-bar-d");
  const $wdlBarL   = $wdlBar.querySelector(".wdl-bar-l");

  function dbg(msg) { console.log("[MB]", msg); $d.textContent = msg; }

  // ─── CONFIG ACCESSORS (profile-aware, falls back to constants) ───
  function cfg(key) {
    const c = window.__mbConfig;
    if (c && c[key] !== undefined) return c[key];
    // Fallback to original constants
    const fallback = {
      pollMs: POLL_MS, clickGap: CLICK_GAP, cooldown: COOLDOWN,
      thinkMin: THINK_MIN, thinkMax: THINK_MAX, watchdogMs: WATCHDOG_MS,
      moveOverhead: MOVE_OVERHEAD, hashMb: HASH_MB,
      emergencyThreshold: 10, emergencyMovetime: 50, ultraFastThreshold: 5
    };
    return fallback[key] !== undefined ? fallback[key] : undefined;
  }

  /**
   * Is the current mode a bullet/speed mode where we should sacrifice accuracy for speed?
   * Returns true if we should skip humanization and play at maximum speed.
   */
  function isBulletMode() {
    if (!activeProfile) return false;
    return activeProfile.category === "bullet" ||
           (activeProfile.category === "blitz" && activeProfile.speed.thinkMax <= 1500);
  }

  // ═══════════════════════════════════════════════
  //  MODE SELECTION SYSTEM (v9.0)
  // ═══════════════════════════════════════════════

  const $modeSelect = panel.querySelector("#mb-mode-select");
  const $activeGame = panel.querySelector("#mb-active-game");
  const $modeIndicator = panel.querySelector("#mb-mode-indicator");
  const $modeName = panel.querySelector("#mb-mode-name");
  const $modeChange = panel.querySelector("#mb-mode-change");

  /**
   * Apply a mode profile — sets all engine/speed/humanization/drunk/auto parameters.
   * @param {object} profile — from window.__magnusModeProfiles.get(id)
   */
  function applyProfile(profile) {
    if (!profile) return;
    activeProfile = profile;
    activeProfileId = profile.id;

    // Engine config — applied when engine is ready (or immediately if already ready)
    if (engine && engineReady) {
      engine.postMessage("setoption name Hash value " + profile.engine.hash);
      engine.postMessage("setoption name Threads value " + profile.engine.threads);
      engine.postMessage("setoption name Move Overhead value " + profile.engine.moveOverhead);
      // Contempt is not a standard SF18 option name; use UCI_Elo/other if available
      // For now, store as config
    }

    // Speed tuning — update constants (they're let, not const, so we can reassign)
    // These are used directly in buildGoCommand, clickMove, think, etc.
    // We store them on a config object so think()/run() can reference them
    if (!window.__mbConfig) window.__mbConfig = {};
    window.__mbConfig.pollMs = profile.speed.pollMs;
    window.__mbConfig.clickGap = profile.speed.clickGap;
    window.__mbConfig.cooldown = profile.speed.cooldown;
    window.__mbConfig.thinkMin = profile.speed.thinkMin;
    window.__mbConfig.thinkMax = profile.speed.thinkMax;
    window.__mbConfig.watchdogMs = profile.speed.watchdogMs;
    window.__mbConfig.moveOverhead = profile.engine.moveOverhead;
    window.__mbConfig.hashMb = profile.engine.hash;
    window.__mbConfig.contempt = profile.engine.contempt;
    window.__mbConfig.multiPV = profile.engine.multiPV;
    // Speed thresholds for emergency/ultrafast modes
    window.__mbConfig.emergencyThreshold = profile.speed.emergencyThreshold || 10;
    window.__mbConfig.emergencyMovetime = profile.speed.emergencyMovetime || 50;
    window.__mbConfig.ultraFastThreshold = profile.speed.ultraFastThreshold || 5;

    // Humanization
    humanizerEnabled = profile.human.enabled;
    simulatedRating = profile.human.simulatedRating;

    // Drunk Magnus
    drunkMagnusEnabled = profile.drunk.enabled;
    drunkProbability = profile.drunk.probability;
    drunkMaxCpLoss = profile.drunk.maxCpLoss;

    // Auto-play
    autoRunEnabled = profile.auto.autoRun;
    autoRematchEnabled = profile.auto.autoRematch;

    // Update UI toggles to match profile
    const humToggle = panel.querySelector("#mb-humanizer-toggle");
    const humStatus = panel.querySelector("#mb-humanizer-status");
    if (humToggle) {
      humToggle.style.background = humanizerEnabled ? "#22c55e" : "#374151";
      humToggle.querySelector("span").style.transform = humanizerEnabled ? "translateX(16px)" : "translateX(0)";
    }
    if (humStatus) {
      humStatus.textContent = humanizerEnabled
        ? "Simulating ~" + simulatedRating + " Elo"
        : "Disabled — raw engine output";
    }

    const apToggle = panel.querySelector("#mb-autoplay-toggle");
    const apStatus = panel.querySelector("#mb-autoplay-status");
    if (apToggle) {
      apToggle.style.background = autoRunEnabled ? "#60a5fa" : "#374151";
      apToggle.querySelector("span").style.transform = autoRunEnabled ? "translateX(16px)" : "translateX(0)";
    }
    if (apStatus) {
      apStatus.textContent = autoRunEnabled ? "On — auto-starts new games" : "Off — manual RUN required";
    }

    const drunkToggle = panel.querySelector("#mb-drunk-toggle");
    const drunkControls = panel.querySelector("#mb-drunk-controls");
    const drunkProb = panel.querySelector("#mb-drunk-prob");
    const drunkProbVal = panel.querySelector("#mb-drunk-prob-val");
    if (drunkToggle) {
      drunkToggle.classList.toggle("on", drunkMagnusEnabled);
    }
    if (drunkControls) {
      drunkControls.style.display = drunkMagnusEnabled ? "block" : "none";
    }
    if (drunkProb) {
      drunkProb.value = Math.round(drunkProbability * 100);
    }
    if (drunkProbVal) {
      drunkProbVal.textContent = Math.round(drunkProbability * 100) + "%";
    }

    // Update mode indicator
    if ($modeName) $modeName.textContent = profile.icon + " " + profile.name;

    // Update settings drawer values
    const hashSlider = panel.querySelector("#mb-tune-hash");
    const hashVal = panel.querySelector("#mb-tune-hash-val");
    const contemptSlider = panel.querySelector("#mb-tune-contempt");
    const contemptVal = panel.querySelector("#mb-tune-contempt-val");
    const overheadSlider = panel.querySelector("#mb-tune-overhead");
    const overheadVal = panel.querySelector("#mb-tune-overhead-val");
    if (hashSlider) { hashSlider.value = profile.engine.hash; if (hashVal) hashVal.textContent = profile.engine.hash; }
    if (contemptSlider) { contemptSlider.value = profile.engine.contempt; if (contemptVal) contemptVal.textContent = profile.engine.contempt; }
    if (overheadSlider) { overheadSlider.value = profile.engine.moveOverhead; if (overheadVal) overheadVal.textContent = profile.engine.moveOverhead + "ms"; }

    // Highlight active rating chip
    const ratingChips = panel.querySelectorAll(".rating-chip");
    ratingChips.forEach(chip => {
      chip.classList.toggle("active", parseInt(chip.dataset.rating) === simulatedRating);
    });

    dbg("Profile applied: " + profile.name + " (" + profile.id + ")");
    console.log("[MagnusBot] Mode profile applied:", profile.id, profile);
  }

  /**
   * Show the mode selection screen, hide the active game screen.
   */
  function showModeSelect() {
    if ($modeSelect) { $modeSelect.classList.remove("hidden"); $modeSelect.classList.add("slide-in"); }
    if ($activeGame) { $activeGame.classList.add("hidden"); $activeGame.classList.remove("slide-in"); }
    if ($modeIndicator) $modeIndicator.style.display = "none";
  }

  /**
   * Show the active game screen, hide mode selection.
   */
  function showActiveGame() {
    if ($activeGame) { $activeGame.classList.remove("hidden"); $activeGame.classList.add("slide-in"); }
    if ($modeSelect) { $modeSelect.classList.add("hidden"); $modeSelect.classList.remove("slide-in"); }
    if ($modeIndicator) $modeIndicator.style.display = "flex";
  }

  /**
   * Auto-detect time control from chess.com page and return matching profile ID.
   */
  function autoDetectMode() {
    // Try to detect time control from various chess.com DOM elements
    const tcSelectors = [
      "[class*='time-control']", "[class*='game-time']", "[data-cy='time-control']",
      ".time-selector-component", ".clock-component", ".game-setup-time",
      "[class*='TimeControl']", "[class*='timeControl']"
    ];
    let tcText = "";
    for (const sel of tcSelectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent) {
        tcText = el.textContent.trim();
        break;
      }
    }

    // Also check URL for hints
    const url = location.href.toLowerCase();
    if (url.includes("/daily")) return "daily";
    if (url.includes("/play/computer") || url.includes("/bots")) return "bot_hard";

    // Parse time control text
    const tcMatch = tcText.match(/(\d+)\s*[|+]\s*(\d+)/);
    if (tcMatch) {
      const base = parseInt(tcMatch[1]);
      const inc = parseInt(tcMatch[2]);
      // Map to known profiles
      if (base <= 1 && inc === 0) return "bullet_1_0";
      if (base <= 1 && inc === 1) return "bullet_1_1";
      if (base <= 2 && inc <= 1) return "bullet_2_1";
      if (base === 3 && inc === 0) return "blitz_3_0";
      if (base === 3 && inc <= 2) return "blitz_3_2";
      if (base === 5 && inc === 0) return "blitz_5_0";
      if (base === 5 && inc <= 3) return "blitz_5_3";
      if (base === 10 && inc === 0) return "rapid_10_0";
      if (base === 15) return "rapid_15_10";
      if (base >= 30 && inc === 0) return "rapid_30_0";
      if (base >= 30 && inc > 0) return "rapid_30_20";
      // Fallback by ranges
      if (base <= 2) return "bullet_2_1";
      if (base <= 5) return "blitz_5_0";
      if (base <= 15) return "rapid_10_0";
      return "rapid_30_0";
    }

    // Check clock values as fallback
    const clocks = readClocks ? readClocks() : null;
    if (clocks && clocks.my !== null) {
      if (clocks.my <= 60) return "bullet_1_0";
      if (clocks.my <= 120) return "bullet_2_1";
      if (clocks.my <= 180) return "blitz_3_0";
      if (clocks.my <= 300) return "blitz_5_0";
      if (clocks.my <= 600) return "rapid_10_0";
      if (clocks.my <= 900) return "rapid_15_10";
      return "rapid_30_0";
    }

    return null; // can't detect
  }

  // ─── MODE SELECTION UI EVENTS ───
  {
    // Mode button clicks
    const modeBtns = panel.querySelectorAll(".mode-btn[data-mode-id]");
    modeBtns.forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.modeId;
        const mp = window.__magnusModeProfiles;
        if (!mp) return;
        const profile = mp.get(id);
        if (!profile) return;

        // Deselect all, select this one
        modeBtns.forEach(b => b.classList.remove("selected"));
        btn.classList.add("selected");

        // Apply the profile
        applyProfile(profile);

        // Switch to active game view
        setTimeout(() => showActiveGame(), 300);
      });
    });

    // Category collapse/expand
    const catHeaders = panel.querySelectorAll(".mode-category-header");
    catHeaders.forEach(header => {
      header.addEventListener("click", () => {
        const cat = header.parentElement;
        if (cat) cat.classList.toggle("collapsed");
      });
    });

    // Mode change button (in mode indicator)
    if ($modeChange) {
      $modeChange.addEventListener("click", () => {
        if (running) return; // Don't allow mode change while running
        showModeSelect();
      });
    }

    // Settings drawer toggle
    const settingsToggle = panel.querySelector("#mb-settings-toggle-btn");
    const settingsDrawer = panel.querySelector("#mb-settings-drawer");
    if (settingsToggle && settingsDrawer) {
      settingsToggle.addEventListener("click", () => {
        settingsDrawer.classList.toggle("open");
        settingsToggle.textContent = settingsDrawer.classList.contains("open")
          ? "\u2699 Hide Settings"
          : "\u2699 Advanced Settings";
      });
    }

    // Rating chip clicks
    const ratingChips = panel.querySelectorAll(".rating-chip[data-rating]");
    ratingChips.forEach(chip => {
      chip.addEventListener("click", () => {
        const rating = parseInt(chip.dataset.rating);
        simulatedRating = rating;
        ratingChips.forEach(c => c.classList.remove("active"));
        chip.classList.add("active");
        const humStatus = panel.querySelector("#mb-humanizer-status");
        if (humStatus && humanizerEnabled) {
          humStatus.textContent = "Simulating ~" + simulatedRating + " Elo";
        }
      });
    });

    // Engine tuning sliders
    const hashSlider = panel.querySelector("#mb-tune-hash");
    const hashVal = panel.querySelector("#mb-tune-hash-val");
    if (hashSlider) {
      hashSlider.addEventListener("input", () => {
        const v = parseInt(hashSlider.value);
        if (hashVal) hashVal.textContent = v;
        if (window.__mbConfig) window.__mbConfig.hashMb = v;
        if (engine && engineReady) engine.postMessage("setoption name Hash value " + v);
      });
    }

    const contemptSlider = panel.querySelector("#mb-tune-contempt");
    const contemptVal = panel.querySelector("#mb-tune-contempt-val");
    if (contemptSlider) {
      contemptSlider.addEventListener("input", () => {
        const v = parseInt(contemptSlider.value);
        if (contemptVal) contemptVal.textContent = v;
        if (window.__mbConfig) window.__mbConfig.contempt = v;
      });
    }

    const overheadSlider = panel.querySelector("#mb-tune-overhead");
    const overheadVal = panel.querySelector("#mb-tune-overhead-val");
    if (overheadSlider) {
      overheadSlider.addEventListener("input", () => {
        const v = parseInt(overheadSlider.value);
        if (overheadVal) overheadVal.textContent = v + "ms";
        if (window.__mbConfig) window.__mbConfig.moveOverhead = v;
        if (engine && engineReady) engine.postMessage("setoption name Move Overhead value " + v);
      });
    }
  }

  // ─── APPLY DEFAULT PROFILE ON LOAD ───
  {
    const mp = window.__magnusModeProfiles;
    if (mp) {
      const defaultProfile = mp.getDefault();
      if (defaultProfile) applyProfile(defaultProfile);
    }
  }

  // ─── HUMANIZER UI ───
  {
    const humToggle = panel.querySelector("#mb-humanizer-toggle");
    const humStatus = panel.querySelector("#mb-humanizer-status");
    if (humToggle) {
      humToggle.addEventListener("click", () => {
        humanizerEnabled = !humanizerEnabled;
        humToggle.style.background = humanizerEnabled ? "#22c55e" : "#374151";
        humToggle.querySelector("span").style.transform = humanizerEnabled ? "translateX(16px)" : "translateX(0)";
        humStatus.textContent = humanizerEnabled
          ? "Simulating ~" + simulatedRating + " Elo"
          : "Disabled — raw engine output";
      });
    }
  }

  // ─── AUTO-PLAY UI ───
  {
    const apToggle = panel.querySelector("#mb-autoplay-toggle");
    const apStatus = panel.querySelector("#mb-autoplay-status");
    if (apToggle) {
      apToggle.addEventListener("click", () => {
        autoRunEnabled = !autoRunEnabled;
        apToggle.style.background = autoRunEnabled ? "#60a5fa" : "#374151";
        apToggle.querySelector("span").style.transform = autoRunEnabled ? "translateX(16px)" : "translateX(0)";
        apStatus.textContent = autoRunEnabled
          ? "On — auto-starts new games"
          : "Off — manual RUN required";
      });
    }
  }

  // ─── DRUNK MAGNUS UI ───
  {
    const drunkToggle = panel.querySelector("#mb-drunk-toggle");
    const drunkControls = panel.querySelector("#mb-drunk-controls");
    const drunkProb = panel.querySelector("#mb-drunk-prob");
    const drunkProbVal = panel.querySelector("#mb-drunk-prob-val");
    const drunkStatus = panel.querySelector("#mb-drunk-status");

    drunkToggle.addEventListener("click", () => {
      if (panel.querySelector("#mb-drunk-section").classList.contains("locked")) return;
      const newState = !drunkMagnusEnabled;
      setDrunkMagnus(newState);
      drunkToggle.classList.toggle("on", newState);
      drunkControls.style.display = newState ? "block" : "none";
      drunkStatus.textContent = newState ? "🍺 Playing like a human..." : "";
    });

    drunkProb.addEventListener("input", () => {
      if (panel.querySelector("#mb-drunk-section").classList.contains("locked")) return;
      const val = parseInt(drunkProb.value);
      setDrunkProbability(val);
      drunkProbVal.textContent = val + "%";
    });
  }

  // ─── UPDATE V7 UI HELPERS ───
  function updatePhaseUI(fenKey) {
    if (!window.__magnusEndgame || !$phase) return;
    const info = window.__magnusEndgame.classify(fenKey);
    if (info && info.phase) {
      $phase.textContent = info.phase.replace(/_/g, " ").toUpperCase();
      $phase.className = info.phase;
    }
  }

  function updateStabilityUI() {
    if (!$stab) return;
    if (stabilityCount >= 3) {
      $stab.textContent = "\u26A1 Stable (" + stabilityCount + ")";
      $stab.className = "stable";
    } else if (stabilityCount >= 1) {
      $stab.textContent = "\uD83D\uDD04 Evaluating\u2026";
      $stab.className = "unstable";
    } else {
      $stab.textContent = "";
    }
  }

  function updateWdlBar(w, d, l) {
    if (!$wdlBar) return;
    const total = w + d + l || 1;
    $wdlBarW.style.width = (w / total * 100).toFixed(1) + "%";
    $wdlBarD.style.width = (d / total * 100).toFixed(1) + "%";
    $wdlBarL.style.width = (l / total * 100).toFixed(1) + "%";
  }

  // ═══════════════════════════════════════════════
  //  INDEXEDDB — persist everything across sessions
  // ═══════════════════════════════════════════════

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = e => {
        const d = e.target.result;
        if (!d.objectStoreNames.contains("games"))
          d.createObjectStore("games", { keyPath: "id", autoIncrement: true });
        if (!d.objectStoreNames.contains("brain"))
          d.createObjectStore("brain", { keyPath: "key" });
      };
      req.onsuccess = e => { db = e.target.result; resolve(db); };
      req.onerror = e => { dbg("DB error"); reject(e); };
    });
  }

  async function saveBrain() {
    if (!db) return;
    const tx = db.transaction("brain", "readwrite");
    const st = tx.objectStore("brain");
    st.put({ key: "learnedBook", data: learnedBook });
    st.put({ key: "blunderMemory", data: blunderMemory });
    st.put({ key: "stats", data: { gameCount, winCount, lossCount, drawCount } });
  }

  async function loadBrain() {
    if (!db) return;
    return new Promise(resolve => {
      const tx = db.transaction("brain", "readonly");
      const st = tx.objectStore("brain");

      const r1 = st.get("learnedBook");
      r1.onsuccess = () => { if (r1.result) learnedBook = r1.result.data; };

      const r2 = st.get("blunderMemory");
      r2.onsuccess = () => { if (r2.result) blunderMemory = r2.result.data; };

      const r3 = st.get("stats");
      r3.onsuccess = () => {
        if (r3.result) {
          const s = r3.result.data;
          gameCount = s.gameCount || 0;
          winCount  = s.winCount || 0;
          lossCount = s.lossCount || 0;
          drawCount = s.drawCount || 0;
        }
      };

      tx.oncomplete = () => {
        statsLoaded = true;
        updateStatsUI();
        dbg("Brain loaded: " + Object.keys(learnedBook).length + " positions, " +
            Object.keys(blunderMemory).length + " blunders");
        resolve();
      };
    });
  }

  async function saveGame(gameData) {
    if (!db) return;
    const tx = db.transaction("games", "readwrite");
    tx.objectStore("games").add(gameData);
  }

  async function resetBrain() {
    learnedBook = {};
    blunderMemory = {};
    gameCount = 0; winCount = 0; lossCount = 0; drawCount = 0;
    if (db) {
      const tx = db.transaction(["brain", "games"], "readwrite");
      tx.objectStore("brain").clear();
      tx.objectStore("games").clear();
    }
    updateStatsUI();
    dbg("Brain reset \u2713");
  }

  panel.querySelector("#mb-reset-btn").addEventListener("click", () => {
    if (confirm("Reset all learned data? This clears game history, opening book, and blunder memory.")) {
      resetBrain();
    }
  });

  // ─── RESTART CLIENT ───
  // Full reinitialize: stops the bot, restarts the Stockfish engine,
  // resets all game state, and reconnects the board observer.
  // This is the "have you tried turning it off and on again" button.
  panel.querySelector("#mb-restart-btn").addEventListener("click", () => {
    dbg("🔄 Restarting Magnus Bot client...");
    $s.textContent = "🔄 Restarting...";

    // 1. Stop the bot if running
    if (running) stop("Restarting...");

    // 2. Clear ALL state
    thinking = false;
    thinkingStartedAt = 0;
    moveInFlight = false;
    gameOverHandled = false;
    lastFen = "";
    lastMoveAt = 0;
    lastThinkAt = 0;
    lastSuccessfulMoveAt = 0;
    newGameDetectedAt = 0;
    moveNumber = 0;
    isPondering = false;
    isPreThinking = false;
    lastPreThinkFen = "";
    bestmovesToIgnore = 0;
    cachedBest = null;
    cachedPonder = null;
    cachedEvalCp = null;
    cachedWdl = null;
    ponderMove = null;
    ponderFenAfter = null;
    ponderPositionCmd = null;
    lastOurMove = null;
    lastOurFen = null;
    lastStableBest = null;
    stabilityCount = 0;
    currentWdl = null;
    blunderResearchMove = null;
    multiPvMoves = [];
    lastEvalCp = 0;
    currentGameLog = [];

    // 3. Restart the Stockfish engine
    engineReady = false;
    if (engine) {
      try {
        engine.postMessage("stop");
        engine.postMessage("quit");
      } catch (_) {}
      try { engine.terminate(); } catch (_) {}
      engine = null;
    }
    $engInfo.textContent = "🔄 Restarting engine...";
    initEngine();

    // 4. Reconnect board observer
    if (currentObserver) {
      try { currentObserver.disconnect(); } catch (_) {}
      currentObserver = null;
    }
    lastBoardEl = null;
    ensureBoardObserver();

    // 5. Reset UI
    $m.textContent = "\u2014";
    $e.textContent = "";
    $wdl.textContent = "";
    $src.textContent = "";
    $brain.textContent = "";
    $clockVal.textContent = "\u2014";
    $oppClock.textContent = "\u2014";
    $mtVal.textContent = "";
    $b.textContent = "\u25B6 RUN";
    $b.className = "ready";
    updateStabilityUI();
    updateStatsUI();

    // 6. Brief visual feedback
    const restartBtn = panel.querySelector("#mb-restart-btn");
    restartBtn.textContent = "✅ Restarted!";
    restartBtn.style.color = "#22c55e";
    restartBtn.style.borderColor = "#22c55e";
    setTimeout(() => {
      restartBtn.textContent = "\u21BB Restart Client";
      restartBtn.style.color = "";
      restartBtn.style.borderColor = "";
      $s.textContent = "✅ Client restarted — ready to go!";
    }, 1500);

    dbg("✅ Magnus Bot client fully restarted");
  });

  function updateStatsUI() {
    $games.textContent   = gameCount;
    $wins.textContent    = winCount;
    $losses.textContent  = lossCount;
    $draws.textContent   = drawCount;
    $winrate.textContent = gameCount > 0
      ? Math.round(winCount / gameCount * 100) + "%"
      : "\u2014";
    $booksize.textContent = Object.keys(learnedBook).length;
  }

  // Init DB
  openDB().then(loadBrain).catch(e => dbg("DB init failed: " + e));

  // ═══════════════════════════════════════════════
  //  LEARNING ENGINE
  // ═══════════════════════════════════════════════

  function boardKey(fen) {
    return fen ? fen.split(" ")[0] : "";
  }

  function logMove(fen, move, evalCp, source) {
    currentGameLog.push({
      fen: boardKey(fen),
      fullFen: fen,
      move,
      evalCp: evalCp || 0,
      source,
      time: Date.now()
    });
    moveNumber++;
  }

  function learnFromGame(result) {
    gameCount++;
    if (result === "win") winCount++;
    else if (result === "loss") lossCount++;
    else drawCount++;

    const log = currentGameLog;
    if (log.length < 2) { saveBrain(); updateStatsUI(); return; }

    // ── Learn openings (first 15 moves = 30 ply) ──
    const openingMoves = log.slice(0, Math.min(30, log.length));
    for (const entry of openingMoves) {
      const key = entry.fen;
      if (!learnedBook[key]) learnedBook[key] = {};
      if (!learnedBook[key][entry.move])
        learnedBook[key][entry.move] = { wins: 0, losses: 0, draws: 0, played: 0 };
      const md = learnedBook[key][entry.move];
      md.played++;
      if (result === "win") md.wins++;
      else if (result === "loss") md.losses++;
      else md.draws++;
    }

    // ── Detect blunders (eval dropped by >150cp) ──
    for (let i = 1; i < log.length; i++) {
      const prev = log[i - 1];
      const curr = log[i];
      const evalDrop = prev.evalCp - curr.evalCp;
      if (evalDrop > 150) {
        const key = prev.fen;
        if (!blunderMemory[key]) blunderMemory[key] = [];
        const exists = blunderMemory[key].find(b => b.move === prev.move);
        if (!exists) {
          blunderMemory[key].push({ move: prev.move, drop: evalDrop });
          dbg("\uD83D\uDCDD Learned blunder: " + prev.move + " lost " + evalDrop + "cp");
        }
      }
    }

    saveGame({
      date: new Date().toISOString(),
      color: myColor,
      result,
      moves: log.length,
      log
    });

    saveBrain();
    updateStatsUI();

    $brain.textContent = result === "win"
      ? "\uD83E\uDDE0 Learned " + openingMoves.length + " positions from this WIN"
      : result === "loss"
        ? "\uD83E\uDDE0 Analyzed loss \u2014 avoiding " + Object.keys(blunderMemory).length + " blunders"
        : "\uD83E\uDDE0 Updated opening book from draw";

    dbg("Learned from " + result + ": " + log.length + " moves, book=" +
        Object.keys(learnedBook).length + " blunders=" + Object.keys(blunderMemory).length);
  }

  function getLearnedMove(fen) {
    const key = boardKey(fen);
    const book = learnedBook[key];
    if (!book) return null;

    const moves = Object.entries(book);
    if (moves.length === 0) return null;

    let best = null;
    let bestScore = -Infinity;

    for (const [move, data] of moves) {
      if (data.played < 1) continue;

      // Skip known blunders
      const blunders = blunderMemory[key];
      if (blunders && blunders.find(b => b.move === move)) continue;

      const score = data.wins * 1.0 - data.losses * 2.0 + data.draws * 0.3;
      const confidence = data.played;

      if (confidence >= 2 && score > 0 && score > bestScore) {
        bestScore = score;
        best = { move, data, score, confidence };
      }
    }

    return best;
  }

  function isKnownBlunder(fen, move) {
    const key = boardKey(fen);
    const blunders = blunderMemory[key];
    if (!blunders) return false;
    return blunders.some(b => b.move === move);
  }

  function detectGameResult() {
    // ── Gather candidate text from multiple chess.com game-over elements ──
    const candidateSelectors = [
      ".game-over-header-component",
      ".game-over-header-title",
      ".game-over-header-subtitle",
      ".game-over-header",
      "[class*='game-over-header']",
      "[class*='modal-game-over'] [class*='header']",
      "[class*='modal-game-over'] [class*='title']",
      "[class*='modal-game-over'] [class*='subtitle']",
      ".board-modal-container-container",
      ".board-modal-container",
      "[class*='game-over']",
      "[class*='game-result']",
      "[class*='result']",
      "[data-cy='game-over-modal']",
      "[data-cy='game-result']",
      "[data-test='game-over']",
    ];

    // Collect all unique text snippets from matching elements (deduplicate by element)
    const seen = new Set();
    const texts = [];
    for (const sel of candidateSelectors) {
      const els = document.querySelectorAll(sel);
      for (const el of els) {
        if (seen.has(el)) continue;
        seen.add(el);
        const r = el.getBoundingClientRect();
        // Skip hidden/collapsed elements
        if (r.width === 0 && r.height === 0) continue;
        const txt = (el.textContent || "").trim();
        if (txt.length > 0 && txt.length < 500) texts.push(txt);
      }
    }

    // Also check the board-modal inner text as a catch-all
    const boardModal = document.querySelector(".board-modal-container");
    if (boardModal) {
      const mt = (boardModal.textContent || "").trim();
      if (mt.length > 0 && mt.length < 500 && !texts.includes(mt)) texts.push(mt);
    }

    // ── Parse all collected text for result indicators ──
    for (const raw of texts) {
      const lower = raw.toLowerCase();

      // ── WIN detection ──
      if (lower.includes("you won") || lower.includes("you win")) return "win";
      if (lower.includes("you lost") || lower.includes("you lose")) return "loss";

      // ── Decisive result by method ──
      const isDecisive = lower.includes("won on time") || lower.includes("by checkmate") ||
        lower.includes("by resignation") || lower.includes("by timeout") ||
        lower.includes("by abandonment") || lower.includes("abandoned") ||
        lower.includes("checkmate") || lower.includes("won by") ||
        lower.includes("wins by") || lower.includes("resigned") ||
        lower.includes("timeout") || lower.includes("flag");

      if (isDecisive) {
        // Determine winner by color mention
        if (lower.includes("white won") || lower.includes("white wins"))
          return myColor === "w" ? "win" : "loss";
        if (lower.includes("black won") || lower.includes("black wins"))
          return myColor === "b" ? "win" : "loss";
        // Determine by score notation
        if (raw.includes("1-0")) return myColor === "w" ? "win" : "loss";
        if (raw.includes("0-1")) return myColor === "b" ? "win" : "loss";
        // If we can see "checkmate" or "resignation" but can't tell who,
        // check whose turn it is — the player NOT to move was checkmated
        if (lower.includes("checkmate")) {
          const turn = whoseTurn();
          // In checkmate, the side to move is the one who lost
          return turn === myColor ? "loss" : "win";
        }
        // Generic decisive — assume loss (conservative for learning)
        // unless we can find more info
        continue;
      }

      // ── DRAW detection ──
      if (lower.includes("game drawn") || lower.includes("draw by") ||
          lower.includes("drawn by") || lower.includes("stalemate") ||
          lower.includes("by repetition") || lower.includes("by insufficient material") ||
          lower.includes("insufficient material") || lower.includes("by agreement") ||
          lower.includes("by 50-move") || lower.includes("50-move rule") ||
          lower.includes("time vs insufficient") || lower.includes("½") ||
          lower.includes("1/2-1/2") || lower.includes("1/2") ||
          (lower.includes("draw") && !lower.includes("draw-offer") && !lower.includes("draw offer"))) {
        return "draw";
      }

      // ── Score notation fallback ──
      if (raw.includes("1-0")) return myColor === "w" ? "win" : "loss";
      if (raw.includes("0-1")) return myColor === "b" ? "win" : "loss";
    }

    // ── Last resort: check aria-labels and data attributes ──
    const ariaEls = document.querySelectorAll(
      "[aria-label*='won'],[aria-label*='lost'],[aria-label*='draw'],[aria-label*='checkmate']," +
      "[aria-label*='resign'],[aria-label*='stalemate'],[aria-label*='timeout']"
    );
    for (const el of ariaEls) {
      const label = (el.getAttribute("aria-label") || "").toLowerCase();
      if (label.includes("you won") || label.includes("you win")) return "win";
      if (label.includes("you lost") || label.includes("you lose")) return "loss";
      if (label.includes("draw") || label.includes("stalemate")) return "draw";
      if (label.includes("white won") || label.includes("white wins"))
        return myColor === "w" ? "win" : "loss";
      if (label.includes("black won") || label.includes("black wins"))
        return myColor === "b" ? "win" : "loss";
    }

    return "unknown";
  }

  // ─── DRAG ───
  {
    const h = panel.querySelector("#mb-head");
    let dr = false, ox = 0, oy = 0;
    h.addEventListener("mousedown", e => {
      dr = true; ox = e.clientX - panel.offsetLeft; oy = e.clientY - panel.offsetTop;
      panel.classList.add("dragging");
    });
    window.addEventListener("mousemove", e => {
      if (!dr) return;
      panel.style.left = (e.clientX - ox) + "px";
      panel.style.top = (e.clientY - oy) + "px";
      panel.style.right = "auto";
    });
    window.addEventListener("mouseup", () => { dr = false; panel.classList.remove("dragging"); });
  }

  // ═══════════════════════════════════════════════
  //  CLOCK READING (v7 — reads BOTH clocks)
  // ═══════════════════════════════════════════════

  /**
   * Parse clock text "1:00", "0:45.3", "0:03.1", "10:00" → seconds
   */
  function parseClockText(text) {
    const parts = text.match(/(\d+):(\d+)(?:\.(\d))?/);
    if (!parts) return null;
    const mins = parseInt(parts[1]);
    const secs = parseInt(parts[2]);
    const tenths = parts[3] ? parseInt(parts[3]) : 0;
    return mins * 60 + secs + tenths / 10;
  }

  /**
   * Read both clocks from the DOM.
   * Returns { my: seconds, opp: seconds } or null if unreadable.
   */
  function readClocks() {
    const clocks = document.querySelectorAll("[class*='clock']");
    const board = getBoard();
    if (!board) return null;
    const bRect = board.getBoundingClientRect();
    const fl = isFlipped();

    let myClock = null, oppClock = null;

    for (const ck of clocks) {
      const r = ck.getBoundingClientRect();
      if (r.width < 5 || r.height < 5) continue;

      const text = ck.textContent.trim();
      const sec = parseClockText(text);
      if (sec === null) continue;

      const isBottom = r.top > bRect.top + bRect.height * 0.4;
      const isMy = fl ? !isBottom : isBottom;

      if (isMy) myClock = sec;
      else oppClock = sec;
    }

    if (myClock === null && oppClock === null) return null;
    return { my: myClock, opp: oppClock };
  }

  /**
   * Convenience: read my clock only
   */
  function readMyClock() {
    const clocks = readClocks();
    return clocks ? clocks.my : null;
  }

  /**
   * Detect the time control increment from the game settings.
   * Looks for patterns like "1 | 0", "3 | 2", "5+3" etc in the page.
   * Returns increment in seconds, or 0 if undetectable.
   */
  function detectIncrement() {
    // Look for time control indicators on chess.com
    const selectors = [
      "[class*='time-control']",
      "[class*='game-time']",
      "[class*='time-selector']",
      "[data-cy='time-control']"
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) {
        const txt = el.textContent.trim();
        // Match "1 | 0", "1|0", "3+2", "3 + 2", "5|5", etc.
        const m = txt.match(/\d+\s*[|+]\s*(\d+)/);
        if (m) return parseInt(m[1]);
      }
    }
    // Default: assume 0 increment (pure bullet)
    return 0;
  }

  /**
   * Update clock display UI
   */
  function updateClockUI(clocks) {
    if (!clocks) return;

    if (clocks.my !== null) {
      const mins = Math.floor(clocks.my / 60);
      const secs = (clocks.my % 60).toFixed(1);
      $clockVal.textContent = mins + ":" + (secs < 10 ? "0" : "") + secs;
    }
    if (clocks.opp !== null) {
      const mins = Math.floor(clocks.opp / 60);
      const secs = (clocks.opp % 60).toFixed(1);
      $oppClock.textContent = mins + ":" + (secs < 10 ? "0" : "") + secs;
    }

  }

  // ═══════════════════════════════════════════════
  //  SF18 TIME MANAGEMENT (v7 — proper go wtime/btime)
  // ═══════════════════════════════════════════════

  /**
   * Build the `go` command for SF18 using proper wtime/btime/winc/binc.
   * Falls back to `go movetime X` if clocks are unreadable.
   *
   * @param {string} fen — current position FEN
   * @returns {string} UCI go command
   */
  function buildGoCommand(fen) {
    const clocks = readClocks();
    const inc = cachedIncrement;  // use cached value (set once at run())

    updateClockUI(clocks);

    // ── EMERGENCY SPEED: force tiny movetime when clock is critically low ──
    const emergThresh = cfg("emergencyThreshold");
    const emergMt = cfg("emergencyMovetime");
    if (clocks && clocks.my !== null && clocks.my < emergThresh) {
      // PANIC MODE: ignore all time management, just play FAST
      let panicMt;
      if (clocks.my < 2) panicMt = cfg("thinkMin");          // < 2s: absolute minimum
      else if (clocks.my < 5) panicMt = Math.min(emergMt, 25); // < 5s: ~25ms
      else if (clocks.my < 10) panicMt = emergMt;              // < 10s: emergency
      else panicMt = Math.min(emergMt * 2, 100);               // < threshold: moderate panic
      currentMoveTime = panicMt;
      $mtVal.textContent = "(\u26A0" + panicMt + "ms)";
      return "go movetime " + panicMt;
    }

    // Endgame time adjustment
    let timeAdjust = 1.0;
    if (window.__magnusEndgame) {
      try {
        const eg = window.__magnusEndgame.classify(fen);
        timeAdjust = eg.timeMultiplier || 1.0;

        // Stability bonus: if bestmove is stable, think less
        if (stabilityCount >= 3) {
          timeAdjust *= 0.7;
        } else if (stabilityCount >= 2) {
          timeAdjust *= 0.85;
        }
      } catch (_) {}
    }

    // ── BULLET MODE: aggressively reduce thinking time ──
    if (isBulletMode() && clocks && clocks.my !== null) {
      const myMs = Math.max(1, Math.round(clocks.my * 1000));
      // In bullet, use go movetime instead of wtime/btime for tighter control
      // SF18's own time management can overshoot in sub-1-minute games
      let mt;
      if (myMs > 40000) mt = Math.min(cfg("thinkMax"), 300);
      else if (myMs > 30000) mt = Math.min(cfg("thinkMax"), 250);
      else if (myMs > 20000) mt = Math.min(cfg("thinkMax"), 200);
      else if (myMs > 10000) mt = 150;
      else if (myMs > 5000) mt = 100;
      else if (myMs > 3000) mt = 60;
      else if (myMs > 1500) mt = 30;
      else mt = cfg("thinkMin");

      mt = Math.max(cfg("thinkMin"), Math.round(mt * timeAdjust));
      currentMoveTime = mt;
      $mtVal.textContent = "(\u26A1" + mt + "ms)";
      return "go movetime " + mt;
    }

    // Try proper wtime/btime (for non-bullet modes)
    if (clocks && clocks.my !== null) {
      const myMs  = Math.max(1, Math.round(clocks.my * 1000));
      const oppMs = clocks.opp !== null ? Math.max(1, Math.round(clocks.opp * 1000)) : myMs;
      const incMs = Math.round(inc * 1000);

      let wtime, btime, winc, binc;
      if (myColor === "w") {
        wtime = myMs; btime = oppMs; winc = incMs; binc = incMs;
      } else {
        wtime = oppMs; btime = myMs; winc = incMs; binc = incMs;
      }

      // Estimate movetime for display purposes (using SF18 timeman formula)
      const scaledTime = myMs;
      const ply = moveNumber;
      let centiMTG = 5051;
      if (scaledTime < 1000) centiMTG = scaledTime * 5.051;
      const moveOverhead = cfg("moveOverhead");
      const timeLeft = Math.max(1,
        myMs + (incMs * (centiMTG - 100) - moveOverhead * (200 + centiMTG)) / 100
      );
      const logTimeInSec = Math.log10(Math.max(1, scaledTime) / 1000.0);
      const optConstant = Math.min(0.0032116 + 0.000321123 * logTimeInSec, 0.00508017);
      const maxConstant = Math.max(3.3977 + 3.03950 * logTimeInSec, 2.94761);
      const optScale = Math.min(
        0.0121431 + Math.pow(ply + 2.94693, 0.461073) * optConstant,
        0.213035 * myMs / timeLeft
      ) * timeAdjust;
      const optimumTime = optScale * timeLeft;
      currentMoveTime = Math.max(cfg("thinkMin"), Math.min(cfg("thinkMax"), Math.round(optimumTime)));
      $mtVal.textContent = "(\u2248" + currentMoveTime + "ms)";

      return "go wtime " + wtime + " btime " + btime +
             " winc " + winc + " binc " + binc;
    }

    // Fallback: manual movetime calculation
    const clockSec = clocks && clocks.my !== null ? clocks.my : 30;
    let mt;
    if (clockSec > 40) mt = Math.min(cfg("thinkMax"), clockSec * 20);
    else if (clockSec > 25) mt = 600;
    else if (clockSec > 15) mt = 350;
    else if (clockSec > 8) mt = 150;
    else if (clockSec > 4) mt = 60;
    else if (clockSec > 2) mt = 30;
    else mt = cfg("thinkMin");

    mt = Math.max(cfg("thinkMin"), Math.min(cfg("thinkMax"), Math.round(mt * timeAdjust)));
    currentMoveTime = mt;
    $mtVal.textContent = "(" + mt + "ms)";
    return "go movetime " + mt;
  }

  // ═══════════════════════════════════════════════
  //  STOCKFISH 18 — with proper UCI pondering + WDL
  // ═══════════════════════════════════════════════

  function initEngine() {
    try {
      const api = typeof browser !== "undefined" ? browser : chrome;
      engine = new Worker(api.runtime.getURL("stockfish-wrapper.js"));
      dbg("Engine worker created");
    } catch (e) {
      $s.textContent = "\u274C Engine failed";
      dbg("Engine error: " + e.message);
      return;
    }

    engine.onmessage = ev => {
      const line = (typeof ev.data === "string") ? ev.data : "";

      // ── Heartbeat pong ──
      if (line === "pong") {
        lastPongAt = Date.now();
        pingPending = false;
        return;
      }

      // ── Wrapper status messages ──
      if (line.startsWith("info string wrapper-")) {
        dbg("Wrapper: " + line);
        return;
      }

      // ── UCI OK — configure SF18 ──
      if (line === "uciok") {
        engine.postMessage("setoption name Hash value " + cfg("hashMb"));
        engine.postMessage("setoption name Threads value 1");
        engine.postMessage("setoption name Skill Level value 20");
        engine.postMessage("setoption name Move Overhead value " + cfg("moveOverhead"));
        engine.postMessage("setoption name Ponder value true");
        engine.postMessage("setoption name UCI_ShowWDL value true");
        engine.postMessage("setoption name MultiPV value 1");  // default; Drunk Magnus sets to 3
        engine.postMessage("isready");
      }

      // ── Engine ready ──
      if (line === "readyok") {
        engineReady = true;
        $s.textContent = "Engine ready \u26A1";
        dbg("Engine ready \u2713 (SF18 Hash=" + HASH_MB + "MB, Ponder+WDL on)");
        if ($engInfo) $engInfo.textContent = "\u2705 SF18 NNUE \u2022 Hash " + HASH_MB + "MB";
      }

      // ── Detect engine type from id string ──
      if (line.startsWith("id name")) {
        const engineName = line.slice(8).trim();
        if ($engInfo) $engInfo.textContent = "\u2699\uFE0F " + engineName;
      }

      // ── Parse info lines: eval, WDL, PV, MultiPV ──
      if (line.startsWith("info") && line.includes(" depth ")) {
        // Parse MultiPV index
        const mpvMatch = line.match(/\bmultipv\s+(\d+)/);
        const mpvIndex = mpvMatch ? parseInt(mpvMatch[1]) : 1;

        // If MultiPV 1, reset collected moves (new depth iteration)
        if (mpvIndex === 1) multiPvMoves = [];

        // Parse eval
        const scoreMatch = line.match(/score (cp|mate) (-?\d+)/);

        // Collect PV moves for drunk mode
        const pvMatchDrunk = line.match(/ pv (\S+)/);
        if (pvMatchDrunk && scoreMatch) {
          const cpVal = scoreMatch[1] === "cp" ? parseInt(scoreMatch[2]) : (parseInt(scoreMatch[2]) > 0 ? 30000 : -30000);
          multiPvMoves[mpvIndex - 1] = { move: pvMatchDrunk[1], cp: cpVal, isMate: scoreMatch[1] === "mate" };
        }

        // Only update UI for MultiPV 1 (best line) — not PV 2 and 3
        if (mpvIndex === 1) {
          if (scoreMatch) {
            const cp = scoreMatch[1] === "cp"
              ? parseInt(scoreMatch[2])
              : (parseInt(scoreMatch[2]) > 0 ? 9999 : -9999);

            if (isPondering) {
              cachedEvalCp = cp;
            } else {
              lastEvalCp = cp;
              $e.textContent = scoreMatch[1] === "cp"
                ? ((cp > 0 ? "+" : "") + (cp / 100).toFixed(1))
                : ("M" + scoreMatch[2]);
            }
          }

          // Parse WDL (SF18 feature)
          const wdlMatch = line.match(/\bwdl\s+(\d+)\s+(\d+)\s+(\d+)/);
          if (wdlMatch) {
            const w = parseInt(wdlMatch[1]);
            const d = parseInt(wdlMatch[2]);
            const l = parseInt(wdlMatch[3]);
            if (isPondering) {
              cachedWdl = { w, d, l };
            } else {
              currentWdl = { w, d, l };
              const total = w + d + l || 1;
              const wp = (w / total * 100).toFixed(1);
              const dp = (d / total * 100).toFixed(1);
              const lp = (l / total * 100).toFixed(1);
              $wdl.innerHTML =
                '<span class="wdl-w">' + wp + '%W</span> ' +
                '<span class="wdl-d">' + dp + '%D</span> ' +
                '<span class="wdl-l">' + lp + '%L</span>';
              updateWdlBar(w, d, l);
            }
          }

          // Track stability: capture PV bestmove
          if (!isPondering) {
            const pvMatch = line.match(/ pv (\S+)/);
            if (pvMatch) {
              const pvBest = pvMatch[1];
              if (pvBest === lastStableBest) {
                stabilityCount++;
              } else {
                lastStableBest = pvBest;
                stabilityCount = 1;
              }
              updateStabilityUI();
            }
          }
        } // end mpvIndex === 1
      }

      // ── BESTMOVE handler ──
      if (line.startsWith("bestmove")) {
        const parts = line.split(/\s+/);
        const m = parts[1];
        const ponder = parts.indexOf("ponder") >= 0 ? parts[parts.indexOf("ponder") + 1] : null;

        // ── Discard bestmove from a stopped pre-think search ──
        // When we stop pre-thinking, isPreThinking is set false BEFORE this
        // bestmove arrives. bestmovesToIgnore counter catches that race condition.
        if (bestmovesToIgnore > 0) {
          bestmovesToIgnore--;
          dbg("Discarded stale bestmove (" + bestmovesToIgnore + " more to ignore)");
          return;
        }

        // ── If this was a PRE-THINK result (from "stop" after pre-thinking), ignore it ──
        if (isPreThinking) {
          isPreThinking = false;
          return;
        }

        // ── If this was a PONDER result (from "stop" after ponder miss) ──
        if (isPondering) {
          isPondering = false;
          if (m && m !== "(none)") {
            cachedBest = m;
            cachedPonder = ponder;
            dbg("Ponder result cached: " + m + (ponder ? " ponder:" + ponder : ""));
          }
          return;
        }

        dbg("bestmove: " + m + (ponder ? " ponder:" + ponder : "") +
            " stability:" + stabilityCount);

        if (!m || m === "(none)" || !running) { thinking = false; thinkingStartedAt = 0; return; }

        // ── RACE CONDITION FIX: set moveInFlight + cooldown BEFORE releasing thinking ──
        // This prevents think() from re-entering during the click execution window.
        moveInFlight = true;
        lastMoveAt = Date.now(); // immediate cooldown — blocks re-entry even if moveInFlight check fails
        thinking = false;
        thinkingStartedAt = 0;

        // ── BLUNDER CHECK (skip in bullet — speed > accuracy) ──
        // Guard: if we already re-searched for this blunder and got it again, accept it
        if (!isBulletMode() && isKnownBlunder(lastFen, m) && blunderResearchMove !== m) {
          dbg("\u26A0\uFE0F Engine move " + m + " is a known blunder! Re-searching\u2026");
          $brain.textContent = "\uD83E\uDDE0 Avoiding known blunder " + m;
          const clockSec = readMyClock();
          if (clockSec !== null && clockSec < 5) {
            dbg("\u23F0 Low time, accepting blunder to avoid flag");
          } else {
            blunderResearchMove = m;  // remember so we don't loop forever
            moveInFlight = false; // not executing yet — allow re-search to proceed
            engine.postMessage("stop");
            engine.postMessage("position fen " + lastFen);
            engine.postMessage("go movetime " + Math.min(currentMoveTime + 200, THINK_MAX));
            thinking = true;
            thinkingStartedAt = Date.now();
            return;
          }
        }
        blunderResearchMove = null;  // reset guard after accepting a move

        // ── DRUNK MAGNUS: maybe pick a sub-optimal move ──
        let finalMove = m;
        let drunkPicked = false;

        if (drunkMagnusEnabled && multiPvMoves.length >= 2) {
          const clockSecDrunk = readMyClock();
          // Disable drunk mode in time trouble (< 10s) or if eval is very bad
          const timeSafe = clockSecDrunk === null || clockSecDrunk > 10;
          const positionSafe = lastEvalCp > -200; // don't mess around when losing badly

          const humanCheck = shouldHumanize();
          const effectiveProb = humanCheck.shouldBlunder ? 0.9 : drunkProbability;
          const effectiveMaxLoss = humanCheck.shouldBlunder ? humanCheck.maxCpLoss : drunkMaxCpLoss;
          if (timeSafe && positionSafe && Math.random() < effectiveProb) {
            // Pick a random alternative (2nd or 3rd best)
            const bestCp = multiPvMoves[0] ? multiPvMoves[0].cp : 0;
            const candidates = multiPvMoves.slice(1).filter(pv => {
              if (!pv || !pv.move || pv.move === "(none)") return false;
              if (pv.isMate && pv.cp < 0) return false; // never pick getting mated
              const cpDiff = bestCp - pv.cp;
              return cpDiff <= effectiveMaxLoss; // only if within acceptable loss range
            });

            if (candidates.length > 0) {
              const pick = candidates[Math.floor(Math.random() * candidates.length)];
              finalMove = pick.move;
              drunkPicked = true;
              const cpLoss = bestCp - pick.cp;
              dbg("\uD83C\uDF7A Drunk Magnus! Played " + finalMove + " instead of " + m + " (\u2212" + cpLoss + "cp)");
            }
          }
        }

        // ── Display ──
        $m.textContent = finalMove.toUpperCase();
        $src.textContent = drunkPicked
          ? "\uD83C\uDF7A Drunk Magnus (\u2212" + ((multiPvMoves[0] ? multiPvMoves[0].cp : 0) - (multiPvMoves.find(function(p) { return p && p.move === finalMove; }) || { cp: 0 }).cp) + "cp)"
          : "\uD83D\uDD27 Engine" +
            (stabilityCount >= 3 ? " (stable)" : "") +
            " ~" + currentMoveTime + "ms";
        // ── Execute the move ──
        logMove(lastFen, finalMove, lastEvalCp, drunkPicked ? "drunk-engine" : "engine");
        lastMoveWasBook = false;
        clickMove(finalMove);
        lastMoveAt = Date.now();
        lastOurMove = finalMove;
        lastOurFen = lastFen;
        lastSuccessfulMoveAt = Date.now();

        // Skip UI updates in bullet time trouble for speed
        const _clockNow = readMyClock();
        if (!isBulletMode() || (_clockNow === null || _clockNow > cfg("ultraFastThreshold"))) {
          $s.textContent = drunkPicked
            ? "\uD83C\uDF7A Played " + finalMove.toUpperCase() + " (drunk)"
            : "Played " + finalMove.toUpperCase();
        }

        // ── START PONDERING (v7 — proper UCI protocol) ──
        if (ponder && engineReady && running) {
          startPondering(lastFen, finalMove, ponder);
        }

        // Clear lastFen + moveInFlight AFTER click sequence completes
        // Bullet: tighter delay (clickGap + 3ms), normal: clickGap + 15ms
        const _postClickDelay = isBulletMode() ? cfg("clickGap") + 3 : cfg("clickGap") + 15;
        setTimeout(() => { lastFen = ""; moveInFlight = false; }, _postClickDelay);
      }
    };

    engine.postMessage("uci");
  }
  initEngine();

  // ─── DRUNK MAGNUS HELPERS ───
  function setMultiPV(n) {
    if (engine && engineReady) {
      engine.postMessage("setoption name MultiPV value " + n);
    }
  }

  function setDrunkMagnus(enabled) {
    drunkMagnusEnabled = enabled;
    setMultiPV(enabled ? 3 : 1);
    dbg(enabled ? "🍺 Drunk Magnus ON (probability: " + Math.round(drunkProbability * 100) + "%)"
                : "🧊 Sober mode — best moves only");
  }

  function setDrunkProbability(pct) {
    drunkProbability = Math.max(0, Math.min(1, pct / 100));
    dbg("🍺 Drunk probability: " + Math.round(drunkProbability * 100) + "%");
  }

  // ─── HUMANIZATION HELPERS (Irwin-aware) ───

  /**
   * Log-normal random variable. Human move times follow this distribution.
   * @param {number} median - median time in ms
   * @param {number} sigma - spread (0.4 = tight, 0.8 = wide)
   */
  function logNormalRandom(median, sigma) {
    const u1 = Math.random();
    const u2 = Math.random();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return median * Math.exp(sigma * z);
  }

  /**
   * Compute a human-like move delay based on position characteristics.
   * Key insight from Irwin: humans think longer on complex positions (low ambiguity)
   * and play faster on obvious moves (captures, recaptures, forced).
   *
   * Irwin features modeled: emt/timeAvg, abs(emt-timeAvg)/timeAvg
   */
  function humanizedDelay(baseMs, fen, isCapture, isBookMove) {
    if (!humanizerEnabled) return 0;
    if (isBookMove) {
      // Book moves: humans play quickly but not instantly
      // Vary between 100-400ms (looks like they "knew" the move)
      return Math.round(logNormalRandom(200, 0.5));
    }

    // Base delay from log-normal (human-like distribution)
    let delay = logNormalRandom(baseMs, 0.5);

    // Complexity factor: count pieces for rough position complexity
    const fenKey = fen ? fen.split(" ")[0] : "";
    const pieceCount = (fenKey.match(/[pnbrqkPNBRQK]/g) || []).length;

    // More pieces = more complex = think longer
    if (pieceCount > 24) delay *= 1.2;       // complex middlegame
    else if (pieceCount < 10) delay *= 0.7;   // simple endgame

    // Captures are "obvious" — humans play them faster
    if (isCapture) delay *= 0.5 + Math.random() * 0.3;

    // Occasional "long think" (1 in 8 moves) — simulates human pausing to calculate
    if (Math.random() < 0.12) delay *= 2.0 + Math.random() * 1.5;

    // Occasional "instant" move (1 in 10) — simulates premove/quick response
    if (Math.random() < 0.10) delay = 50 + Math.random() * 100;

    // Floor and cap
    delay = Math.max(30, Math.min(3000, delay));

    // Track for variance analysis
    moveTimeHistory.push(delay);
    if (moveTimeHistory.length > 20) moveTimeHistory.shift();

    return Math.round(delay);
  }

  /**
   * Decide whether to play a suboptimal move this turn (human-like inaccuracy).
   * Based on Irwin's detection of unnaturally low/consistent WCL.
   * Returns { shouldBlunder: bool, maxCpLoss: number }
   */
  function shouldHumanize() {
    if (!humanizerEnabled) return { shouldBlunder: false, maxCpLoss: 0 };

    const target = HUMAN_ACPL_TARGETS[simulatedRating] || HUMAN_ACPL_TARGETS[2800];

    // Don't blunder if we've used our budget for this game
    if (humanBlundersUsed >= humanBlunderBudget) {
      return { shouldBlunder: false, maxCpLoss: 0 };
    }

    // Don't blunder in critical positions (low time, losing badly)
    const clock = readMyClock();
    if (clock !== null && clock < 10) return { shouldBlunder: false, maxCpLoss: 0 };
    if (lastEvalCp < -200) return { shouldBlunder: false, maxCpLoss: 0 };

    // Roll the dice based on blunder rate
    if (Math.random() < target.blunderRate) {
      humanBlundersUsed++;
      // Scale the loss by simulated rating
      const maxLoss = target.acpl * (1.5 + Math.random());
      return { shouldBlunder: true, maxCpLoss: Math.round(maxLoss) };
    }

    return { shouldBlunder: false, maxCpLoss: 0 };
  }

  /**
   * Initialize per-game humanization parameters.
   * Called at the start of each game (in run()).
   * Varies accuracy game-to-game to avoid consistency (Irwin signal #3).
   */
  function initGameHumanization() {
    const target = HUMAN_ACPL_TARGETS[simulatedRating] || HUMAN_ACPL_TARGETS[2800];

    // Vary accuracy ±30% game-to-game (humans aren't consistent)
    const variance = 0.7 + Math.random() * 0.6; // 0.7 to 1.3
    gameAccuracyTarget = Math.round(target.acpl * variance);

    // Budget blunders for this game (based on expected game length ~40 moves)
    humanBlunderBudget = Math.max(0, Math.round(40 * target.blunderRate * variance));
    humanBlundersUsed = 0;
    movesThisGame = 0;
    moveTimeHistory = [];
    lastMoveWasBook = false;

    dbg("🎭 Humanizer: target ACPL=" + gameAccuracyTarget +
        ", blunder budget=" + humanBlunderBudget +
        ", simulated ~" + simulatedRating);
  }

  /**
   * Try to detect the opponent's rating from the chess.com DOM.
   * Looks for rating numbers near player name/info elements.
   * Returns a number (e.g., 1200) or null.
   */
  function detectOpponentRating() {
    try {
      // Chess.com shows ratings in user-tagline / player-component elements
      const board = getBoard();
      if (!board) return null;
      const bRect = board.getBoundingClientRect();
      const fl = isFlipped();

      // Find all elements that might contain ratings
      const candidates = document.querySelectorAll(
        "[class*='user-tagline'] [class*='rating']," +
        "[class*='player-component'] [class*='rating']," +
        "[class*='player-info'] [class*='rating']," +
        "[class*='board-player'] [class*='rating']," +
        "[class*='user-rating']," +
        "[data-cy='player-rating']"
      );

      for (const el of candidates) {
        const r = el.getBoundingClientRect();
        if (r.width < 5 || r.height < 5) continue;

        // Opponent is at the TOP of the board (when not flipped)
        const isTop = r.top < bRect.top + bRect.height * 0.4;
        const isOpponent = fl ? !isTop : isTop;
        if (!isOpponent) continue;

        const text = (el.textContent || "").trim();
        // Extract rating number — handle formats like "(1234)", "1234", "1234?"
        const ratingMatch = text.match(/\(?(\d{3,4})\)?/);
        if (ratingMatch) {
          return parseInt(ratingMatch[1]);
        }
      }

      // Fallback: scan all text near the top of the board
      const allPlayerEls = document.querySelectorAll(
        "[class*='user-tagline'],[class*='player-component']," +
        "[class*='player-info'],[class*='board-player']"
      );
      for (const el of allPlayerEls) {
        const r = el.getBoundingClientRect();
        if (r.width < 5 || r.height < 5) continue;
        const isTop = r.top < bRect.top + bRect.height * 0.4;
        const isOpponent = fl ? !isTop : isTop;
        if (!isOpponent) continue;

        const text = (el.textContent || "").trim();
        const ratingMatch = text.match(/\b(\d{3,4})\b/);
        if (ratingMatch) {
          const val = parseInt(ratingMatch[1]);
          if (val >= 100 && val <= 3500) return val;
        }
      }

      return null;
    } catch (_) {
      return null;
    }
  }

  // ─── ENGINE HEALTH CHECK ───
  let lastPongAt = Date.now();
  let pingPending = false;

  setInterval(() => {
    if (!engine || !engineReady) return;
    if (pingPending && Date.now() - lastPongAt > 5000) {
      // Engine hasn't responded in 5 seconds — restart it
      dbg("⚠️ Engine unresponsive — restarting...");
      $s.textContent = "⚠️ Engine restart...";
      engine.postMessage("restart");
      pingPending = false;
      engineReady = false;
      thinking = false;
      thinkingStartedAt = 0;
      // Clear all ponder/pre-think state — engine is being restarted,
      // so any in-flight search results are invalid
      isPondering = false;
      isPreThinking = false;
      lastPreThinkFen = "";
      bestmovesToIgnore = 0;
      cachedBest = null;
      cachedPonder = null;
      cachedEvalCp = null;
      cachedWdl = null;
      ponderMove = null;
      ponderFenAfter = null;
      ponderPositionCmd = null;
      return;
    }
    engine.postMessage("ping");
    pingPending = true;
  }, 15000);  // v8.0: 15s interval (was 10s) — less overhead, still catches stuck engines

  // ═══════════════════════════════════════════════
  //  PONDERING (v7 — proper UCI ponderhit protocol)
  // ═══════════════════════════════════════════════

  /**
   * Start pondering after our move.
   * Sends: position fen X moves ourmove pondermove
   *        go ponder wtime ... btime ...
   *
   * @param {string} fen — FEN before our move
   * @param {string} ourMove — our UCI move
   * @param {string} theirExpected — expected opponent response (ponder move)
   */
  function startPondering(fen, ourMove, theirExpected) {
    if (!engine || !engineReady) return;

    isPondering = true;
    cachedBest = null;
    cachedPonder = null;
    cachedEvalCp = null;
    cachedWdl = null;
    ponderMove = theirExpected;

    // Store the position command for later ponderhit verification
    const posCmd = "position fen " + fen + " moves " + ourMove + " " + theirExpected;
    ponderPositionCmd = posCmd;

    // We'll use the FEN key we expect after their move to verify ponder hits
    // Store enough info to reconstruct
    ponderFenAfter = fen + "|" + ourMove + "|" + theirExpected;

    // Use MultiPV 1 for pondering — we always want the single best response,
    // not multiple lines. Saves resources when Drunk Magnus (MultiPV 3) is on.
    if (drunkMagnusEnabled) setMultiPV(1);

    engine.postMessage(posCmd);

    // Build ponder go command — use wtime/btime so SF manages time in ponder too
    const clocks = readClocks();
    const inc = cachedIncrement;  // use cached value
    if (clocks && clocks.my !== null) {
      const myMs  = Math.max(1, Math.round(clocks.my * 1000));
      const oppMs = clocks.opp !== null ? Math.max(1, Math.round(clocks.opp * 1000)) : myMs;
      const incMs = Math.round(inc * 1000);
      let wtime, btime, winc, binc;
      if (myColor === "w") {
        wtime = myMs; btime = oppMs; winc = incMs; binc = incMs;
      } else {
        wtime = oppMs; btime = myMs; winc = incMs; binc = incMs;
      }
      engine.postMessage("go ponder wtime " + wtime + " btime " + btime +
                         " winc " + winc + " binc " + binc);
    } else {
      engine.postMessage("go ponder infinite");
    }

    dbg("Pondering: after " + ourMove + " " + theirExpected);
  }

  /**
   * Check if we're pondering and the opponent played the expected move.
   * If so, send ponderhit. If not, send stop, wait for bestmove, re-search.
   *
   * Returns true if ponder hit (move will be played from cached result or ponderhit response).
   */
  function handlePonderOnNewPosition(currentFen) {
    if (!isPondering || !ponderMove) return false;

    // Try to determine what move the opponent actually played.
    // We check if the current board matches the position we were pondering.
    // Since we can't perfectly reconstruct FEN from the ponder chain, we use
    // a heuristic: if we have a cachedBest from the ponder search, the ponder
    // was deep enough. We verify by checking the FEN.

    // The best approach: try to detect if opponent's last move matches ponderMove
    // by checking the last highlighted squares on the board.
    const oppMove = detectLastMoveFromBoard();

    if (oppMove && oppMove === ponderMove) {
      // ── PONDER HIT! Send ponderhit, engine continues searching ──
      dbg("\u26A1 PONDERHIT! Opponent played " + oppMove);
      engine.postMessage("ponderhit");
      isPondering = false;

      // If we already have a cached bestmove from ponder, use it instantly
      if (cachedBest && cachedBest.length >= 4) {
        const m = cachedBest;
        const nextPonder = cachedPonder;
        cachedBest = null;
        cachedPonder = null;
        ponderMove = null;
        ponderFenAfter = null;
        ponderPositionCmd = null;

        // Use cached WDL/eval
        if (cachedEvalCp !== null) {
          lastEvalCp = cachedEvalCp;
          $e.textContent = (cachedEvalCp > 0 ? "+" : "") + (cachedEvalCp / 100).toFixed(1);
        }
        if (cachedWdl) {
          currentWdl = cachedWdl;
          const total = cachedWdl.w + cachedWdl.d + cachedWdl.l || 1;
          $wdl.innerHTML =
            '<span class="wdl-w">' + (cachedWdl.w / total * 100).toFixed(1) + '%W</span> ' +
            '<span class="wdl-d">' + (cachedWdl.d / total * 100).toFixed(1) + '%D</span> ' +
            '<span class="wdl-l">' + (cachedWdl.l / total * 100).toFixed(1) + '%L</span>';
        }
        cachedEvalCp = null;
        cachedWdl = null;

        $m.textContent = m.toUpperCase();
        $src.textContent = "\u26A1 Premove (ponder hit \u2014 0ms)";

        logMove(currentFen, m, lastEvalCp, "ponder-hit");
        clickMove(m);
        lastMoveAt = Date.now();
        lastSuccessfulMoveAt = Date.now();
        lastOurMove = m;
        lastOurFen = currentFen;
        lastFen = "";
        $s.textContent = "\u26A1 Instant: " + m.toUpperCase();

        // Start pondering for next move
        if (nextPonder && engineReady && running) {
          startPondering(currentFen, m, nextPonder);
        }
        return true;
      }

      // Ponderhit sent, but no cached bestmove yet — engine will continue
      // searching and send bestmove when done. We wait for it normally.
      // Set thinking = true so the normal bestmove handler picks it up.
      thinking = true;
      thinkingStartedAt = Date.now();
      lastFen = currentFen;
      ponderMove = null;
      ponderFenAfter = null;
      ponderPositionCmd = null;
      $s.textContent = "\u26A1 Ponderhit \u2014 continuing search\u2026";
      $m.textContent = "\uD83E\uDD14";
      return true;
    }

    // ── PONDER MISS — opponent played a different move ──
    dbg("Ponder miss: expected " + ponderMove + ", got " + (oppMove || "unknown"));
    engine.postMessage("stop");
    isPondering = false;
    bestmovesToIgnore++;  // discard the bestmove from the stopped ponder
    cachedBest = null;
    cachedPonder = null;
    cachedEvalCp = null;
    cachedWdl = null;
    ponderMove = null;
    ponderFenAfter = null;
    ponderPositionCmd = null;
    // Engine will send bestmove from the stopped ponder search — we ignore it
    // (handled by bestmovesToIgnore counter in bestmove handler)
    // We return false so the caller proceeds with a fresh search
    return false;
  }

  /**
   * Try to detect the last move played on the board from highlighted squares.
   * Returns UCI string like "e2e4" or null.
   */
  function detectLastMoveFromBoard() {
    const board = getBoard();
    if (!board) return null;

    // chess.com marks the last move with "highlight" class on the from/to squares
    const root = board.shadowRoot || board;
    const highlights = root.querySelectorAll(".highlight");
    if (highlights.length < 2) return null;

    const squares = [];
    for (const hl of highlights) {
      const cls = hl.className || "";
      const sqMatch = cls.match(/\bsquare-(\d)(\d)\b/);
      if (sqMatch) {
        const file = parseInt(sqMatch[1]) - 1;
        const rank = parseInt(sqMatch[2]) - 1;
        const sq = String.fromCharCode(97 + file) + (rank + 1);
        squares.push(sq);
      }
    }

    if (squares.length >= 2) {
      // The last two highlights are from/to of the last move
      // chess.com puts them in order: from first, to second (usually)
      // But we need to figure out which is which — the one with a piece on it is "to"
      const pieces = getPieces();
      const toSq = squares.find(sq => {
        const f = sq.charCodeAt(0) - 97 + 1;
        const r = parseInt(sq[1]);
        return pieces.some(p => {
          const cls = p.className || "";
          return cls.includes("square-" + f + r);
        });
      });

      if (toSq) {
        const fromSq = squares.find(s => s !== toSq);
        if (fromSq) return fromSq + toSq;
      }

      // Fallback: just return first two squares as from-to
      return squares[0] + squares[1];
    }

    return null;
  }

  /**
   * Stop pondering completely (send stop, clear state).
   */
  function stopPondering() {
    if (isPondering) {
      engine.postMessage("stop");
      isPondering = false;
      bestmovesToIgnore++;  // discard the bestmove from the stopped ponder
    }
    cachedBest = null;
    cachedPonder = null;
    cachedEvalCp = null;
    cachedWdl = null;
    ponderMove = null;
    ponderFenAfter = null;
    ponderPositionCmd = null;
  }

  // ═══════════════════════════════════════════════
  //  BOARD READING
  // ═══════════════════════════════════════════════

  function getBoard() {
    return document.querySelector("wc-chess-board") ||
           document.querySelector("chess-board") ||
           document.querySelector(".board");
  }

  function getPieces() {
    const board = getBoard();
    if (!board) return [];
    let pieces = board.querySelectorAll(".piece");
    if (pieces.length > 0) return [...pieces];
    if (board.shadowRoot) {
      pieces = board.shadowRoot.querySelectorAll(".piece");
      if (pieces.length > 0) return [...pieces];
    }
    return [];
  }

  function isFlipped() {
    const b = getBoard();
    if (!b) return false;
    if (b.classList.contains("flipped")) return true;
    if (b.getAttribute("orientation") === "black") return true;
    const coords = (b.shadowRoot || b).querySelectorAll("[class*='coordinate']");
    for (const c of coords) {
      const t = (c.textContent || "").trim();
      if (t === "1" || t === "8") {
        const br = b.getBoundingClientRect();
        const cr = c.getBoundingClientRect();
        if (t === "1" && cr.top < br.top + br.height / 2) return true;
        if (t === "8" && cr.top < br.top + br.height / 2) return false;
      }
    }
    return false;
  }

  /**
   * Detect en passant square by reading the last move from chess.com's move list.
   * If the last move was a double pawn push (e.g., e2-e4), the en passant square
   * is the square the pawn passed through (e.g., e3).
   * Returns the en passant square in algebraic notation (e.g., "e3") or "-".
   */
  function detectEnPassant() {
    try {
      // Strategy 1: Read highlighted squares on the board (last move from/to)
      const board = getBoard();
      if (!board) return "-";
      const root = board.shadowRoot || board;
      const highlights = root.querySelectorAll(".highlight");
      if (highlights.length < 2) return "-";

      const squares = [];
      for (const hl of highlights) {
        const cls = hl.className || "";
        const sqMatch = cls.match(/\bsquare-(\d)(\d)\b/);
        if (sqMatch) {
          const file = parseInt(sqMatch[1]) - 1; // 0-7
          const rank = parseInt(sqMatch[2]) - 1;  // 0-7
          squares.push({ file, rank });
        }
      }

      if (squares.length < 2) return "-";

      // Find the "from" and "to" squares — the one with a piece on it is "to"
      const pieces = getPieces();
      let fromSq = null, toSq = null;
      for (const sq of squares) {
        const f = sq.file + 1;
        const r = sq.rank + 1;
        const hasPiece = pieces.some(p => {
          const cls = p.className || "";
          return cls.includes("square-" + f + r);
        });
        if (hasPiece) toSq = sq;
        else fromSq = sq;
      }

      if (!fromSq || !toSq) return "-";

      // Check if this was a pawn double push
      const rankDiff = Math.abs(toSq.rank - fromSq.rank);
      const fileDiff = Math.abs(toSq.file - fromSq.file);

      if (fileDiff !== 0 || rankDiff !== 2) return "-";

      // Verify it's a pawn on the destination square
      const f = toSq.file + 1;
      const r = toSq.rank + 1;
      const pawnOnDest = pieces.some(p => {
        const cls = p.className || "";
        return cls.includes("square-" + f + r) && (cls.includes("wp") || cls.includes("bp"));
      });
      if (!pawnOnDest) return "-";

      // The en passant square is between from and to
      const epRank = (fromSq.rank + toSq.rank) / 2;
      const epFile = String.fromCharCode(97 + toSq.file);
      return epFile + (epRank + 1);
    } catch (_) {
      return "-";
    }
  }

  function readFen() {
    const pieces = getPieces();
    if (pieces.length === 0) return null;

    const grid = Array.from({ length: 8 }, () => Array(8).fill(null));
    let wk = null, bk = null;
    const rk = { a1: false, h1: false, a8: false, h8: false };
    let parsed = 0;

    for (const p of pieces) {
      const cls = p.className || "";
      const sqMatch = cls.match(/\bsquare-(\d)(\d)\b/);
      const pcMatch = cls.match(/\b([wb])([prnbqk])\b/);
      if (!sqMatch || !pcMatch) continue;
      const f = parseInt(sqMatch[1]) - 1;
      const r = parseInt(sqMatch[2]) - 1;
      if (f < 0 || f > 7 || r < 0 || r > 7) continue;
      const color = pcMatch[1], type = pcMatch[2];
      grid[7 - r][f] = color === "w" ? type.toUpperCase() : type;
      parsed++;
      if (type === "k") { if (color === "w") wk = { f, r }; else bk = { f, r }; }
      if (type === "r") {
        if (color === "w" && f === 0 && r === 0) rk.a1 = true;
        if (color === "w" && f === 7 && r === 0) rk.h1 = true;
        if (color === "b" && f === 0 && r === 7) rk.a8 = true;
        if (color === "b" && f === 7 && r === 7) rk.h8 = true;
      }
    }

    if (parsed < 2) return null;

    const pos = grid.map(row => {
      let s = "", e = 0;
      for (const c of row) { if (c) { if (e) s += e; e = 0; s += c; } else e++; }
      if (e) s += e;
      return s;
    }).join("/");

    let cas = "";
    if (wk && wk.f === 4 && wk.r === 0) { if (rk.h1) cas += "K"; if (rk.a1) cas += "Q"; }
    if (bk && bk.f === 4 && bk.r === 7) { if (rk.h8) cas += "k"; if (rk.a8) cas += "q"; }
    if (!cas) cas = "-";

    // KNOWN LIMITATION — En passant square is always "-".
    // We cannot detect en passant eligibility from the DOM alone because we don't
    // know whether the last move was a double pawn push. Stockfish will still
    // search the position correctly in most cases: it won't *offer* en passant as
    // a legal move (so it can't suggest it), but it will evaluate the position
    // accurately otherwise. In the rare case where en passant is the *only* good
    // move, the engine will miss it. Fixing this would require tracking the move
    // history or reading it from chess.com's move list, which is fragile.

    // KNOWN LIMITATION — Castling rights are heuristic-based.
    // We check if king is on e1/e8 and rooks are on a1/h1/a8/h8 to infer
    // castling availability. This is WRONG if:
    //   1) A rook moved away and returned to its original square — we think
    //      castling is available but it's not (rights were lost when it moved).
    //   2) The king moved off e1/e8 and back — same problem.
    // In bullet chess, incorrect castling rights can cause the engine to suggest
    // an illegal castle. clickMove() would try to execute it but fail silently,
    // wasting a turn. Using "-" always would be safer but would prevent the
    // engine from ever suggesting legal castles (much more common).
    // The current heuristic is a reasonable tradeoff: castling rights are correct
    // in the vast majority of games, and the rare false positive only costs one
    // wasted click attempt.

    const ep = detectEnPassant();
    return pos + " " + whoseTurn() + " " + cas + " " + ep + " 0 1";
  }

  // ═══════════════════════════════════════════════
  //  TURN DETECTION
  // ═══════════════════════════════════════════════

  // KNOWN LIMITATION — Turn detection relies on clock CSS classes.
  // The primary strategy checks for [class*='clock'] elements whose className
  // contains "active" or "turn". On chess.com (as of 2025), the active clock
  // has class "clock-time-monospace clock-bottom clock-running" or similar —
  // the "running" class indicates the active clock, not "active" or "turn".
  // However, chess.com has historically used various class patterns across
  // redesigns, and "clock-active" / "clock-turn" have also been observed.
  // If this primary strategy fails, we fall back to highlighted-square detection
  // (checking which color last moved) and then move-count parity.
  // If chess.com changes their clock classes, the fallbacks should still work
  // for most cases, though with slightly lower accuracy.
  function whoseTurn() {
    const clocks = document.querySelectorAll("[class*='clock']");
    for (const ck of clocks) {
      const cl = ck.className || "";
      if (!(cl.includes("active") || cl.includes("turn") || cl.includes("running"))) continue;
      const board = getBoard();
      if (!board) continue;
      const bRect = board.getBoundingClientRect();
      const cRect = ck.getBoundingClientRect();
      if (cRect.width < 5 || cRect.height < 5) continue;
      const isBottom = cRect.top > bRect.top + bRect.height * 0.4;
      if (isBottom) return isFlipped() ? "b" : "w";
      return isFlipped() ? "w" : "b";
    }

    // Fallback: check highlighted pieces
    const board = getBoard();
    if (board) {
      const hls = (board.shadowRoot || board).querySelectorAll(".highlight");
      for (let i = hls.length - 1; i >= 0; i--) {
        const sqMatch = (hls[i].className || "").match(/\bsquare-\d{2}\b/);
        if (!sqMatch) continue;
        const piece = board.querySelector(".piece." + sqMatch[0]) ||
                      (board.shadowRoot && board.shadowRoot.querySelector(".piece." + sqMatch[0]));
        if (piece) {
          const pcMatch = (piece.className || "").match(/\b([wb])[prnbqk]\b/);
          if (pcMatch) return pcMatch[1] === "w" ? "b" : "w";
        }
      }
    }

    // Fallback: move count
    const moveNodes = document.querySelectorAll("[data-ply], .main-line-ply, .move-text-component .node");
    if (moveNodes.length > 0) return moveNodes.length % 2 === 0 ? "w" : "b";

    return "w";
  }

  function isMyTurn() { return myColor && whoseTurn() === myColor; }

  // ═══════════════════════════════════════════════
  //  GAME DETECTION
  // ═══════════════════════════════════════════════

  function liveGameDetected() {
    const board = getBoard();
    if (!board) return false;
    if (getPieces().length < 4) return false;
    const clocks = document.querySelectorAll("[class*='clock']");
    let vis = 0;
    for (const c of clocks) {
      const r = c.getBoundingClientRect();
      if (r.width > 10 && r.height > 10) vis++;
    }
    if (vis >= 2) return true;
    const players = document.querySelectorAll(
      "[class*='player-component'],[class*='board-player'],[class*='user-tagline']," +
      "[class*='player-info'],[class*='player-name']"
    );
    let vp = 0;
    for (const p of players) {
      const r = p.getBoundingClientRect();
      if (r.width > 10 && r.height > 10) vp++;
    }
    if (vp >= 2) return true;
    if (document.querySelector(
      "[class*='resign'],[class*='draw-offer'],[class*='abort'],[class*='game-controls']"
    )) return true;
    return false;
  }

  /**
   * Check if both clocks have stopped (neither has active/running/turn class).
   * This is a fallback signal: if we've played at least 1 move, pieces are on
   * the board, but no clock is ticking, the game is very likely over.
   * Fast: only queries clock elements (already cached by selector engine).
   */
  function checkBothClocksStopped() {
    if (moveNumber < 1) return false; // no moves played yet — can't be over
    const clocks = document.querySelectorAll("[class*='clock']");
    if (clocks.length < 2) return false; // can't determine without 2 clocks
    let visibleClocks = 0;
    let activeClocks = 0;
    for (const ck of clocks) {
      const r = ck.getBoundingClientRect();
      if (r.width < 5 || r.height < 5) continue;
      visibleClocks++;
      const cl = ck.className || "";
      if (cl.includes("active") || cl.includes("running") || cl.includes("turn")) {
        activeClocks++;
      }
    }
    // Both clocks visible but neither is active → game ended
    return visibleClocks >= 2 && activeClocks === 0;
  }

  // ── OPTIMIZED gameIsOver() — v8.0 ──
  // Previously: 26+ separate querySelector calls per tick (every 30ms!).
  // Now: 2 compound selectors + 1 fallback. ~10x faster DOM queries.
  const _GO_SEL_EXACT =
    ".game-over-modal,.modal-game-over-component,.game-over-header-component," +
    ".game-over-header,.board-modal-container-container,.board-modal-container," +
    ".game-review-modal,[data-test='game-over']," +
    "[data-cy='game-over-modal'],[data-cy='share-modal']," +
    "[data-cy='new-game-button'],[data-cy='rematch-button']," +
    "[data-cy='game-review-button'],[data-cy='play-again-button']," +
    "[aria-label='New Game'],[aria-label='Rematch'],[aria-label='Game Review']";

  const _GO_SEL_WILD = "[class*='game-over-modal'],[class*='modal-game-over'],[class*='game-over']";

  const _GO_RESULT_RE = /\b(won|lost|win|lose|checkmate|stalemate|draw|resign|timeout|abandon|1-0|0-1|1\/2|½|game over|game drawn|new game|rematch)\b/i;

  function _isVisible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function gameIsOver() {
    // Signal 1: exact class/attribute selectors (single compound query)
    if (_isVisible(document.querySelector(_GO_SEL_EXACT))) return true;

    // Signal 2: wildcard class selectors with text verification
    const wild = document.querySelector(_GO_SEL_WILD);
    if (wild && _isVisible(wild)) {
      const txt = (wild.textContent || "").trim();
      if (txt.length > 0 && txt.length < 500 && _GO_RESULT_RE.test(txt)) return true;
      // Check for buttons inside game-over container
      const btn = wild.querySelector(
        "[data-cy='new-game-button'],[data-cy='rematch-button'],button"
      );
      if (btn) {
        const btxt = (btn.textContent || "").trim().toLowerCase();
        if (btxt === "new game" || btxt === "rematch" || btxt === "game review" ||
            btxt === "play again" || btxt.startsWith("new ")) return true;
      }
    }

    // Signal 3: both clocks stopped (catches dismissed modals)
    if (running && checkBothClocksStopped()) return true;

    return false;
  }

  function isStartingPosition() {
    const fen = readFen();
    if (!fen) return false;
    return fen.split(" ")[0] === "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";
  }

  /**
   * Check if a "New Game" / "Rematch" / "Play Again" button is visible in the DOM.
   * This is a strong signal that the current game has ended.
   */
  // Optimized: single compound selector instead of 9 separate + full button scan
  const _NEW_GAME_SEL =
    "button[class*='new-game'],button[class*='rematch'],button[class*='play-again']," +
    "[class*='game-over'] button,[data-cy='new-game'],[data-cy='rematch']," +
    "[data-cy='new-game-button'],[data-cy='rematch-button']," +
    "a[class*='new-game'],a[class*='rematch']";

  function hasNewGameButton() {
    return _isVisible(document.querySelector(_NEW_GAME_SEL));
  }

  /**
   * Detect starting position with full piece count (32 pieces) + visible clocks.
   * Stronger signal than isStartingPosition() alone.
   */
  function isNewGameReady() {
    const pieces = getPieces();
    if (pieces.length < 30) return false; // starting position has 32 pieces; allow some DOM lag
    const fen = readFen();
    if (!fen) return false;
    if (fen.split(" ")[0] !== "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR") return false;
    // Verify clocks are visible
    const clocks = document.querySelectorAll("[class*='clock']");
    let visClocks = 0;
    for (const c of clocks) {
      const r = c.getBoundingClientRect();
      if (r.width > 10 && r.height > 10) visClocks++;
    }
    return visClocks >= 2;
  }

  function urlChanged() {
    if (location.href !== lastUrl) { lastUrl = location.href; return true; }
    return false;
  }

  function boardElementChanged() {
    const current = getBoard();
    if (current && current !== lastBoardEl) { lastBoardEl = current; return true; }
    return false;
  }

  // ═══════════════════════════════════════════════
  //  THINK — v7 move priority chain
  //  1. Ponder hit → instant (0ms)
  //  2. GM Opening Book → instant (0ms)
  //  3. Learned book (IndexedDB) → instant (0ms)
  //  4. Engine search with go wtime/btime → dynamic
  // ═══════════════════════════════════════════════

  function think() {
    if (!running || !engineReady) return;
    if (moveInFlight) return; // a move is queued in setTimeout — don't re-enter

    // ── WATCHDOG: if thinking has been true for >4 seconds, engine is stuck ──
    if (thinking && thinkingStartedAt > 0 && Date.now() - thinkingStartedAt > cfg("watchdogMs")) {
      dbg("⚠️ Watchdog: thinking stuck for " + (cfg("watchdogMs")/1000) + "s — force reset");
      thinking = false;
      thinkingStartedAt = 0;
      bestmovesToIgnore = 0;
      engine.postMessage("stop");
      lastFen = "";
      // Fall through to re-search
    }
    if (thinking) return;
    // Debounce think() itself — prevent observer + poll loop from double-firing
    const now_think = Date.now();
    const _debounceMs = isBulletMode() ? 2 : 10;  // near-zero debounce in bullet
    if (now_think - lastThinkAt < _debounceMs) return;
    lastThinkAt = now_think;
    if (now_think - lastMoveAt < cfg("cooldown")) return;
    // Grace period: ignore gameIsOver() for 2s after run() to avoid false positives
    // from stale game-over DOM elements left over from the previous game.
    const inGracePeriod = (Date.now() - runStartedAt) < 2000;

    // v9.0: skip heavy game-over/stale checks when in time trouble
    // Threshold is profile-aware: bullet kicks in at 8-15s, others at 3s
    const _quickClock = readMyClock();
    const _ultraFastThreshold = cfg("ultraFastThreshold");
    const _ultraFast = _quickClock !== null && _quickClock < _ultraFastThreshold;

    if (!_ultraFast && !gameOverHandled && !inGracePeriod && gameIsOver()) { handleGameOver(); return; }

    // ── SECONDARY GAME-OVER DETECTION (skip in time trouble) ──
    if (!_ultraFast && !gameOverHandled && !inGracePeriod && hasNewGameButton()) {
      dbg("Secondary game-over: New Game/Rematch button detected");
      handleGameOver();
      return;
    }

    // ── STALE GAME DETECTION (skip in time trouble) ──
    if (!_ultraFast && !inGracePeriod) {
      const now = Date.now();
      const runningFor = now - runStartedAt;
      const sinceMoveOrStart = now - Math.max(lastSuccessfulMoveAt, runStartedAt);
      if (runningFor > 5000 && sinceMoveOrStart > 15000) {
        const fen = readFen();
        if (!fen) {
          dbg("Stale game: no valid FEN for 15s+ — treating as game over");
          handleGameOver();
          return;
        }
      }
    }

    if (!isMyTurn()) {
      if (!_ultraFast) {
        $s.textContent = "Waiting for opponent\u2026";
        // Update clock display even when waiting
        updateClockUI(readClocks());
      }

      // ── PRE-THINK during opponent's turn (if not already pondering) ──
      // Read the current position and start an infinite search so the engine
      // builds its hash table. When it becomes our turn, the real search
      // will benefit from the cached transpositions.
      if (!isPondering && !thinking && engine && engineReady) {
        const preFen = readFen();
        if (preFen && preFen !== lastPreThinkFen) {
          lastPreThinkFen = preFen;
          // If already pre-thinking on a different FEN, the "stop" below will
          // produce a bestmove from the old search. We must discard it so the
          // bestmove handler doesn't consume isPreThinking for the wrong search.
          if (isPreThinking || isPondering) {
            bestmovesToIgnore++;
            engine.postMessage("stop");
          }
          // Use MultiPV 1 for pre-thinking — it's only for hash warming,
          // so multiple PVs waste resources
          if (drunkMagnusEnabled) setMultiPV(1);
          engine.postMessage("position fen " + preFen);
          engine.postMessage("go infinite");
          isPreThinking = true;
          $brain.textContent = "\uD83E\uDDE0 Pre-thinking\u2026";
        }
      }
      return;
    }

    // ── Stop pre-think if it was running (it's now our turn) ──
    if (isPreThinking) {
      engine.postMessage("stop");
      isPreThinking = false;
      bestmovesToIgnore++;  // discard the bestmove from the stopped pre-think
      lastPreThinkFen = "";
    }

    const fen = readFen();
    if (!fen) { dbg("readFen returned null"); return; }
    if (fen === lastFen) return;

    lastFen = fen;
    // moveNumber is incremented in logMove() — do NOT increment here too
    // (was causing double-increment, breaking SF18 time management formula)

    // ── Update phase display (v7) ──
    const fenKey = boardKey(fen);
    updatePhaseUI(fenKey);

    // ── PRIORITY 1: CHECK PONDER HIT (v7 — proper ponderhit protocol) ──
    if (isPondering && ponderMove) {
      const hit = handlePonderOnNewPosition(fen);
      if (hit) return; // either instant play or ponderhit+waiting
      // If ponder miss, engine was stopped; fall through to fresh search
      // (the stopped ponder's bestmove will be ignored in onmessage handler
      //  because isPondering was set to false before bestmove arrives)
    } else if (isPondering) {
      // Pondering but no ponderMove somehow — stop it
      stopPondering();
    }

    // ── PRIORITY 2: GM OPENING BOOK (instant in bullet, humanized otherwise) ──
    if (window.__magnusBook) {
      const bookKey = boardKey(fen);
      const bookMove = window.__magnusBook.get(bookKey);
      if (bookMove) {
        moveInFlight = true;
        logMove(fen, bookMove, 0, "gm-book");
        lastMoveWasBook = true;

        // In bullet/speed modes: ZERO delay, execute immediately
        const _bulletSpeed = isBulletMode() || !humanizerEnabled;
        if (_bulletSpeed) {
          clickMove(bookMove);
          lastMoveAt = Date.now();
          lastOurMove = bookMove;
          lastOurFen = fen;
          lastSuccessfulMoveAt = Date.now();
          // Skip UI updates in bullet for speed
          if (!_bulletSpeed) {
            $m.textContent = bookMove.toUpperCase();
            $src.textContent = "\uD83D\uDCD5 GM Book";
            $s.textContent = "\u26A1 " + bookMove.toUpperCase() + " (book)";
          }
          setTimeout(() => { lastFen = ""; moveInFlight = false; }, cfg("clickGap") + 5);
          return;
        }

        // Non-bullet: show UI + optional humanized delay
        $m.textContent = bookMove.toUpperCase();
        $src.textContent = "\uD83D\uDCD5 GM Book (" + window.__magnusBook.size() + " positions)";
        $brain.textContent = "";
        $e.textContent = "";
        $wdl.textContent = "";

        const _bookDelay = humanizedDelay(150, fen, false, true);
        const _execBook = () => {
          clickMove(bookMove);
          lastMoveAt = Date.now();
          lastOurMove = bookMove;
          lastOurFen = fen;
          lastSuccessfulMoveAt = Date.now();
          $s.textContent = "\u26A1 " + bookMove.toUpperCase() + " (GM book)";
          setTimeout(() => { lastFen = ""; moveInFlight = false; }, cfg("clickGap") + 15);
        };
        if (_bookDelay > 30 && humanizerEnabled) {
          setTimeout(_execBook, _bookDelay);
        } else {
          _execBook();
        }
        return;
      }
    }

    // ── PRIORITY 2.5: SYZYGY TABLEBASE (≤7 pieces — perfect play) ──
    if (window.__magnusTablebase && window.__magnusTablebase.shouldProbe(fen)) {
      // Async probe — but don't block. Fire and handle result.
      const tbFen = fen;
      window.__magnusTablebase.probe(tbFen).then(tb => {
        if (!tb || !tb.bestMove || !running || lastFen !== "" ) return;  // stale or failed

        $m.textContent = tb.bestMove.toUpperCase();
        $src.textContent = "\uD83C\uDFAF Tablebase (" + tb.category +
          (tb.dtm ? " DTM=" + tb.dtm : "") + ")";
        $brain.textContent = "";

        dbg("\uD83C\uDFAF Tablebase: " + tb.bestMove + " (" + tb.category + ")");

        moveInFlight = true;
        logMove(tbFen, tb.bestMove, tb.category === "win" ? 9999 : 0, "tablebase");
        clickMove(tb.bestMove);
        lastMoveAt = Date.now();
        lastOurMove = tb.bestMove;
        lastOurFen = tbFen;
        lastSuccessfulMoveAt = Date.now();
        $s.textContent = "\uD83C\uDFAF " + tb.bestMove.toUpperCase() + " (tablebase " + tb.category + ")";
        setTimeout(() => { lastFen = ""; moveInFlight = false; }, cfg("clickGap") + 15);
      }).catch(() => {});

      // Don't return here — continue to engine search as fallback
      // The tablebase probe is async and may timeout. If it succeeds,
      // the .then() handler above will execute the move. If the engine
      // search finishes first (via PRIORITY 4 below), it plays normally.
      // The `lastFen !== ""` check in the .then() prevents double-play.
    }

    // ── PRIORITY 3: LEARNED BOOK (instant — 0ms) ──
    const learned = getLearnedMove(fen);
    if (learned) {
      const { move, data, score } = learned;
      moveInFlight = true;
      logMove(fen, move, lastEvalCp, "book");
      clickMove(move);
      lastMoveAt = Date.now();
      lastOurMove = move;
      lastOurFen = fen;
      lastSuccessfulMoveAt = Date.now();

      // UI updates only if not in bullet speed mode
      if (!isBulletMode()) {
        const wr = Math.round(data.wins / data.played * 100);
        $m.textContent = move.toUpperCase();
        $src.textContent = "\uD83D\uDCD6 Book (" + data.wins + "W/" + data.losses + "L, " +
                           wr + "% win, " + data.played + " games)";
        $brain.textContent = "\uD83E\uDDE0 Using learned line \u2014 score " + score.toFixed(1);
        $s.textContent = "Played " + move.toUpperCase() + " (book)";
      }
      setTimeout(() => { lastFen = ""; moveInFlight = false; }, isBulletMode() ? cfg("clickGap") + 3 : cfg("clickGap") + 15);

      return;
    }

    // ── PRIORITY 4: ENGINE SEARCH with go wtime/btime (v7) ──
    thinking = true;
    thinkingStartedAt = Date.now();
    lastStableBest = null;
    stabilityCount = 0;
    currentWdl = null;

    const goCmd = buildGoCommand(fen);

    // v9.0: skip non-essential UI updates in time trouble to save DOM overhead
    // Bullet: always skip UI during search (every ms counts), others: < 5s
    const _clockForUI = readMyClock();
    const _timeCritical = isBulletMode() || (_clockForUI !== null && _clockForUI < 5);
    if (!_timeCritical) {
      $s.textContent = "Thinking\u2026 (~" + currentMoveTime + "ms)";
      $m.textContent = "\uD83E\uDD14";
      $e.textContent = "";
      $wdl.textContent = "";
      $src.textContent = "";
      $brain.textContent = "";

      // Endgame info display
      if (window.__magnusEndgame) {
        try {
          const eg = window.__magnusEndgame.classify(fen);
          if (eg.phase !== "opening" && eg.phase !== "middlegame") {
            $brain.textContent = "\uD83C\uDFAF " + eg.phase.replace(/_/g, " ") +
              " (x" + eg.timeMultiplier.toFixed(1) + ")" +
              (eg.isDrawnByMaterial ? " \u2014 drawn material" : "") +
              (eg.searchHint ? " [" + eg.searchHint + "]" : "");
          }
        } catch (_) {}
      }
    }

    // Only send "stop" if a pre-think or ponder is actually running.
    // Do NOT send stop just because thinking=true — we JUST set that flag
    // ourselves, and there's no actual search to stop. A spurious stop
    // would cause a "bestmove (none)" response that confuses the ignore counter.
    if (isPreThinking || isPondering) {
      bestmovesToIgnore++;
      engine.postMessage("stop");
    }
    // Restore MultiPV for real search — pondering/pre-thinking may have set it to 1
    if (drunkMagnusEnabled) setMultiPV(3);
    engine.postMessage("position fen " + fen);
    engine.postMessage(goCmd);

    dbg("Search: " + goCmd);
  }

  // ═══════════════════════════════════════════════
  //  RUN / STOP / GAME OVER
  // ═══════════════════════════════════════════════

  function run() {
    // ── BUG FIX: guard against stale game-over DOM elements ──
    // On chess.com, after a game ends and the user dismisses the modal,
    // some game-over elements can linger in the DOM (e.g. .game-result, elements
    // matching [class*='game-over']). If the user clicks RUN for a new game while
    // these are still present, run() resets gameOverHandled=false, then think()
    // or the master loop immediately sees gameIsOver()=true and fires
    // handleGameOver() before the user can play.
    //
    // Fix: record runStartedAt and enforce a 2-second grace period during which
    // gameIsOver() results are ignored. This gives chess.com time to clean up
    // old elements and the new game to start.
    if (gameIsOver()) {
      dbg("⚠️ Game-over elements detected at RUN — starting with grace period");
    }

    // ── Switch to active game view ──
    showActiveGame();

    // ── Auto-detect mode if no profile selected ──
    if (!activeProfile) {
      const detectedId = autoDetectMode();
      const mp = window.__magnusModeProfiles;
      if (mp && detectedId) {
        const p = mp.get(detectedId);
        if (p) {
          applyProfile(p);
          dbg("Auto-detected mode: " + p.name);
        }
      }
      if (!activeProfile && mp) {
        applyProfile(mp.getDefault());
      }
    }

    // ── Apply engine settings from active profile ──
    if (activeProfile && engine && engineReady) {
      engine.postMessage("setoption name Hash value " + activeProfile.engine.hash);
      engine.postMessage("setoption name Threads value " + activeProfile.engine.threads);
      engine.postMessage("setoption name Move Overhead value " + activeProfile.engine.moveOverhead);
      if (activeProfile.engine.multiPV > 1 || drunkMagnusEnabled) {
        setMultiPV(drunkMagnusEnabled ? 3 : activeProfile.engine.multiPV);
      }
    }

    // ── v9.1 FIX: FULL ENGINE RESET between games ──
    // Send ucinewgame to clear hash tables from previous game.
    // This ensures the engine starts fresh and doesn't use stale transpositions.
    // Also reset all in-flight state that could be left over from the previous game.
    if (engine && engineReady) {
      engine.postMessage("stop");        // cancel any lingering search
      engine.postMessage("ucinewgame");  // clear hash tables
      engine.postMessage("isready");     // wait for engine to be ready
    }
    // Force-clear ALL in-flight state from previous game
    bestmovesToIgnore = 0;
    isPondering = false;
    isPreThinking = false;
    cachedBest = null;
    cachedPonder = null;
    cachedEvalCp = null;
    cachedWdl = null;
    ponderMove = null;
    ponderFenAfter = null;
    ponderPositionCmd = null;

    myColor = isFlipped() ? "b" : "w";
    running = true;
    thinking = false;
    thinkingStartedAt = 0;
    moveInFlight = false;
    gameOverHandled = false;
    runStartedAt = Date.now();
    lastFen = "";
    lastMoveAt = 0;
    lastSuccessfulMoveAt = 0;
    newGameDetectedAt = 0;
    lastBoardEl = getBoard();
    currentGameLog = [];
    currentGameStart = Date.now();
    lastEvalCp = 0;
    moveNumber = 0;
    cachedIncrement = detectIncrement();  // cache once per game — was querying DOM every search!
    initGameHumanization();

    // ── OPPONENT RATING DETECTION ──
    detectedOpponentRating = detectOpponentRating();
    if (detectedOpponentRating) {
      // Adapt humanizer to opponent's level
      if (detectedOpponentRating < 1200) {
        simulatedRating = 2000;
      } else if (detectedOpponentRating < 1600) {
        simulatedRating = 2200;
      } else if (detectedOpponentRating < 2000) {
        simulatedRating = 2400;
      } else if (detectedOpponentRating < 2400) {
        simulatedRating = 2600;
      } else {
        simulatedRating = 2800;
      }
      initGameHumanization(); // re-init with adapted rating
      const humStatus = panel.querySelector("#mb-humanizer-status");
      if (humStatus) {
        humStatus.textContent = "vs ~" + detectedOpponentRating + " → Simulating ~" + simulatedRating;
      }
      dbg("👤 Opponent rated ~" + detectedOpponentRating + " → humanizer set to ~" + simulatedRating);
    }

    // Reset ponder + stability + pre-think state
    stopPondering();
    bestmovesToIgnore = 0;  // clear any stale ignore counter from previous game
    isPreThinking = false;
    lastPreThinkFen = "";
    lastOurMove = null;
    lastOurFen = null;
    lastStableBest = null;
    stabilityCount = 0;
    currentWdl = null;
    blunderResearchMove = null;

    $b.textContent = "\u25A0 STOP";
    $b.className = "running";
    $s.textContent = "Playing as " + (myColor === "w" ? "White \u2654" : "Black \u265A");
    $m.textContent = "\u2014";
    $e.textContent = "";
    $wdl.textContent = "";
    $src.textContent = "";
    $clockVal.textContent = "\u2014";
    $oppClock.textContent = "\u2014";
    $mtVal.textContent = "";
    $brain.textContent = gameCount > 0
      ? "\uD83E\uDDE0 " + Object.keys(learnedBook).length + " positions learned"
      : "";

    // Lock drunk magnus during match
    panel.querySelector("#mb-drunk-section").classList.add("locked");

    dbg("RUN as " + myColor + " (v9.1 Titan IV — game chain ready)");
    ensureBoardObserver();
    think();
  }

  function stop(reason) {
    running = false;
    thinking = false;
    thinkingStartedAt = 0;
    moveInFlight = false;
    isPreThinking = false;
    lastPreThinkFen = "";
    blunderResearchMove = null;
    stopPondering();
    engine.postMessage("stop");
    lastFen = "";
    $s.textContent = reason || "Stopped";
    $wdl.textContent = "";
    // v8.0: arrow cleanup removed (arrows are no-op now)
    $b.textContent = "\u25B6 RUN";
    $b.className = "ready";

    // Unlock controls
    panel.querySelector("#mb-drunk-section").classList.remove("locked");
  }

  function handleGameOver() {
    gameOverHandled = true;
    running = false;
    thinking = false;
    thinkingStartedAt = 0;
    moveInFlight = false;
    isPreThinking = false;
    lastPreThinkFen = "";
    blunderResearchMove = null;
    stopPondering();
    engine.postMessage("stop");
    lastFen = "";
    // v8.0: arrow cleanup removed (arrows are no-op now)

    // ── LEARN FROM THIS GAME ──
    const result = detectGameResult();
    if (result !== "unknown" && currentGameLog.length > 0) {
      learnFromGame(result);
      const emoji = result === "win" ? "\uD83C\uDFC6" : result === "loss" ? "\uD83D\uDE24" : "\uD83E\uDD1D";
      $s.textContent = emoji + " Game over \u2014 " + result.toUpperCase() + "! Learned.";
    } else {
      $s.textContent = "\uD83C\uDFC6 Game over!";
      if (currentGameLog.length > 0) {
        learnFromGame("draw");
      }
    }

    $wdl.textContent = "";
    $b.textContent = "\u25B6 RUN";
    $b.className = "ready";

    // Unlock controls
    panel.querySelector("#mb-drunk-section").classList.remove("locked");

    // ── AUTO-REMATCH (click new game/rematch with retry loop) ──
    // v9.1: Uses a retry loop instead of a single attempt.
    // Chess.com modals can take variable time to appear after game end.
    if (autoRunEnabled) {
      if (autoRematchTimer) clearTimeout(autoRematchTimer);
      let rematchAttempts = 0;
      const tryAutoRematch = () => {
        rematchAttempts++;
        if (rematchAttempts > 8) {
          dbg("🔄 Auto-rematch: gave up after 8 attempts");
          return;
        }
        const rematchBtns = document.querySelectorAll(
          "[data-cy='rematch-button'],[data-cy='new-game-button']," +
          "[data-cy='play-again-button']," +
          "button[class*='rematch'],button[class*='new-game'],button[class*='play-again']," +
          "[class*='game-over'] button"
        );
        for (const btn of rematchBtns) {
          const r = btn.getBoundingClientRect();
          if (r.width < 10 || r.height < 10) continue;
          const txt = (btn.textContent || "").trim().toLowerCase();
          // Only click actual game-continuation buttons, not "Game Review" etc.
          if (txt.includes("rematch") || txt.includes("new game") ||
              txt.includes("play again") || txt.includes("new ")) {
            dbg("🔄 Auto-rematch: clicking '" + txt + "' (attempt " + rematchAttempts + ")");
            btn.click();
            return;
          }
        }
        // Button not found yet — retry in 1s
        dbg("🔄 Auto-rematch: no button found, retrying... (attempt " + rematchAttempts + ")");
        autoRematchTimer = setTimeout(tryAutoRematch, 1000);
      };
      // Start first attempt after 2s delay to let user see result
      autoRematchTimer = setTimeout(tryAutoRematch, 2000);
    }
  }

  $b.addEventListener("click", () => {
    // v9.1 FIX: NEVER lock out the RUN button. Even in "waiting" state,
    // the user should be able to force-start. The old code blocked clicks
    // when className === "waiting", trapping users between games.
    if (running) {
      stop("Stopped");
    } else {
      // Force the button to "ready" state and run regardless
      $b.className = "ready";
      run();
    }
  });

  // ═══════════════════════════════════════════════
  //  CLICK / TAP / ARROW / PROMOTION
  // ═══════════════════════════════════════════════

  /**
   * Execute a move by clicking on the board.
   * Handles promotion: if UCI move is 5 chars (e.g. e7e8q), clicks promotion piece.
   *
   * @param {string} uci — UCI move like "e2e4", "e7e8q", "e7e8n" (under-promotion)
   */
  function clickMove(uci) {
    const b = getBoard();
    if (!b) return;
    const rect = b.getBoundingClientRect();
    const sq = rect.width / 8;
    const fl = isFlipped();

    function px(file, rank) {
      const fx = fl ? 7 - file : file;
      const fy = fl ? rank : 7 - rank;
      return { x: rect.left + fx * sq + sq / 2, y: rect.top + fy * sq + sq / 2 };
    }

    const f1 = uci.charCodeAt(0) - 97, r1 = +uci[1] - 1;
    const f2 = uci.charCodeAt(2) - 97, r2 = +uci[3] - 1;
    const from = px(f1, r1), to = px(f2, r2);

    // Is this a promotion?
    const promoChar = uci.length > 4 ? uci[4].toLowerCase() : null;

    tap(from.x, from.y);
    setTimeout(() => {
      tap(to.x, to.y);

      // ── PROMOTION HANDLING (v7 — improved with under-promotion support) ──
      if (promoChar) {
        handlePromotion(promoChar, f2, r2);
      }
    }, cfg("clickGap"));
  }

  /**
   * Handle pawn promotion dialog.
   * Waits for the promotion dialog to appear, then clicks the correct piece.
   *
   * @param {string} piece — promotion piece: 'q', 'r', 'b', 'n'
   * @param {number} file — destination file (0-7)
   * @param {number} rank — destination rank (0-7)
   */
  function handlePromotion(piece, file, rank) {
    const pieceMap = { q: "queen", r: "rook", b: "bishop", n: "knight" };
    const pieceName = pieceMap[piece] || "queen";

    let attempts = 0;
    const maxAttempts = 20;  // try for up to ~1 second

    function tryClickPromo() {
      attempts++;

      // Strategy 1: Look for promotion piece by class name
      const selectors = [
        // chess.com promotion dialog selectors
        "[class*='promotion-piece'][class*='" + pieceName + "']",
        "[class*='promotion'] [class*='" + pieceName + "']",
        "[class*='promotion'] [class*='" + piece + "']",
        ".promotion-piece." + (myColor === "w" ? "w" : "b") + piece,
        "[class*='promotion'] ." + (myColor === "w" ? "w" : "b") + piece,
      ];

      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el) {
          el.click();
          dbg("Promoted to " + pieceName + " \u2713");
          return;
        }
      }

      // Strategy 2: Look in shadow root
      const board = getBoard();
      if (board && board.shadowRoot) {
        for (const sel of selectors) {
          try {
            const el = board.shadowRoot.querySelector(sel);
            if (el) {
              el.click();
              dbg("Promoted to " + pieceName + " (shadow) \u2713");
              return;
            }
          } catch (_) {}
        }
      }

      // Strategy 3: Look for any promotion dialog piece and pick by position
      const promoDialog = document.querySelector("[class*='promotion']") ||
                          (board && board.shadowRoot && board.shadowRoot.querySelector("[class*='promotion']"));
      if (promoDialog) {
        const promoPieces = promoDialog.querySelectorAll("[class*='piece'],.piece");
        if (promoPieces.length > 0) {
          // Promotion pieces are usually in order: Q, R, B, N (or reversed)
          const orderMap = { q: 0, r: 1, b: 2, n: 3 };
          const idx = orderMap[piece] || 0;
          if (idx < promoPieces.length) {
            promoPieces[idx].click();
            dbg("Promoted to " + pieceName + " (by index) \u2713");
            return;
          }
          // Last resort: click first (queen) — better than hanging
          promoPieces[0].click();
          dbg("Promoted to queen (fallback) \u2713");
          return;
        }
      }

      // Retry if dialog hasn't appeared yet
      if (attempts < maxAttempts) {
        setTimeout(tryClickPromo, 30);
      } else {
        dbg("Promotion dialog not found after " + maxAttempts + " attempts");
      }
    }

    // Start trying after a short delay for the dialog to appear
    setTimeout(tryClickPromo, 40);
  }

  function tap(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return;
    const o = {
      bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0,
      pointerId: 1, pointerType: "mouse", isPrimary: true, view: window
    };
    el.dispatchEvent(new PointerEvent("pointerdown", { ...o, buttons: 1 }));
    el.dispatchEvent(new MouseEvent("mousedown", { ...o, buttons: 1 }));
    el.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0 }));
    el.dispatchEvent(new MouseEvent("mouseup", { ...o, buttons: 0 }));
    el.dispatchEvent(new MouseEvent("click", { ...o, buttons: 0 }));
  }

  // v8.0: Arrow drawing removed for bullet performance.
  // Creating/removing SVG DOM elements on every move wastes precious ms.
  // The bestmove is already displayed in the panel text.
  function drawArrow(_uci) { /* no-op for max speed */ }

  // ═══════════════════════════════════════════════
  //  MASTER LOOP (v8.0 — 30ms poll, ponder-aware, lean DOM)
  // ═══════════════════════════════════════════════

  setInterval(() => {
    const live = liveGameDetected();
    const over = gameIsOver();
    const boardChanged = boardElementChanged();
    const urlMoved = urlChanged();

    // NOT RUNNING
    if (!running) {
      // ── v9.1 FIX: REACT TO URL/BOARD CHANGES EVEN WHEN NOT RUNNING ──
      // Previously these were only handled in the RUNNING branch.
      // When chess.com SPA-navigates to a new game, the URL and board element
      // change while we're in the NOT RUNNING state. We must detect this to
      // reconnect our MutationObserver and clear stale state.
      if (urlMoved || boardChanged) {
        dbg("🔄 Page changed while idle (url=" + urlMoved + " board=" + boardChanged + ")");
        gameOverHandled = false;
        newGameDetectedAt = 0;
        lastFen = "";
        ensureBoardObserver();
      }

      const startingPos = isNewGameReady();

      // ── v9.1 FIX: BROADER GAME DETECTION ──
      // isNewGameReady() is strict (30 pieces + starting FEN + 2 clocks).
      // Also detect games already in progress (user clicked New Game and
      // some moves already happened before they clicked RUN).
      const board = getBoard();
      const pieceCount = board ? getPieces().length : 0;
      const gameInProgress = !startingPos && pieceCount >= 4 && live && !over;

      // ── NEW GAME DETECTION ──
      if (startingPos) {
        if (!over) {
          // Starting position + no game-over elements → definitely a new game
          gameOverHandled = false;
          newGameDetectedAt = 0;
          $b.textContent = "▶ RUN"; $b.className = "ready";
          $s.textContent = "✨ New game detected — hit RUN!";
          dbg("New game detected (starting position, no game-over)");
          // Auto-run if enabled
          if (autoRunEnabled) {
            dbg("🔄 Auto-play: starting new game automatically");
            run();
          }
          return;
        } else {
          // Starting position BUT game-over elements still linger.
          // v9.1: reduced from 3s → 1.5s for faster game chaining.
          if (newGameDetectedAt === 0) {
            newGameDetectedAt = Date.now();
            dbg("Starting position seen but game-over elements linger — waiting...");
          } else if (Date.now() - newGameDetectedAt > 1500) {
            // 1.5 seconds elapsed with starting position visible — force new game
            gameOverHandled = false;
            newGameDetectedAt = 0;
            $b.textContent = "▶ RUN"; $b.className = "ready";
            $s.textContent = "✨ New game detected — hit RUN!";
            dbg("Forced new game detection after 1.5s (stale game-over elements)");
            // Auto-run if enabled
            if (autoRunEnabled) {
              dbg("🔄 Auto-play: starting new game automatically (forced)");
              run();
            }
          }
          return;
        }
      } else {
        // Not starting position — reset the timer
        newGameDetectedAt = 0;
      }

      // ── v9.1 FIX: DETECT GAME IN PROGRESS ──
      // Catches games where the user clicked "New Game", some moves happened,
      // and THEN they want to activate the bot. Also catches reconnections.
      if (gameInProgress) {
        gameOverHandled = false;
        $b.textContent = "▶ RUN"; $b.className = "ready";
        $s.textContent = "⚡ Game in progress — hit RUN!";
        // Auto-run if enabled
        if (autoRunEnabled) {
          dbg("🔄 Auto-play: joining game in progress");
          run();
        }
        return;
      }

      // If game-over was handled but modal is now gone, clear the flag
      if (gameOverHandled && !over) {
        gameOverHandled = false;
      }

      if (live && !over) {
        $b.textContent = "▶ RUN"; $b.className = "ready";
        $s.textContent = "Game detected — hit RUN!";
        // Auto-run if enabled
        if (autoRunEnabled) {
          dbg("🔄 Auto-play: live game detected, starting");
          run();
        }
      } else {
        // v9.1 FIX: NEVER set button to "waiting" class.
        // Always keep it as "ready" so the user can click RUN at any time.
        // The old "waiting" class BLOCKED the click handler, trapping users.
        $b.textContent = "▶ RUN"; $b.className = "ready";
        if (!gameOverHandled) {
          $s.textContent = "Scanning for game…";
        }
        // If gameOverHandled is true and over is true, keep showing
        // the game result + "▶ RUN" button — don't overwrite status
      }
      return;
    }

    // RUNNING
    // Grace period: ignore gameIsOver() for 2s after run() to avoid false positives
    // from stale game-over DOM elements lingering from the previous game.
    const runGrace = (Date.now() - runStartedAt) < 2000;
    if (!gameOverHandled && !runGrace && over) { handleGameOver(); return; }
    if (urlMoved) { gameOverHandled = false; lastFen = ""; ensureBoardObserver(); }
    else if (boardChanged) {
      // Board DOM element was replaced — likely a new game via SPA navigation.
      // Reset gameOverHandled so stale game-over state from the old game
      // doesn't prevent detection of the new game's end.
      gameOverHandled = false;
      lastFen = "";
      ensureBoardObserver();
    }
    // KNOWN LIMITATION — Color detection assumes board orientation = player color.
    // isFlipped() checks whether the board is displayed with black at bottom.
    // On chess.com in live games, the board auto-flips to show the player's color
    // at bottom, so this heuristic is correct. However, in analysis mode or game
    // review, the user can manually flip the board, which would make us think
    // we switched colors. This is mitigated by liveGameDetected() — the bot
    // should only be running during live games where auto-flip is reliable.
    // If the user somehow runs the bot in analysis mode and flips the board,
    // myColor will be wrong and the bot will try to move on the opponent's turn.
    const c = isFlipped() ? "b" : "w";
    if (c !== myColor) { myColor = c; lastFen = ""; }
    think();
  }, POLL_MS);

  // ═══════════════════════════════════════════════
  //  MUTATION OBSERVER (v8.0 — 5ms debounce)
  // ═══════════════════════════════════════════════

  function ensureBoardObserver() {
    const b = getBoard();
    if (!b) { setTimeout(ensureBoardObserver, 400); return; }
    if (currentObserver && currentObserver._board === b) return;
    if (currentObserver) { currentObserver.disconnect(); currentObserver = null; }

    let timer = null;
    const obs = new MutationObserver(() => {
      if (!running) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (running && !thinking && !moveInFlight) think();
      }, OBS_DEBOUNCE);
    });
    obs.observe(b, {
      childList: true, subtree: true,
      attributes: true, attributeFilter: ["class", "style"]
    });
    if (b.shadowRoot) {
      try {
        obs.observe(b.shadowRoot, {
          childList: true, subtree: true,
          attributes: true, attributeFilter: ["class", "style"]
        });
      } catch (_) {}
    }
    obs._board = b;
    currentObserver = obs;
    // ── SPA board-replacement watcher ──
    // When chess.com starts a "New Game" via SPA navigation (no URL change),
    // the <wc-chess-board> element may be destroyed and recreated. This observer
    // watches the board's parent for childList changes and resets game state
    // so the bot doesn't keep using the stale observer / FEN from the old board.
    if (b.parentElement) {
      new MutationObserver(() => {
        const nb = getBoard();
        if (nb && nb !== b) {
          lastFen = "";         // force re-read on the new board
          lastBoardEl = nb;     // update tracked board element
          ensureBoardObserver();
        }
      }).observe(b.parentElement, { childList: true });
    }
  }
  ensureBoardObserver();

  // v8.0: Removed newGameObserver (was watching document.body subtree — fired on
  // EVERY DOM mutation on chess.com, causing massive callback overhead).
  // The master loop already handles new game detection via isNewGameReady(),
  // boardElementChanged(), and urlChanged(). This is sufficient and much lighter.

  // v8.0: Removed separate SPA nav setInterval (was 350ms).
  // Already handled by urlChanged() in the master loop every 30ms.

  // ── v9.1 FIX: GLOBAL SPA NAVIGATION WATCHER ──
  // Chess.com uses History API for SPA navigation. When the user clicks
  // "New Game" or "Rematch", the URL changes via pushState/replaceState.
  // We intercept these to immediately prepare for the new game.
  // This is lightweight: only fires on actual navigation, not on every DOM change.
  {
    const _origPushState = history.pushState;
    const _origReplaceState = history.replaceState;
    function _onNavigation() {
      // Small delay to let chess.com finish its rendering
      setTimeout(() => {
        dbg("🔄 SPA navigation detected → resetting for new game");
        gameOverHandled = false;
        newGameDetectedAt = 0;
        lastFen = "";
        // Reconnect board observer for the new board element
        ensureBoardObserver();
      }, 300);
    }
    history.pushState = function() {
      _origPushState.apply(this, arguments);
      _onNavigation();
    };
    history.replaceState = function() {
      _origReplaceState.apply(this, arguments);
      _onNavigation();
    };
    window.addEventListener("popstate", _onNavigation);
  }

  // ── v9.1 FIX: PERIODIC BOARD OBSERVER HEALTH CHECK ──
  // If the board element was destroyed and recreated (SPA navigation),
  // our MutationObserver is dead. Check every 2s and reconnect if needed.
  // This is the safety net — the SPA navigation watcher above handles the
  // common case, but this catches edge cases where pushState isn't used.
  setInterval(() => {
    const currentBoard = getBoard();
    if (currentBoard && currentObserver && currentObserver._board !== currentBoard) {
      dbg("🔄 Board element changed — reconnecting observer");
      lastFen = "";
      lastBoardEl = currentBoard;
      ensureBoardObserver();
    }
  }, 2000);

  // ─── KEYBOARD SHORTCUT (Ctrl+Shift+R → toggle Run/Stop) ───
  document.addEventListener("keydown", e => {
    if (e.ctrlKey && e.shiftKey && e.key === "R") {
      e.preventDefault();
      // v9.1: removed "waiting" lockout — always allow hotkey
      if (running) stop("Stopped (hotkey)"); else run();
    }
  });

  console.log("[MagnusBot] v9.1 Titan IV loaded \u2713 \u2014 SF18 NNUE \u2022 game chaining fixed \u2022 lean DOM");
})();
