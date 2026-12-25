import { PROVIDERS, fetchAvailableModels } from "./solver.js";
import { scanPageContext, injectIntoMonaco } from "./pageScripts.js";

const api = globalThis.browser ?? globalThis.chrome;

const codeInput = document.getElementById("codeInput");
const injectBtn = document.getElementById("injectBtn");
const clearBtn = document.getElementById("clearBtn");
const autoSolveBtn = document.getElementById("autoSolveBtn");
const autoLoopBtn = document.getElementById("autoLoopBtn");
const autoSubmitToggle = document.getElementById("autoSubmitToggle");
const titleInput = document.getElementById("titleInput");
const detectedLangEl = document.getElementById("languageSelect");
const settingsBtn = document.getElementById("settingsBtn");
const settingsPanel = document.getElementById("settingsPanel");
const providerSelect = document.getElementById("providerSelect");
const modelSelect = document.getElementById("modelSelect");
const apiKeyInput = document.getElementById("apiKeyInput");
const statusEl = document.getElementById("status");
const codeMetaEl = document.getElementById("codeMeta");

const SETTINGS_KEY = "puf_llm_settings";
const LOOP_STATE_KEY = "puf_loop_state";
const SOLVE_STATE_KEY = "puf_solve_state";

let loopRunning = false;
let solveRunning = false;
let injectRunning = false;
let lastRenderedSolveCode = "";
let latestStateStatusAt = 0;
let availableModels = [];
let modelFetchController = null;

function setStatus(message, type = "") {
  statusEl.textContent = message;
  statusEl.className = type ? `status ${type}` : "status";
}

function getSelectedMode() {
  const checked = document.querySelector('input[name="mode"]:checked');
  return checked ? checked.value : "replace";
}

function updateCodeMeta() {
  if (!codeMetaEl) return;
  const value = codeInput.value;
  const lines = value ? value.split(/\r?\n/).length : 0;
  codeMetaEl.textContent = lines === 1 ? "1 line" : `${lines} lines`;
}

function updateBusy() {
  injectBtn.disabled = loopRunning || solveRunning || injectRunning;
  // The running action's own button stays enabled so it can act as Stop.
  autoSolveBtn.disabled = loopRunning || injectRunning;
  autoLoopBtn.disabled = solveRunning || injectRunning;
}

function applyStateStatus(state, successType = "") {
  if (!state) return;
  const at = state.updatedAt || 0;
  if (at < latestStateStatusAt) return;
  if (!state.error && !state.status) return;
  latestStateStatusAt = at;
  if (state.error) {
    setStatus(state.error, "error");
  } else {
    setStatus(state.status, successType);
  }
}

function renderLoopState(state) {
  if (!state) return;
  loopRunning = Boolean(state.running);

  if (loopRunning) {
    autoLoopBtn.textContent = "Stop";
    autoLoopBtn.className = "btn btn-danger";
    if (state.status) applyStateStatus(state, "");
  } else {
    autoLoopBtn.textContent = "Auto All";
    autoLoopBtn.className = "btn btn-secondary";
    if (state.error || state.status) applyStateStatus(state, "success");
  }
  updateBusy();
}

function renderSolveState(state) {
  if (!state) return;
  solveRunning = Boolean(state.running);

  if (solveRunning) {
    autoSolveBtn.textContent = "Stop";
    autoSolveBtn.className = "btn btn-danger";
    if (state.status) applyStateStatus(state, "");
  } else {
    autoSolveBtn.textContent = "Scan & Solve";
    autoSolveBtn.className = "btn btn-primary";
    if (state.error || state.status) applyStateStatus(state, "success");
  }

  if (!state.code) {
    lastRenderedSolveCode = "";
  } else if (state.code !== lastRenderedSolveCode) {
    codeInput.value = state.code;
    lastRenderedSolveCode = state.code;
    updateCodeMeta();
  }
  updateBusy();
}

function toggleSettings(forceOpen) {
  const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : settingsPanel.hidden;
  settingsPanel.hidden = !shouldOpen;
  settingsBtn.classList.toggle("active", shouldOpen);
  settingsBtn.setAttribute("aria-expanded", String(shouldOpen));
  if (shouldOpen && !apiKeyInput.value.trim()) {
    apiKeyInput.focus();
  }
}

