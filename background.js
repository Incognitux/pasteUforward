import { PROVIDERS, solveWithLLM } from "./solver.js";
import {
  scanPageContext,
  injectIntoMonaco,
  clickSubmitButton,
  clickNextButton,
} from "./pageScripts.js";

const api = globalThis.browser ?? globalThis.chrome;
const LOOP_STATE_KEY = "puf_loop_state";
const SOLVE_STATE_KEY = "puf_solve_state";

let stopRequested = false;
let isLoopRunning = false;
let activeAbortController = null;
let isSolveRunning = false;
let solveAbortController = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function sleepUnlessStopped(ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline && !stopRequested) {
    await sleep(Math.min(100, Math.max(0, deadline - Date.now())));
  }
}

async function runInMain(tabId, func, args = []) {
  const results = await api.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func,
    args,
  });
  return results?.[0]?.result;
}

async function runInAllFrames(tabId, func, args = []) {
  try {
    const results = await api.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: "MAIN",
      func,
      args,
    });
    return (results || []).map((r) => r?.result).filter(Boolean);
  } catch {
    // Fall back to top frame for browsers/contexts that reject allFrames.
    const single = await runInMain(tabId, func, args);
    return single ? [single] : [];
  }
}

function pickScan(scans) {
  return (
    scans.find((s) => s?.ok && (s.hasEditor ?? s.hasMonaco)) ||
    scans.find((s) => s?.ok) ||
    scans[0] ||
    null
  );
}

function pickOk(results) {
  return results.find((r) => r?.ok) || results[0] || null;
}
let loopStateChain = Promise.resolve();

function setLoopState(patch) {
  const write = loopStateChain.then(async () => {
    try {
      const current = (await api.storage.local.get(LOOP_STATE_KEY))?.[LOOP_STATE_KEY] || {};
      await api.storage.local.set({
        [LOOP_STATE_KEY]: { ...current, ...patch, updatedAt: Date.now() },
      });
    } catch {
      // Ignore storage errors
    }
  });
  loopStateChain = write;
  return write;
}

let solveStateChain = Promise.resolve();

function setSolveState(patch) {
  const write = solveStateChain.then(async () => {
    try {
      const current = (await api.storage.local.get(SOLVE_STATE_KEY))?.[SOLVE_STATE_KEY] || {};
      await api.storage.local.set({
        [SOLVE_STATE_KEY]: { ...current, ...patch, updatedAt: Date.now() },
      });
    } catch {
      // Ignore storage errors
    }
  });
  solveStateChain = write;
  return write;
}

