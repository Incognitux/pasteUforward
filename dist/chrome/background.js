import { solveWithLLM } from "./solver.js";
import {
  scanPageContext,
  injectIntoMonaco,
  clickSubmitButton,
  checkSubmissionState,
  clickNextButton,
} from "./pageScripts.js";

const api = globalThis.browser ?? globalThis.chrome;
const LOOP_STATE_KEY = "puf_loop_state";

let stopRequested = false;
let isLoopRunning = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runInMain(tabId, func, args = []) {
  const results = await api.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func,
    args,
  });
  return results?.[0]?.result;
}

async function setLoopState(patch) {
  try {
    const current = (await api.storage.local.get(LOOP_STATE_KEY))?.[LOOP_STATE_KEY] || {};
    await api.storage.local.set({
      [LOOP_STATE_KEY]: { ...current, ...patch, updatedAt: Date.now() },
    });
  } catch {
    // Ignore storage errors
  }
}

async function waitForNextProblem(tabId, prevTitle, prevUrl, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !stopRequested) {
    try {
      const scan = await runInMain(tabId, scanPageContext);
      if (scan?.ok && scan.hasMonaco) {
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
    await sleep(900);
  }
  return null;
}

async function waitForSubmissionResult(tabId, timeoutMs = 20000) {
  // Wait briefly for the judge UI to start/update after clicking Submit
  await sleep(3000);
  const deadline = Date.now() + timeoutMs;
  let idleStreak = 0;

  while (Date.now() < deadline && !stopRequested) {
    try {
      const res = await runInMain(tabId, checkSubmissionState);
      if (res?.state === "accepted" || res?.state === "failed") {
        return res;
      }
      if (res?.state === "idle") {
        idleStreak += 1;
        // If Submit is re-enabled and no failure text appeared for ~2.4s, judging finished
        if (idleStreak >= 2) {
          return { state: "accepted", errorOutput: "" };
        }
      } else {
        idleStreak = 0;
      }
    } catch {
      // Ignore transient errors
    }
    await sleep(1200);
  }
  return { state: "timeout" };
}

const MAX_RETRIES = 2;

async function runAutoLoop({ tabId, provider, apiKey }) {
  if (isLoopRunning) return;
  isLoopRunning = true;
  stopRequested = false;

  let solvedCount = 0;
  await setLoopState({
    running: true,
    solvedCount: 0,
    status: "Starting auto-solve loop...",
    error: "",
  });

  try {
    while (!stopRequested) {
      const scan = await runInMain(tabId, scanPageContext);
      if (!scan?.ok || !scan.hasMonaco) {
        await setLoopState({
          running: false,
          solvedCount,
          status: "",
          error: scan?.error || "Monaco editor not found on page.",
        });
        break;
      }

      const label = scan.title || "Current problem";
      // Preserve the original boilerplate before overwriting Monaco with our first attempt
      const initialBoilerplate = scan.starterCode;
      let previousCode = "";
      let judgeError = "";
      let fatalError = "";

      for (let attempt = 0; attempt <= MAX_RETRIES && !stopRequested; attempt++) {
        const attemptLabel = attempt === 0 ? "" : ` (retry ${attempt}/${MAX_RETRIES})`;
        await setLoopState({
          running: true,
          solvedCount,
          status: `Solving "${label}"${attemptLabel}...`,
          error: "",
        });

        const solution = await solveWithLLM({
          provider,
          apiKey,
          title: scan.title,
          language: scan.language,
          starterCode: initialBoilerplate,
          problemText: scan.problemText,
          previousCode,
          judgeError,
        });

        if (stopRequested) break;

        if (!solution.ok) {
          fatalError = solution.error || "LLM failed to generate solution.";
          break;
        }

        const injectRes = await runInMain(tabId, injectIntoMonaco, [solution.code, "replace"]);
        if (!injectRes?.ok) {
          fatalError = injectRes?.error || "Failed to inject solution.";
          break;
        }

        const submitRes = await runInMain(tabId, clickSubmitButton);
        if (!submitRes?.ok) {
          fatalError = submitRes?.error || "Submit button not found.";
          break;
        }

        await setLoopState({
          running: true,
          solvedCount,
          status: `Submitted "${label}"${attemptLabel}. Waiting for judge...`,
          error: "",
        });

        const verdict = await waitForSubmissionResult(tabId);
        if (stopRequested) break;

        if (verdict.state === "accepted" || verdict.state === "timeout") {
          break;
        }

        if (verdict.state === "failed" && attempt < MAX_RETRIES) {
          previousCode = solution.code;
          judgeError = verdict.errorOutput || verdict.detail || "Submission failed.";
          await sleep(1200);
          continue;
        }
      }

      if (fatalError) {
        await setLoopState({
          running: false,
          solvedCount,
          status: "",
          error: fatalError,
        });
        break;
      }

      if (stopRequested) break;

      solvedCount += 1;
      await setLoopState({
        running: true,
        solvedCount,
        status: `Moving to next problem after "${label}" (#${solvedCount})...`,
        error: "",
      });

      const nextRes = await runInMain(tabId, clickNextButton);
      if (!nextRes?.ok) {
        await setLoopState({
          running: false,
          solvedCount,
          status: `Finished! Submitted ${solvedCount} problem(s). (${nextRes?.error})`,
          error: "",
        });
        break;
      }

      const nextScan = await waitForNextProblem(tabId, scan.title, scan.url);
      if (!nextScan && !stopRequested) {
        await setLoopState({
          running: false,
          solvedCount,
          status: `Submitted ${solvedCount} problem(s). Timed out waiting for next problem.`,
          error: "",
        });
        break;
      }
    }

    if (stopRequested) {
      await setLoopState({
        running: false,
        solvedCount,
        status: `Stopped after ${solvedCount} problem(s).`,
        error: "",
      });
    }
  } catch (err) {
    await setLoopState({
      running: false,
      solvedCount,
      status: "",
      error: err?.message || "Auto-solve loop crashed.",
    });
  } finally {
    isLoopRunning = false;
    stopRequested = false;
  }
}

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "START_AUTO_LOOP") {
    runAutoLoop(msg.payload);
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === "STOP_AUTO_LOOP") {
    stopRequested = true;
    sendResponse({ ok: true });
    return true;
  }
  return false;
});