async function fetchAndPopulateModels() {
  const provider = providerSelect.value;
  const apiKey = apiKeyInput.value.trim();
  const previousModel = modelSelect.value;

  if (modelFetchController) {
    modelFetchController.abort();
  }
  const controller = new AbortController();
  modelFetchController = controller;

  modelSelect.innerHTML = '<option value="">Loading models</option>';
  modelSelect.disabled = true;

  try {
    const result = await fetchAvailableModels(provider, apiKey, controller.signal);
    if (controller.signal.aborted) return;

    availableModels = result.ok ? result.models : [];

    modelSelect.innerHTML = '<option value="">Auto (best available)</option>';
    if (availableModels.length > 0) {
      for (const model of availableModels) {
        const opt = document.createElement("option");
        opt.value = model;
        opt.textContent = model;
        modelSelect.appendChild(opt);
      }
    } else {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = result.error || "No models available";
      opt.disabled = true;
      modelSelect.appendChild(opt);
    }

    if (previousModel) {
      restoreModelSelection(previousModel);
    }
  } catch (err) {
    if (controller.signal.aborted) return;
    modelSelect.innerHTML = '<option value="">Auto (best available)</option>';
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "Failed to load models";
    opt.disabled = true;
    modelSelect.appendChild(opt);
    if (previousModel) {
      restoreModelSelection(previousModel);
    }
  } finally {
    if (!controller.signal.aborted) {
      modelSelect.disabled = false;
    }
  }
}

function restoreModelSelection(savedModel) {
  if (!savedModel) return;
  const exists = Array.from(modelSelect.options).some((opt) => opt.value === savedModel);
  if (exists) {
    modelSelect.value = savedModel;
  } else {
    const opt = document.createElement("option");
    opt.value = savedModel;
    opt.textContent = `${savedModel} (unavailable)`;
    modelSelect.insertBefore(opt, modelSelect.children[1] || null);
    modelSelect.value = savedModel;
  }
}

async function saveSettings() {
  try {
    await api.storage.local.set({
      [SETTINGS_KEY]: {
        provider: providerSelect.value,
        model: modelSelect.value || "",
        apiKey: apiKeyInput.value.trim(),
        autoSubmit: autoSubmitToggle.checked,
        language: detectedLangEl.value || "",
      },
    });
  } catch {
    // Ignore storage errors
  }
}

async function loadSettings() {
  let data = {};
  try {
    data = (await api.storage.local.get([SETTINGS_KEY, LOOP_STATE_KEY, SOLVE_STATE_KEY])) || {};
    const saved = data?.[SETTINGS_KEY];
    if (saved) {
      if (saved.provider && PROVIDERS[saved.provider]) {
        providerSelect.value = saved.provider;
      }
      apiKeyInput.value = saved.apiKey || "";
      if (typeof saved.autoSubmit === "boolean") {
        autoSubmitToggle.checked = saved.autoSubmit;
      }
      if (saved.language) {
        setLanguageValue(saved.language);
      }
    }
    if (data?.[SOLVE_STATE_KEY]) {
      renderSolveState(data[SOLVE_STATE_KEY]);
    }
    if (data?.[LOOP_STATE_KEY]) {
      renderLoopState(data[LOOP_STATE_KEY]);
    }
  } catch {
    // Ignore storage errors
  }

  await fetchAndPopulateModels();

  const savedModel = data?.[SETTINGS_KEY]?.model;
  if (savedModel) {
    restoreModelSelection(savedModel);
  }

  if (!apiKeyInput.value.trim()) {
    toggleSettings(true);
  }
}

async function getActiveTab() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  return tab;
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

function normalizeLanguage(lang) {
  const s = (lang || "").trim().toLowerCase();
  if (!s) return "";
  if (s === "c++" || s === "cpp" || s === "g++") return "cpp";
  if (s === "js" || s === "node" || s === "nodejs") return "javascript";
  if (s === "ts") return "typescript";
  if (s === "c#" || s === "csharp" || s === "cs") return "csharp";
  if (s === "py" || s === "python3") return "python";
  if (s === "golang") return "go";
  if (s === "rs") return "rust";
  return s;
}

function setLanguageValue(lang) {
  const normalized = normalizeLanguage(lang);
  if (!normalized) return;
  const exists = Array.from(detectedLangEl.options).some((opt) => opt.value === normalized);
  if (!exists) {
    const opt = document.createElement("option");
    opt.value = normalized;
    opt.textContent = normalized;
    detectedLangEl.appendChild(opt);
  }
  detectedLangEl.value = normalized;
}