async function runSingleSolve({
  tabId,
  provider,
  apiKey,
  model,
  language,
  title,
  autoSubmit,
}) {
  if (isSolveRunning) return;
  isSolveRunning = true;
  const abort = new AbortController();
  solveAbortController = abort;
  const stopped = () => abort.signal.aborted;

  await setSolveState({
    running: true,
    status: "Scanning page...",
    error: "",
    code: "",
    model: "",
    submitted: false,
    detectedTitle: "",
    detectedLanguage: "",
    resolvedLanguage: "",
    startedAt: Date.now(),
    finishedAt: 0,
  });

  try {
    const scans = await runInAllFrames(tabId, scanPageContext);
    if (stopped()) {
      await setSolveState({ status: "Solve stopped.", error: "" });
      return;
    }

    const scan = pickScan(scans);
    if (!scan?.ok) {
      await setSolveState({
        status: "",
        error: scan?.error || "Could not scan page.",
      });
      return;
    }

    if (!scan.hasEditor && !scan.hasMonaco) {
      await setSolveState({
        status: "",
        error: "Code editor not found on this page.",
      });
      return;
    }

    const effectiveTitle = (title || "").trim() || scan.title || "";
    if (!scan.problemText && !effectiveTitle) {
      await setSolveState({
        status: "",
        error: "Could not read problem statement from page.",
      });
      return;
    }

    const targetLanguage = language || scan.language || "cpp";
    const providerLabel = PROVIDERS[provider]?.label || provider;
    await setSolveState({
      running: true,
      status: `Solving in ${targetLanguage} with ${providerLabel}...`,
      error: "",
      detectedTitle: scan.title || "",
      detectedLanguage: scan.language || "",
      resolvedLanguage: targetLanguage,
    });

    const solution = await solveWithLLM({
      provider,
      apiKey,
      model,
      title: effectiveTitle,
      language: targetLanguage,
      site: scan.site,
      starterCode: scan.starterCode,
      problemText: scan.problemText,
      signal: abort.signal,
    });

    if (stopped() || solution.aborted) {
      await setSolveState({ status: "Solve stopped.", error: "" });
      return;
    }

    if (!solution.ok) {
      await setSolveState({
        status: "",
        error: solution.error || "LLM failed to generate solution.",
      });
      return;
    }

    await setSolveState({
      running: true,
      status: `Injecting ${solution.model}...`,
      error: "",
      code: solution.code,
      model: solution.model,
    });

    const injectRes = pickOk(
      await runInAllFrames(tabId, injectIntoMonaco, [solution.code, "replace"])
    );
    if (stopped()) {
      await setSolveState({ status: "Solve stopped.", error: "" });
      return;
    }
    if (!injectRes?.ok) {
      await setSolveState({
        status: "",
        error: injectRes?.error || "Failed to inject solution.",
      });
      return;
    }

    if (autoSubmit) {
      await setSolveState({
        running: true,
        status: `Submitting ${solution.model}...`,
        error: "",
      });
      const submitRes = pickOk(await runInAllFrames(tabId, clickSubmitButton));
      if (stopped()) {
        await setSolveState({ status: "Solve stopped.", error: "" });
        return;
      }
      if (!submitRes?.ok) {
        await setSolveState({
          status: "",
          error: `Injected (${solution.model}), but auto-submit failed: ${
            submitRes?.error || "unknown error"
          }`,
        });
        return;
      }
      await setSolveState({
        status: `Solved (${solution.model}) and submitted`,
        error: "",
        submitted: true,
        finishedAt: Date.now(),
      });
    } else {
      const lineLabel = injectRes.lines === 1 ? "1 line" : `${injectRes.lines} lines`;
      await setSolveState({
        status: `Injected ${lineLabel} (${solution.model}).`,
        error: "",
        submitted: false,
        finishedAt: Date.now(),
      });
    }
  } catch (err) {
    if (stopped()) {
      await setSolveState({ status: "Solve stopped.", error: "" });
    } else {
      await setSolveState({
        status: "",
        error: err?.message || "Auto-solve failed.",
      });
    }
  } finally {
    if (solveAbortController === abort) solveAbortController = null;
    isSolveRunning = false;
    await setSolveState({ running: false });
  }
}

async function waitForNextProblem(tabId, prevTitle, prevUrl, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !stopRequested) {
    try {
      const scans = await runInAllFrames(tabId, scanPageContext);
      if (stopRequested) return null;
      const scan = pickScan(scans);
      if (scan?.ok && (scan.hasEditor ?? scan.hasMonaco)) {
        const changed =
          (scan.url && scan.url !== prevUrl) ||
          (scan.title && scan.title !== prevTitle);
        if (changed) {
          return scan;
        }
      }
    } catch {
      // Page may be mid-navigation
    }
    if (stopRequested) return null;
    await sleepUnlessStopped(Math.min(900, Math.max(0, deadline - Date.now())));
  }
  return null;
}

