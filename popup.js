const api = globalThis.browser ?? globalThis.chrome;

const codeInput = document.getElementById("codeInput");
const injectBtn = document.getElementById("injectBtn");
const clearBtn = document.getElementById("clearBtn");
const statusEl = document.getElementById("status");

function setStatus(message, type = "") {
  statusEl.textContent = message;
  statusEl.className = type ? `status ${type}` : "status";
}

function getSelectedMode() {
  const checked = document.querySelector('input[name="mode"]:checked');
  return checked ? checked.value : "replace";
}

/**
 * Runs inside the page's MAIN world so `window.monaco` is directly accessible.
 */
function injectIntoMonaco(text, mode) {
  try {
    if (typeof window.monaco === "undefined" || !window.monaco?.editor?.getEditors) {
      return { ok: false, error: "Monaco editor not found on this page." };
    }

    const editors = window.monaco.editor.getEditors();
    if (!editors || editors.length === 0) {
      return { ok: false, error: "No active Monaco editor instance found." };
    }

    const editor = editors[0];
    const model = editor.getModel();
    if (!model) {
      return { ok: false, error: "Monaco editor model is not ready." };
    }

    const range =
      mode === "insert"
        ? editor.getSelection() || model.getFullModelRange()
        : model.getFullModelRange();

    editor.pushUndoStop();
    const applied = editor.executeEdits("paste", [
      {
        range,
        text,
      },
    ]);
    editor.pushUndoStop();
    editor.focus();

    if (!applied) {
      return { ok: false, error: "Edit was rejected (editor may be read-only)." };
    }

    return { ok: true, lines: text.split("\n").length };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

async function handleInject() {
  const text = codeInput.value;
  if (!text) {
    setStatus("Paste some text first.", "error");
    codeInput.focus();
    return;
  }

  injectBtn.disabled = true;
  setStatus("Injecting...");

  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      setStatus("No active tab found.", "error");
      return;
    }

    const results = await api.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: injectIntoMonaco,
      args: [text, getSelectedMode()],
    });

    const outcome = results?.[0]?.result;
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
    injectBtn.disabled = false;
  }
}

injectBtn.addEventListener("click", handleInject);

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

codeInput.focus();