function updateDetectedUI(scan) {
  if (scan?.title && !titleInput.value) {
    titleInput.value = scan.title;
  }

  if (scan?.language && detectedLangEl.dataset.userChosen !== "1") {
    setLanguageValue(scan.language);
  }

  const badge = document.getElementById("editorBadge");
  if (badge && scan?.editorType) {
    badge.textContent = scan.editorType === "codemirror" ? "CodeMirror" : "Monaco";
  }
}

function requestProviderPermission(provider) {
  const endpoint = PROVIDERS[provider]?.endpoint;
  if (endpoint && api.permissions?.request) {
    return api.permissions.request({ origins: [`${new URL(endpoint).origin}/*`] });
  }
  return Promise.resolve(true);
}

async function handleInject() {
  if (loopRunning || solveRunning || injectRunning) return;
  const text = codeInput.value;
  if (!text) {
    setStatus("Paste some text first.", "error");
    codeInput.focus();
    return;
  }

  injectRunning = true;
  updateBusy();
  setStatus("Injecting...");

  try {
    const tab = await getActiveTab();
    if (!tab?.id) {
      setStatus("No active tab found.", "error");
      return;
    }

    const outcome = pickOk(
      await runInAllFrames(tab.id, injectIntoMonaco, [text, getSelectedMode()])
    );
    if (!outcome) {
      setStatus("Could not run script on this page.", "error");
      return;
    }

    if (outcome.ok) {
      const label = outcome.lines === 1 ? "1 line" : `${outcome.lines} lines`;
      const editorLabel = outcome.editor === "codemirror" ? "CodeMirror" : "Monaco";
      setStatus(`Injected ${label} into ${editorLabel}.`, "success");
    } else {
      setStatus(outcome.error || "Injection failed.", "error");
    }
  } catch (err) {
    setStatus(err?.message || "Failed to inject into tab.", "error");
  } finally {
    injectRunning = false;
    updateBusy();
  }
}

async function handleAutoSolve() {
  if (solveRunning) {
    setStatus("Stopping...");
    try {
      const res = await api.runtime.sendMessage({ type: "STOP_SOLVE" });
      if (!res) throw new Error("No response");
    } catch {
      // Background worker may have been terminated; clear stale state locally.
      let fallback = {
        running: false,
        status: "Solve stopped.",
        error: "",
        updatedAt: Date.now(),
      };
      try {
        const old = (await api.storage.local.get(SOLVE_STATE_KEY))?.[SOLVE_STATE_KEY];
        if (old) {
          fallback = { ...old, running: false, status: "Solve stopped.", error: "", updatedAt: Date.now() };
        }
        await api.storage.local.set({ [SOLVE_STATE_KEY]: fallback });
      } catch {
        // Ignore storage errors
      }
      renderSolveState(fallback);
    }
    return;
  }
  if (loopRunning) {
    setStatus("Auto All is running. Stop it first.", "error");
    return;
  }

  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    toggleSettings(true);
    apiKeyInput.focus();
    setStatus("Enter your API key first.", "error");
    return;
  }

  const provider = providerSelect.value;
  const providerLabel = PROVIDERS[provider]?.label || provider;
  const selectedModel = modelSelect.value || undefined;
  const permPromise = requestProviderPermission(provider);

  setStatus("Checking permissions...");

  try {
    const granted = await permPromise;
    if (!granted) {
      setStatus(`Permission denied for ${providerLabel}.`, "error");
      return;
    }

    const tab = await getActiveTab();
    if (!tab?.id) {
      setStatus("No active tab found.", "error");
      return;
    }

    const res = await api.runtime.sendMessage({
      type: "START_SOLVE",
      payload: {
        tabId: tab.id,
        provider,
        apiKey,
        model: selectedModel,
        language: detectedLangEl.dataset.userChosen === "1" ? detectedLangEl.value : undefined,
        title: titleInput.value.trim() || undefined,
        autoSubmit: autoSubmitToggle.checked,
      },
    });
    if (!res?.ok) {
      setStatus(res?.error || "Failed to start auto-solve.", "error");
      const state = await api.runtime.sendMessage({ type: "GET_SOLVE_STATE" });
      if (state?.ok && state.state) renderSolveState(state.state);
    } else if (!solveRunning) {
      setStatus("Starting solve...");
    }
  } catch (err) {
    setStatus(err?.message || "Auto-solve failed.", "error");
  }
}

