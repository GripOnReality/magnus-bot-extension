/**
 * stockfish-wrapper.js — Web Worker wrapper for Stockfish 18
 *
 * Loads SF18 WASM (stockfish-18-lite-single.js + .wasm) first.
 * Falls back to SF18 asm.js (stockfish-18-asm.js) if WASM fails.
 *
 * Interface: standard UCI over postMessage/onmessage.
 *   - Receives UCI command strings via onmessage
 *   - Sends UCI response strings via postMessage
 *
 * Usage from extension:
 *   const w = new Worker(browser.runtime.getURL("stockfish-wrapper.js"));
 *   w.postMessage("uci");
 *   w.onmessage = (e) => console.log(e.data);
 */

(function () {
  "use strict";

  // Derive base URL from this worker's location (strip filename)
  var baseURL = self.location.href.replace(/[^/]*$/, "");

  // Queue messages received before engine is ready
  var pendingMessages = [];
  var engineReady = false;
  var sendCommand = null;

  // ─────────────────────────────────────────────────────────
  //  Engine health monitoring state
  // ─────────────────────────────────────────────────────────

  // Engine state: "loading" | "ready" | "searching"
  var engineState = "loading";
  // True while a restart/re-init is in progress (commands are buffered)
  var reinitializing = false;

  /**
   * Full engine (re)initialization: WASM first, asm.js fallback.
   * Resets sendCommand and engineReady, buffers commands during load.
   * Returns a Promise.
   */
  function initEngine() {
    reinitializing = true;
    engineReady = false;
    sendCommand = null;
    engineState = "loading";

    postMessage("info string stockfish-wrapper: loading SF18 WASM...");

    return loadEngine("stockfish-18-lite-single.js", baseURL + "stockfish-18-lite-single.wasm")
      .then(function () {
        engineReady = true;
        engineState = "ready";
        reinitializing = false;
        postMessage("info string stockfish-wrapper: SF18 WASM ready (NNUE)");
        // Send isready to confirm engine is responsive after init
        sendCommand("isready");
        flushQueue();
      })
      .catch(function (wasmErr) {
        postMessage(
          "info string stockfish-wrapper: WASM failed (" +
            (wasmErr && wasmErr.message || String(wasmErr)) +
            "), trying asm.js..."
        );

        return loadEngine("stockfish-18-asm.js", null)
          .then(function () {
            engineReady = true;
            engineState = "ready";
            reinitializing = false;
            postMessage("info string stockfish-wrapper: SF18 asm.js ready");
            // Send isready to confirm engine is responsive after init
            sendCommand("isready");
            flushQueue();
          })
          .catch(function (asmErr) {
            reinitializing = false;
            postMessage(
              "info string stockfish-wrapper: ALL engines failed! WASM: " +
                (wasmErr && wasmErr.message || String(wasmErr)) +
                " | ASM: " +
                (asmErr && asmErr.message || String(asmErr))
            );
          });
      });
  }

  // Handle incoming UCI commands: intercept wrapper-level commands, queue or forward the rest
  self.onmessage = function (e) {
    var msg = (typeof e.data === "string") ? e.data.trim() : String(e.data).trim();

    // ── 1. Heartbeat: respond to ping immediately ──
    if (msg === "ping") {
      postMessage("pong");
      return;
    }

    // ── 3. Status query ──
    if (msg === "status") {
      postMessage("info string wrapper-status " + engineState);
      return;
    }

    // ── 5a. "quit" terminates the worker ──
    if (msg === "quit") {
      if (sendCommand) {
        try { sendCommand("quit"); } catch (_) {}
      }
      try { self.close(); } catch (_) {}
      return;
    }

    // ── 5b. "restart" re-initializes from scratch ──
    if (msg === "restart") {
      postMessage("info string stockfish-wrapper: restarting engine...");
      initEngine();
      return;
    }

    // ── 4. Buffer commands during re-initialization ──
    if (reinitializing || !sendCommand) {
      pendingMessages.push(msg);
      return;
    }

    // ── 3. If "go" while already searching, send "stop" first ──
    if (/^go\b/.test(msg) && engineState === "searching") {
      postMessage("info string stockfish-wrapper: already searching, sending stop first");
      sendCommand("stop");
    }

    // ── 3. Track search state ──
    if (/^go\b/.test(msg)) {
      engineState = "searching";
    }

    sendCommand(msg);
  };

  // ── 2. Worker-level error handler: auto-recovery ──
  self.onerror = function (errEvent) {
    postMessage(
      "info string stockfish-wrapper: worker error — " +
        (errEvent && errEvent.message || String(errEvent))
    );
    postMessage("info string stockfish-wrapper: attempting auto-recovery...");
    engineState = "loading";
    initEngine();
  };

  // Flush queued messages once engine is initialized
  function flushQueue() {
    while (pendingMessages.length > 0 && sendCommand) {
      sendCommand(pendingMessages.shift());
    }
  }

  // ─────────────────────────────────────────────────────────
  //  Module-export loading strategy
  // ─────────────────────────────────────────────────────────
  //
  //  The SF18 npm scripts are IIFEs with two-level factory structure:
  //
  //    IIFE → defines outer function t()
  //         → in Node non-main: module.exports = t
  //         → in worker/browser fallback: calls t()
  //
  //    t() → defines inner factory function e(config)
  //        → returns module.exports = e (if exports/module exist)
  //
  //    e(config) → creates Emscripten module, loads WASM, runs main()
  //             → returns config.ready (a Promise)
  //
  //  In the auto-worker path, SF18 reads the WASM URL from
  //  self.location.hash. Since our wrapper IS the worker, that gives
  //  the wrong URL. Instead we:
  //
  //   1. Set self.onmessage = undefined → SF18 skips worker auto-setup
  //   2. Provide self.module/exports   → SF18 exports factory via module.exports
  //   3. importScripts the engine      → IIFE runs t(), inner e captured
  //   4. Call e(config) with correct locateFile + listener
  //   5. Build command dispatch from resolved Emscripten module
  //

  /**
   * Import an SF18 script and capture its inner factory function via
   * the module.exports code path (bypassing worker auto-detection).
   *
   * Returns the inner factory function e(config).
   */
  function importFactory(scriptName) {
    var savedOnMessage = self.onmessage;
    var savedModule = self.module;
    var savedExports = self.exports;

    // Hide onmessage so SF18 skips worker auto-setup
    // SF18 checks: "undefined" != typeof onmessage
    self.onmessage = undefined;

    // Provide CommonJS-like module/exports so factory gets captured
    // SF18 checks: "object" == typeof exports && "object" == typeof module
    self.module = { exports: {} };
    self.exports = self.module.exports;

    var captured;
    try {
      importScripts(scriptName);
      captured = self.module.exports;
    } finally {
      self.onmessage = savedOnMessage;
      self.module = savedModule;
      self.exports = savedExports;
    }

    // captured is the inner factory e(config), or the outer t() wrapper
    var factory = typeof captured === "function"
      ? captured
      : (captured && (captured.Stockfish || captured.default));

    if (typeof factory !== "function") {
      throw new Error("No factory function exported by " + scriptName);
    }

    return factory;
  }

  /**
   * Call the factory, which may be the outer t() or inner e().
   * - If calling it with no args returns a function, that's the inner e.
   * - If calling it with config returns a promise-bearing object, that's e(config).
   *
   * Returns { engine: <Emscripten module>, ready: <Promise> }.
   */
  function initFactory(factory, config) {
    var result = factory(config);

    // Case 1: factory was outer t() → returns inner e()
    if (typeof result === "function") {
      var innerFactory = result;
      result = innerFactory(config);
    }

    // Now result should be config.ready (a Promise), or config itself
    var readyPromise;
    if (result && typeof result.then === "function") {
      readyPromise = result;
    } else if (config.ready && typeof config.ready.then === "function") {
      readyPromise = config.ready;
    } else {
      // Shouldn't happen, but handle it
      readyPromise = Promise.resolve(config);
    }

    return readyPromise;
  }

  /**
   * Build a processCommand function around an initialized Emscripten module.
   *
   * Mirrors the SF18 IIFE's internal command dispatch:
   *  - "go" and "setoption" are queued, dispatched when engine is not searching
   *  - Other commands are dispatched immediately
   *  - Uses ccall with {async: true} for "go" commands (asyncify support)
   */
  function buildProcessCommand(engine) {
    var cmdQueue = [];
    var IS_ASYNCIFY = typeof engine._asyncify_start_unwind === "function";

    function execCommand(cmd) {
      engine.ccall(
        "command",
        null,
        ["string"],
        [cmd],
        { async: IS_ASYNCIFY && /^go\b/.test(cmd) }
      );
      if (cmd === "quit") {
        try { engine.terminate(); } catch (_) {}
        try { self.close(); } catch (_) {}
      }
    }

    function drainQueue() {
      while (cmdQueue.length > 0 && (!engine._isSearching || !engine._isSearching())) {
        execCommand(cmdQueue.shift());
      }
    }

    // Wire up "done searching" callback to drain queued commands
    engine.onDoneSearching = IS_ASYNCIFY
      ? function () { setTimeout(drainQueue, 1); }
      : drainQueue;

    return function processCommand(cmd) {
      cmd = (cmd || "").trim();
      if (cmd.substring(0, 2) === "go" || cmd.substring(0, 9) === "setoption") {
        cmdQueue.push(cmd);
      } else {
        execCommand(cmd);
      }
      drainQueue();
    };
  }

  /**
   * Load an SF18 engine, wire up UCI command dispatch.
   * Returns a Promise that resolves when the engine is ready.
   */
  function loadEngine(scriptName, wasmURL) {
    var factory = importFactory(scriptName); // synchronous (importScripts)

    var config = {
      listener: function (line) {
        // Track state transitions from engine output
        if (typeof line === "string") {
          if (/^bestmove\b/.test(line)) {
            engineState = "ready";
          }
          if (line === "readyok" && engineState === "loading") {
            engineState = "ready";
          }
        }
        postMessage(line);
      }
    };

    if (wasmURL) {
      config.locateFile = function (path) {
        if (path.indexOf(".wasm") !== -1) {
          return wasmURL;
        }
        return baseURL + path;
      };
    }

    return initFactory(factory, config).then(function (engine) {
      // engine === config (the Emscripten module IS the config object)
      return waitUntilReady(engine);
    }).then(function (engine) {
      sendCommand = buildProcessCommand(engine);
    });
  }

  /**
   * Poll engine._isReady() — some builds need extra ticks after init.
   */
  function waitUntilReady(engine) {
    return new Promise(function (resolve) {
      var attempts = 0;
      function check() {
        if (!engine._isReady || engine._isReady()) {
          resolve(engine);
        } else if (attempts++ < 500) {
          setTimeout(check, 10);
        } else {
          // Timeout — proceed anyway, engine may still work
          resolve(engine);
        }
      }
      check();
    });
  }

  // ─────────────────────────────────────────────────────────
  //  Boot sequence: WASM → asm.js fallback (via initEngine)
  // ─────────────────────────────────────────────────────────

  initEngine();
})();