async function runAutoLoop({ tabId, provider, apiKey, model, language }) {
  if (isLoopRunning) return;
  isLoopRunning = true;
  stopRequested = false;
  const abort = new AbortController();
  activeAbortController = abort;

  let solvedCount = 0;
  await setLoopState({
    running: true,
    solvedCount: 0,
    status: "Starting auto-solve loop...",
    error: "",
  });

  try {
    while (!stopRequested) {
      const scans = await runInAllFrames(tabId, scanPageContext);
      const scan = pickScan(scans);
      if (!scan?.ok || !(scan.hasEditor ?? scan.hasMonaco)) {
        await setLoopState({
          solvedCount,
          status: "",
          error: scan?.error || "Code editor not found on page.",
        });
        break;
      }

      if (stopRequested) break;

      const label = scan.title || "Current problem";
      await setLoopState({
        running: true,
        solvedCount,
        status: `Solving "${label}"...`,
        error: "",
      });

      const solution = await solveWithLLM({
        provider,
        apiKey,
        model,
        title: scan.title,
        language: language || scan.language,
        site: scan.site,
        starterCode: scan.starterCode,
        problemText: scan.problemText,
        signal: abort.signal,
      });

      if (stopRequested || solution.aborted) break;

      if (!solution.ok) {
        await setLoopState({
          solvedCount,
          status: "",
          error: solution.error || "LLM failed to generate solution.",
        });
        break;
      }

      const injectRes = pickOk(
        await runInAllFrames(tabId, injectIntoMonaco, [solution.code, "replace"])
      );
      if (!injectRes?.ok) {
        await setLoopState({
          solvedCount,
          status: "",
          error: injectRes?.error || "Failed to inject solution.",
        });
        break;
      }
      if (stopRequested) break;

      const submitRes = pickOk(await runInAllFrames(tabId, clickSubmitButton));
      if (!submitRes?.ok) {
        await setLoopState({
          solvedCount,
          status: "",
          error: submitRes?.error || "Submit button not found.",
        });
        break;
      }

      solvedCount += 1;
      await setLoopState({
        running: true,
        solvedCount,
        status: `Submitted "${label}" (#${solvedCount}). Moving to next...`,
        error: "",
      });

      // Brief pause so the submission request fires before navigating
      await sleepUnlessStopped(2500);
      if (stopRequested) break;

      const nextRes = pickOk(await runInAllFrames(tabId, clickNextButton));
      if (!nextRes?.ok) {
        await setLoopState({
          solvedCount,
          status: `Finished. Submitted ${solvedCount} problem(s). (${nextRes?.error})`,
          error: "",
        });
        break;
      }

      const nextScan = await waitForNextProblem(tabId, scan.title, scan.url);
      if (!nextScan && !stopRequested) {
        await setLoopState({
          solvedCount,
          status: `Submitted ${solvedCount} problem(s). Timed out waiting for next problem.`,
          error: "",
        });
        break;
      }
    }

    if (stopRequested) {
      await setLoopState({
        solvedCount,
        status: `Stopped after ${solvedCount} problem(s).`,
        error: "",
      });
    }
  } catch (err) {
    await setLoopState({
      solvedCount,
      status: "",
      error: err?.message || "Auto-solve loop crashed.",
    });
  } finally {
    activeAbortController = null;
    isLoopRunning = false;
    stopRequested = false;
    await setLoopState({ running: false });
  }
}

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "START_AUTO_LOOP") {
    if (isLoopRunning) {
      sendResponse({ ok: false, error: "Auto loop already running." });
      return true;
    }
    if (isSolveRunning) {
      sendResponse({ ok: false, error: "A single solve is already running." });
      return true;
    }
    runAutoLoop(msg.payload);
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === "STOP_AUTO_LOOP") {
    stopRequested = true;
    activeAbortController?.abort();
    (async () => {
      if (isLoopRunning) {
        await setLoopState({ status: "Stopping..." });
      } else {
        // No live loop in this worker (e.g. worker restarted while the stored
        // state still said running). Clear the stale state immediately.
        stopRequested = false;
        await setLoopState({ running: false, status: "Stopped", error: "" });
      }
      sendResponse({ ok: true, running: isLoopRunning });
    })();
    return true;
  }
  if (msg?.type === "GET_LOOP_STATE") {
    (async () => {
      let stored = (await api.storage.local.get(LOOP_STATE_KEY))?.[LOOP_STATE_KEY] || null;
      if (!isLoopRunning && stored?.running) {
        await setLoopState({ running: false, status: "Stopped", error: "" });
        stored = (await api.storage.local.get(LOOP_STATE_KEY))?.[LOOP_STATE_KEY] || null;
      }
      sendResponse({ ok: true, running: isLoopRunning, state: stored });
    })();
    return true;
  }
  if (msg?.type === "START_SOLVE") {
    if (isSolveRunning) {
      sendResponse({ ok: false, error: "A solve is already in progress." });
      return true;
    }
    if (isLoopRunning) {
      sendResponse({ ok: false, error: "Auto All is running. Stop it first." });
      return true;
    }
    runSingleSolve(msg.payload);
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === "STOP_SOLVE") {
    (async () => {
      if (isSolveRunning) {
        solveAbortController?.abort();
        await setSolveState({ status: "Stopping..." });
      } else {
        const stored = (await api.storage.local.get(SOLVE_STATE_KEY))?.[SOLVE_STATE_KEY];
        if (stored?.running) {
          await setSolveState({ running: false, status: "Solve stopped.", error: "" });
        }
      }
      sendResponse({ ok: true, running: isSolveRunning });
    })();
    return true;
  }
  if (msg?.type === "GET_SOLVE_STATE") {
    (async () => {
      let stored = (await api.storage.local.get(SOLVE_STATE_KEY))?.[SOLVE_STATE_KEY] || null;
      if (!isSolveRunning && stored?.running) {
        await setSolveState({
          running: false,
          status: "",
          error: "Solve interrupted because the background worker restarted.",
        });
        stored = (await api.storage.local.get(SOLVE_STATE_KEY))?.[SOLVE_STATE_KEY] || null;
      }
      sendResponse({ ok: true, running: isSolveRunning, state: stored });
    })();
    return true;
  }
  return false;
});
