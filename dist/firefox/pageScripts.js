/**
 * Self-contained functions serialized into the page's MAIN world via scripting.executeScript.
 */

export function scanPageContext() {
  try {
    const editors = window.monaco?.editor?.getEditors?.() || [];
    const editor = editors[0];
    const model = editor?.getModel?.();
    const language = model?.getLanguageId?.() || "";
    const starterCode = model?.getValue?.() || "";

    const ignoredNames = new Set([
      "takeuforward",
      "tuf",
      "tuf+",
      "striver",
      "home",
      "problems",
      "problem",
      "editorial",
      "submissions",
      "description",
      "practice",
      "tab-1",
    ]);

    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const cleanTitle = (raw) =>
      (raw || "")
        .replace(/\s*[|\-–—]\s*(takeUforward|takeuforward|TUF\+?|Striver).*$/i, "")
        .replace(/^\d+\.\s*/, "")
        .trim();

    let title = "";
    const titleSelectors = [
      "h1",
      '[data-testid*="title" i]',
      '[class*="problem-title" i]',
      '[class*="problemTitle" i]',
      "h2",
    ];

    for (const sel of titleSelectors) {
      const els = document.querySelectorAll(sel);
      for (const el of els) {
        if (!isVisible(el) || el.closest(".monaco-editor")) continue;
        const text = cleanTitle(el.textContent);
        if (text.length >= 3 && text.length <= 120 && !ignoredNames.has(text.toLowerCase())) {
          title = text;
          break;
        }
      }
      if (title) break;
    }

    if (!title) {
      const docTitle = cleanTitle(document.title);
      if (docTitle && !ignoredNames.has(docTitle.toLowerCase())) {
        title = docTitle;
      }
    }

    let problemText = "";
    const stmtSelectors = [
      '[class*="problem-statement" i]',
      '[class*="problemStatement" i]',
      '[class*="description" i]',
      '[data-testid*="description" i]',
      "article",
      "main",
    ];

    const extractCleanText = (root) => {
      if (!root) return "";
      const clone = root.cloneNode(true);
      clone.querySelectorAll(".monaco-editor, script, style, nav, footer").forEach((n) => n.remove());
      return (clone.innerText || clone.textContent || "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    };

    for (const sel of stmtSelectors) {
      const els = document.querySelectorAll(sel);
      for (const el of els) {
        if (!isVisible(el) || el.closest(".monaco-editor")) continue;
        const txt = extractCleanText(el);
        if (txt.length >= 150) {
          problemText = txt;
          break;
        }
      }
      if (problemText) break;
    }

    if (!problemText) {
      problemText = extractCleanText(document.body);
    }

    if (problemText.length > 6000) {
      problemText = problemText.slice(0, 6000);
    }

    return {
      ok: true,
      hasMonaco: Boolean(editor),
      language: language || "cpp",
      title,
      url: window.location.href,
      starterCode,
      problemText,
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

export function injectIntoMonaco(text, mode) {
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
    const applied = editor.executeEdits("paste", [{ range, text }]);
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

export function clickSubmitButton() {
  try {
    const isVisible = (el) => {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const buttons = Array.from(document.querySelectorAll('button, [role="button"]'));
    const exact = buttons.find((btn) => {
      if (!isVisible(btn) || btn.disabled) return false;
      return /^submit(\s+code)?$/i.test((btn.textContent || "").trim());
    });
    const fallback =
      exact ||
      buttons.find((btn) => {
        if (!isVisible(btn) || btn.disabled) return false;
        const txt = (btn.textContent || "").trim();
        return /\bsubmit\b/i.test(txt) && !/submissions/i.test(txt);
      });

    if (!fallback) {
      return { ok: false, error: "Submit button not found or disabled." };
    }

    fallback.click();
    return { ok: true, label: (fallback.textContent || "Submit").trim() };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

export function checkSubmissionState() {
  try {
    const clone = document.body?.cloneNode(true);
    clone?.querySelectorAll(".monaco-editor, script, style").forEach((n) => n.remove());
    const bodyText = (clone?.innerText || document.body?.innerText || "").trim();

    if (
      /\b(accepted|all test\s*cases passed|correct answer|submitted successfully|congratulations|success)\b/i.test(
        bodyText
      )
    ) {
      return { state: "accepted", errorOutput: "" };
    }

    // Require "passed" prefix so page counters (e.g. "1/10 problems") don't trigger false failures
    const passedMatch = bodyText.match(/\bpassed\s+(\d+)\s*\/\s*(\d+)\b/i);
    if (passedMatch && Number(passedMatch[2]) > 0) {
      if (passedMatch[1] === passedMatch[2]) {
        return { state: "accepted", errorOutput: "" };
      }
      const idx = bodyText.search(/\bpassed\s+\d+\s*\/\s*\d+/i);
      const errorOutput = idx >= 0 ? bodyText.slice(idx, idx + 1500).trim() : passedMatch[0];
      return { state: "failed", detail: `Passed ${passedMatch[1]}/${passedMatch[2]}`, errorOutput };
    }

    const failMatch = bodyText.match(
      /\b(wrong answer|compilation error|runtime error|time limit exceeded|memory limit exceeded)\b/i
    );
    if (failMatch) {
      const idx = bodyText.search(
        /\b(wrong answer|compilation error|runtime error|time limit exceeded|memory limit exceeded)\b/i
      );
      const errorOutput = idx >= 0 ? bodyText.slice(idx, idx + 1500).trim() : failMatch[1];
      return { state: "failed", detail: failMatch[1], errorOutput };
    }

    // Check if Submit button is currently disabled/loading
    const submitBtn = Array.from(document.querySelectorAll('button, [role="button"]')).find((btn) =>
      /^submit(\s+code)?$/i.test((btn.textContent || "").trim())
    );
    if (
      (submitBtn && submitBtn.disabled) ||
      /\b(submitting|judging|running)\b/i.test(bodyText)
    ) {
      return { state: "pending", errorOutput: "" };
    }

    return { state: "idle", errorOutput: "" };
  } catch {
    return { state: "idle", errorOutput: "" };
  }
}

export function clickNextButton() {
  try {
    const isVisible = (el) => {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const candidates = Array.from(document.querySelectorAll('button, a, [role="button"]'));
    const nextEl = candidates.find((el) => {
      if (!isVisible(el) || el.disabled || el.getAttribute("aria-disabled") === "true") {
        return false;
      }
      const txt = (el.textContent || "").trim();
      const aria = (el.getAttribute("aria-label") || el.getAttribute("title") || "").trim();
      return (
        /^next(\s+(problem|question))?(\s*[→>›»])?$/i.test(txt) ||
        /\bnext(\s+(problem|question))?\b/i.test(aria)
      );
    });

    if (!nextEl) {
      return { ok: false, error: "Next problem button not found or disabled." };
    }

    nextEl.click();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}
