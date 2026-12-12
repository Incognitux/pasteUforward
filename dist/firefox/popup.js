import { PROVIDERS, solveWithLLM, fetchAvailableModels } from "./solver.js";
import { scanPageContext, injectIntoMonaco, clickSubmitButton } from "./pageScripts.js";

const api = globalThis.browser ?? globalThis.chrome;

const codeInput = document.getElementById("codeInput");
const injectBtn = document.getElementById("injectBtn");
const clearBtn = document.getElementById("clearBtn");
const autoSolveBtn = document.getElementById("autoSolveBtn");
const autoLoopBtn = document.getElementById("autoLoopBtn");
const autoSubmitToggle = document.getElementById("autoSubmitToggle");
const titleInput = document.getElementById("titleInput");
const detectedLangEl = document.getElementById("detectedLang");
const settingsBtn = document.getElementById("settingsBtn");
const settingsPanel = document.getElementById("settingsPanel");
const providerSelect = document.getElementById("providerSelect");
const modelSelect = document.getElementById("modelSelect");
const apiKeyInput = document.getElementById("apiKeyInput");
const statusEl = document.getElementById("status");

const SETTINGS_KEY = "puf_llm_settings";
const LOOP_STATE_KEY = "puf_loop_state";

let loopRunning = false;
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

function setBusy(busy) {
  injectBtn.disabled = busy;
  autoSolveBtn.disabled = busy;
}

function renderLoopState(state) {
  if (!state) return;
  loopRunning = Boolean(state.running);

  if (loopRunning) {
    autoLoopBtn.textContent = "Stop";
    autoLoopBtn.className = "btn btn-danger";
    setBusy(true);
    if (state.status) setStatus(state.status);
  } else {
    autoLoopBtn.textContent = "Auto All";
    autoLoopBtn.className = "btn btn-secondary";
    setBusy(false);
    if (state.error) {
      setStatus(state.error, "error");
    } else if (state.status) {
      setStatus(state.status, "success");
    }
  }
}

function toggleSettings(forceOpen) {
  const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : settingsPanel.hidden;
  settingsPanel.hidden = !shouldOpen;
  settingsBtn.classList.toggle("active", shouldOpen);
  if (shouldOpen && !apiKeyInput.value.trim()) {
    apiKeyInput.focus();
  }
}

async function fetchAndPopulateModels() {
  const provider = providerSelect.value;
  const apiKey = apiKeyInput.value.trim();

  if (modelFetchController) {
    modelFetchController.abort();
  }
  modelFetchController = new AbortController();

  modelSelect.innerHTML = '<option value="">Loading models...</option>';
  modelSelect.disabled = true;

  try {
    const result = await fetchAvailableModels(provider, apiKey);
    if (modelFetchController.signal.aborted) return;

    availableModels = result.ok ? result.models : [];

    modelSelect.innerHTML = '<option value="">Auto (best accessible model)</option>';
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
  } catch (err) {
    if (modelFetchController.signal.aborted) return;
    modelSelect.innerHTML = '<option value="">Auto (best accessible model)</option>';
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "Failed to load models";
    opt.disabled = true;
    modelSelect.appendChild(opt);
  } finally {
    if (!modelFetchController.signal.aborted) {
      modelSelect.disabled = false;
    }
  }
}

function restoreModelSelection(savedModel) {
  if (!savedModel) return;
  const exists = Array.from(modelSelect.options).some(opt => opt.value === savedModel);
  if (exists) {
    modelSelect.value = savedModel;
  } else if (savedModel && availableModels.length > 0) {
    const opt = document.createElement("option");
    opt.value = savedModel;
    opt.textContent = `${savedModel} (unavailable)`;
    opt.disabled = true;
    modelSelect.insertBefore(opt, modelSelect.firstChild.nextSibling);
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
      },
    });
  } catch {
    // Ignore storage errors
  }
}