async function handleAutoLoop() {
  if (loopRunning) {
    setStatus("Stopping...");
    try {
      const res = await api.runtime.sendMessage({ type: "STOP_AUTO_LOOP" });
      if (!res) throw new Error("No response");
    } catch {
      // Background worker may have been terminated; clear the stale running
      // state ourselves so the popup never stays stuck on Stop/busy.
      try {
        await api.storage.local.set({
          [LOOP_STATE_KEY]: {
            running: false,
            status: "Stopped",
            error: "",
            updatedAt: Date.now(),
          },
        });
      } catch {
        // Ignore storage errors
      }
      renderLoopState({ running: false, status: "Stopped" });
    }
    return;
  }
  if (solveRunning) {
    setStatus("A single solve is in progress. Stop it first.", "error");
    return;
  }

  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    toggleSettings(true);
    apiKeyInput.focus();
    setStatus("Enter your API key first.", "error");
    return;
  }

  const provider = providerSelect.value;
  const providerLabel = PROVIDERS[provider]?.label || provider;
  const selectedModel = modelSelect.value || undefined;
  const permPromise = requestProviderPermission(provider);

  try {
    const granted = await permPromise;
    if (!granted) {
      setStatus(`Permission denied for ${providerLabel}.`, "error");
      return;
    }

    const tab = await getActiveTab();
    if (!tab?.id) {
      setStatus("No active tab found.", "error");
      return;
    }

    const res = await api.runtime.sendMessage({
      type: "START_AUTO_LOOP",
      payload: {
        tabId: tab.id,
        provider,
        apiKey,
        model: selectedModel,
        language: detectedLangEl.dataset.userChosen === "1" ? detectedLangEl.value : undefined,
      },
    });
    if (!res?.ok) {
      setStatus(res?.error || "Failed to start auto-solve loop.", "error");
      // Re-sync with the background in case its stored state was stale.
      const state = await api.runtime.sendMessage({ type: "GET_LOOP_STATE" });
      if (state?.ok && state.state) renderLoopState(state.state);
    }
  } catch (err) {
    setStatus(err?.message || "Failed to start auto-solve loop.", "error");
  }
}

async function initPopup() {
  await loadSettings();
  try {
    const res = await api.runtime.sendMessage({ type: "GET_LOOP_STATE" });
    if (res?.ok && res.state) {
      renderLoopState(res.state);
    }
  } catch {
    // Ignore stale state lookup errors
  }
  try {
    const res = await api.runtime.sendMessage({ type: "GET_SOLVE_STATE" });
    if (res?.ok && res.state) {
      renderSolveState(res.state);
    }
  } catch {
    // Ignore stale state lookup errors
  }
  updateBusy();
  updateCodeMeta();
  codeInput.focus();
  try {
    const tab = await getActiveTab();
    if (!tab?.id) return;
    const scan = pickScan(await runInAllFrames(tab.id, scanPageContext));
    if (scan?.ok) {
      updateDetectedUI(scan);
    }
  } catch {
    // Ignore on restricted pages
  }
}

api.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes[SOLVE_STATE_KEY]?.newValue) {
    renderSolveState(changes[SOLVE_STATE_KEY].newValue);
  }
  if (changes[LOOP_STATE_KEY]?.newValue) {
    renderLoopState(changes[LOOP_STATE_KEY].newValue);
  }
});

settingsBtn.addEventListener("click", () => toggleSettings());
providerSelect.addEventListener("change", async () => {
  modelSelect.value = "";
  await fetchAndPopulateModels();
  await saveSettings();
});
modelSelect.addEventListener("change", saveSettings);
apiKeyInput.addEventListener("input", async () => {
  await saveSettings();
  await fetchAndPopulateModels();
});
autoSubmitToggle.addEventListener("change", saveSettings);
detectedLangEl.addEventListener("change", () => {
  detectedLangEl.dataset.userChosen = "1";
  saveSettings();
});

injectBtn.addEventListener("click", handleInject);
autoSolveBtn.addEventListener("click", handleAutoSolve);
autoLoopBtn.addEventListener("click", handleAutoLoop);

clearBtn.addEventListener("click", () => {
  codeInput.value = "";
  updateCodeMeta();
  setStatus("");
  codeInput.focus();
});

codeInput.addEventListener("input", updateCodeMeta);
codeInput.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    handleInject();
  }
});

initPopup();