async function loadSettings() {
  try {
    const data = await api.storage.local.get([SETTINGS_KEY, LOOP_STATE_KEY]);
    const saved = data?.[SETTINGS_KEY];
    if (saved) {
      if (saved.provider && PROVIDERS[saved.provider]) {
        providerSelect.value = saved.provider;
      }
      apiKeyInput.value = saved.apiKey || "";
      if (typeof saved.autoSubmit === "boolean") {
        autoSubmitToggle.checked = saved.autoSubmit;
      }
    }
    if (data?.[LOOP_STATE_KEY]?.running) {
      renderLoopState(data[LOOP_STATE_KEY]);
    }
  } catch {
    // Ignore storage errors
  }

  await fetchAndPopulateModels();

  if (data?.[SETTINGS_KEY]?.model) {
    restoreModelSelection(data[SETTINGS_KEY].model);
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

function updateDetectedUI(scan) {
  if (scan?.title && !titleInput.value) {
    titleInput.value = scan.title;
  }

  if (scan?.language) {
    detectedLangEl.textContent = scan.language;
    detectedLangEl.hidden = false;
  } else {
    detectedLangEl.hidden = true;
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
  const text = codeInput.value;
  if (!text) {
    setStatus("Paste some text first.", "error");
    codeInput.focus();
    return;
  }

  setBusy(true);
  setStatus("Injecting...");

  try {
    const tab = await getActiveTab();
    if (!tab?.id) {
      setStatus("No active tab found.", "error");
      return;
    }

    const outcome = await runInMain(tab.id, injectIntoMonaco, [text, getSelectedMode()]);
    if (!outcome) {
      setStatus("Could not run script on this page.", "error");
      return;
    }

    if (outcome.ok) {
      const label = outcome.lines === 1 ? "1 line" : `${outcome.lines} lines`;
      setStatus(`Injected ${label} into Monaco.`, "success");
    } else {
      setStatus(outcome.error || "Injection failed.", "error");
    }
  } catch (err) {
    setStatus(err?.message || "Failed to inject into tab.", "error");
  } finally {
    setBusy(false);
  }
}

async function handleAutoSolve() {
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    toggleSettings(true);
    apiKeyInput.focus();
    setStatus("Enter your API key first.", "error");
    return;
  }

  const provider = providerSelect.value;
  const providerLabel = PROVIDERS[provider]?.label || provider;
  const permPromise = requestProviderPermission(provider);

  setBusy(true);
  setStatus("Checking permissions...");

  try {
    const granted = await permPromise;
    if (!granted) {
      setStatus(`Permission denied for ${providerLabel}.`, "error");
      return;
    }

    setStatus("Scanning page...");
    const tab = await getActiveTab();
    if (!tab?.id) {
      setStatus("No active tab found.", "error");
      return;
    }

    const scan = await runInMain(tab.id, scanPageContext);
    if (!scan?.ok) {
      setStatus(scan?.error || "Could not scan page.", "error");
      return;
    }

    updateDetectedUI(scan);

    if (!scan.hasMonaco) {
      setStatus("Monaco editor not found on this page.", "error");
      return;
    }

    if (!scan.problemText && !titleInput.value.trim()) {
      setStatus("Could not read problem statement from page.", "error");
      return;
    }

    setStatus(`Solving with ${providerLabel}...`);

    const selectedModel = modelSelect.value || undefined;

    const solution = await solveWithLLM({
      provider,
      apiKey,
      model: selectedModel,
      title: titleInput.value.trim() || scan.title,
      language: scan.language,
      starterCode: scan.starterCode,
      problemText: scan.problemText,
    });

    if (!solution.ok) {
      setStatus(solution.error || "LLM failed to generate solution.", "error");
      return;
    }

    codeInput.value = solution.code;

    const injectRes = await runInMain(tab.id, injectIntoMonaco, [solution.code, "replace"]);
    if (!injectRes?.ok) {
      setStatus(injectRes?.error || "Failed to inject solution.", "error");
      return;
    }

    if (autoSubmitToggle.checked) {
      const submitRes = await runInMain(tab.id, clickSubmitButton);
      if (submitRes?.ok) {
        setStatus(`Solved (${solution.model}) & submitted!`, "success");
      } else {
        setStatus(
          `Injected (${solution.model}), but auto-submit failed: ${submitRes?.error}`,
          "error"
        );
      }
    } else {
      setStatus(`Injected ${injectRes.lines} lines (${solution.model}).`, "success");
    }
  } catch (err) {
    setStatus(err?.message || "Auto-solve failed.", "error");
  } finally {
    setBusy(false);
  }
}

async function handleAutoLoop() {
  if (loopRunning) {
    await api.runtime.sendMessage({ type: "STOP_AUTO_LOOP" });
    setStatus("Stopping after current step...");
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

    await api.runtime.sendMessage({
      type: "START_AUTO_LOOP",
      payload: { tabId: tab.id, provider, apiKey, model: selectedModel },
    });
  } catch (err) {
    setStatus(err?.message || "Failed to start auto-solve loop.", "error");
  }
}

async function initPopup() {
  await loadSettings();
  codeInput.focus();
  try {
    const tab = await getActiveTab();
    if (!tab?.id) return;
    const scan = await runInMain(tab.id, scanPageContext);
    if (scan?.ok) {
      updateDetectedUI(scan);
    }
  } catch {
    // Ignore on restricted pages
  }
}

api.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes[LOOP_STATE_KEY]?.newValue) {
    renderLoopState(changes[LOOP_STATE_KEY].newValue);
  }
});

settingsBtn.addEventListener("click", () => toggleSettings());
providerSelect.addEventListener("change", async () => {
  await saveSettings();
  await fetchAndPopulateModels();
});
modelSelect.addEventListener("change", saveSettings);
apiKeyInput.addEventListener("input", async () => {
  await saveSettings();
  await fetchAndPopulateModels();
});
autoSubmitToggle.addEventListener("change", saveSettings);

injectBtn.addEventListener("click", handleInject);
autoSolveBtn.addEventListener("click", handleAutoSolve);
autoLoopBtn.addEventListener("click", handleAutoLoop);

clearBtn.addEventListener("click", () => {
  codeInput.value = "";
  setStatus("");
  codeInput.focus();
});

codeInput.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    handleInject();
  }
});

initPopup();
