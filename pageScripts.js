/**
 * Self-contained functions serialized into the page's MAIN world via scripting.executeScript.
 */

export function scanPageContext() {
  try {
    const host = (window.location.hostname || "").toLowerCase();
    const isCodetantra = /(^|\.)codetantra\.com$/.test(host);
    const isTakeUForward = /(^|\.)takeuforward\.org$/.test(host);
    const site = isCodetantra ? "codetantra" : isTakeUForward ? "takeuforward" : "generic";

    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    // --- Editor detection (Monaco + CodeMirror 6) ---
    const monacoEditors = window.monaco?.editor?.getEditors?.() || [];
    const monacoEditor = monacoEditors[0];

    const cmContent = document.querySelector(".cm-content");
    const cmView = cmContent
      ? cmContent.cmView?.rootView?.view || cmContent.cmView?.view || cmContent.cmView || null
      : null;
    const hasCodeMirror = Boolean(
      cmView && typeof cmView.dispatch === "function" && cmView.state?.doc
    );
    const hasMonaco = Boolean(monacoEditor);

    let editorType = "";
    if (isCodetantra) {
      editorType = hasCodeMirror ? "codemirror" : hasMonaco ? "monaco" : "";
    } else if (isTakeUForward) {
      editorType = hasMonaco ? "monaco" : hasCodeMirror ? "codemirror" : "";
    } else {
      editorType = hasMonaco ? "monaco" : hasCodeMirror ? "codemirror" : "";
    }

    let language = "";
    let starterCode = "";
    if (editorType === "monaco") {
      const model = monacoEditor?.getModel?.();
      language = model?.getLanguageId?.() || "";
      starterCode = model?.getValue?.() || "";
    } else if (editorType === "codemirror") {
      try {
        starterCode = cmView.state.doc.toString?.() || "";
      } catch {
        starterCode = "";
      }
      // CodeMirror 6 doesn't expose a simple language-id getter from the view,
      // so read it from the page's language selectors/UI below.
    }

    const normalizeLang = (raw) => {
      const s = (raw || "").trim().toLowerCase();
      if (!s || s.length > 40) return "";
      if (/c\+\+|cpp|g\+\+/.test(s)) return "cpp";
      if (/javascript|node\.?js|\bjs\b/.test(s)) return "javascript";
      if (/typescript|\bts\b/.test(s)) return "typescript";
      if (/c#|csharp|\.net/.test(s)) return "csharp";
      if (/python|py\b/.test(s)) return "python";
      if (/\bjava\b/.test(s)) return "java";
      if (/rust|\brs\b/.test(s)) return "rust";
      if (/golang|\bgo\b/.test(s)) return "go";
      if (/(^|[^a-z])c([^a-z+#]|$)/.test(s)) return "c";
      return "";
    };

    if (!language && isCodetantra) {
      // Codetantra shows the active file tab with an extension, e.g. "CTC14766.c".
      const extMap = {
        c: "c",
        cpp: "cpp",
        cc: "cpp",
        cxx: "cpp",
        java: "java",
        py: "python",
        js: "javascript",
        ts: "typescript",
        cs: "csharp",
      };
      for (const el of document.querySelectorAll('button, [role="tab"], [role="button"]')) {
        if (!isVisible(el) || el.closest(".cm-editor, .modal")) continue;
        const txt = (el.innerText || "").trim();
        if (!txt || txt.length > 60) continue;
        const m = txt.match(/^[A-Za-z0-9_.-]+\.([A-Za-z0-9]+)$/);
        if (m) {
          const lang = extMap[m[1].toLowerCase()];
          if (lang) {
            language = lang;
            break;
          }
        }
      }
    }

    if (!language) {
      const langEls = document.querySelectorAll(
        'select, [role="combobox"], [class*="lang" i], [id*="lang" i], [data-testid*="lang" i], [aria-label*="lang" i]'
      );
      for (const el of langEls) {
        if (!isVisible(el)) continue;
        let raw = "";
        if (el.tagName === "SELECT") {
          raw = el.value || el.selectedOptions?.[0]?.textContent || "";
        } else {
          raw = (el.innerText || el.textContent || "").trim();
        }
        const n = normalizeLang(raw);
        if (n) {
          language = n;
          break;
        }
      }
    }

    if (!language && starterCode) {
      if (/#include\s*<|using\s+namespace\s+std|std::|int\s+main\s*\(/.test(starterCode)) {
        language = "cpp";
      } else if (/import\s+java\.|public\s+class\b|System\.out\.print/.test(starterCode)) {
        language = "java";
      } else if (/^\s*(def\s+\w+\s*\(|import\s+\w+|from\s+\w+\s+import)/m.test(starterCode)) {
        language = "python";
      } else if (/\bfunction\s+\w+\s*\(|=>|console\.log\(/.test(starterCode)) {
        language = "javascript";
      } else if (/^\s*#include\s*<stdio\.h>|^\s*int\s+main\s*\(/m.test(starterCode)) {
        language = "c";
      }
    }

    // --- Title detection ---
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
      "codetantra",
      "code tantra",
    ]);

    const cleanTitle = (raw) =>
      (raw || "")
        .replace(/\s*[|\-–—]\s*(takeUforward|takeuforward|TUF\+?|Striver|CodeTantra).*$/i, "")
        .replace(/^\d+(?:\.\d+)*\.?\s+/, "")
        .trim();

    let title = "";

    // Codetantra: question title lives in the runner header button (numbered
    // like "3.1.5. Longest Binary Subarray After K Flips"), while modal/sidebar
    // headings are unreliable.
    if (isCodetantra) {
      const isTitleBtn = (el) => {
        if (!isVisible(el) || el.closest(".monaco-editor, .cm-editor, .modal")) return false;
        const txt = (el.innerText || "").replace(/\s+/g, " ").trim();
        if (txt.length < 3 || txt.length > 140) return false;
        const cls = typeof el.className === "string" ? el.className : "";
        if (/w-full inline-block/.test(cls)) return false; // sidebar entry
        return (
          /^\d+(?:\.\d+)+\.?\s+\S/.test(txt) ||
          (/text-ellipsis/.test(cls) && /font-semibold/.test(cls))
        );
      };
      const el = [...document.querySelectorAll("button, h1, h2, h3, [role=\"heading\"]")].find(
        isTitleBtn
      );
      if (el) {
        const cleaned = cleanTitle(el.textContent);
        if (cleaned && !ignoredNames.has(cleaned.toLowerCase())) title = cleaned;
      }
    }

    const titleSelectors = [
      "h1",
      '[data-testid*="title" i]',
      '[class*="problem-title" i]',
      '[class*="problemTitle" i]',
      '[class*="question-title" i]',
      '[class*="questionTitle" i]',
      "h2",
      "h3",
    ];

    if (!title) {
      for (const sel of titleSelectors) {
        const els = document.querySelectorAll(sel);
        for (const el of els) {
          if (!isVisible(el) || el.closest(".monaco-editor, .cm-editor, .modal")) continue;
          const text = cleanTitle(el.textContent);
          if (text.length >= 3 && text.length <= 120 && !ignoredNames.has(text.toLowerCase())) {
            title = text;
            break;
          }
        }
        if (title) break;
      }
    }

    if (!title) {
      const docTitle = cleanTitle(document.title);
      if (docTitle && !ignoredNames.has(docTitle.toLowerCase())) {
        title = docTitle;
      }
    }

    // --- Problem statement detection ---
    let problemText = "";
    const stmtSelectors = [
      '[class*="lqrunner-question-text" i]',
      '[class*="lqrunner-question-content" i]',
      '[class*="problem-statement" i]',
      '[class*="problemStatement" i]',
      '[class*="question-statement" i]',
      '[class*="questionStatement" i]',
      '[class*="statement" i]',
      '[class*="description" i]',
      '[data-testid*="description" i]',
      '[class*="question" i]',
      '[id*="question" i]',
      '[class*="problem" i]',
      '[id*="problem" i]',
      "article",
      "main",
    ];

    const extractCleanText = (root) => {
      if (!root) return "";
      const clone = root.cloneNode(true);
      clone
        .querySelectorAll(
          ".monaco-editor, .cm-editor, .cm-content, script, style, nav, footer, textarea"
        )
        .forEach((n) => n.remove());
      return (clone.innerText || clone.textContent || "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    };

    // Pick the most substantial visible candidate rather than the first tiny match.
    let bestScore = 0;
    if (!problemText) {
      for (const sel of stmtSelectors) {
        const els = document.querySelectorAll(sel);
        for (const el of els) {
          if (!isVisible(el) || el.closest(".monaco-editor, .cm-editor, .modal")) continue;
          const txt = extractCleanText(el);
          if (txt.length < 150) continue;
          const score = Math.min(txt.length, 6000);
          if (score > bestScore) {
            bestScore = score;
            problemText = txt;
          }
        }
        // Prefer statement-specific containers when found; stop before broad fallbacks.
        if (problemText && sel !== "article" && sel !== "main") break;
      }
    }

    if (!problemText) {
      problemText = extractCleanText(document.body);
    }

    if (problemText.length > 6000) {
      problemText = problemText.slice(0, 6000);
    }

    const hasEditor = Boolean(editorType);

    return {
      ok: true,
      site,
      editorType,
      hasEditor,
      hasMonaco,
      hasCodeMirror,
      language: language || scan.language || "",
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
    const host = (window.location.hostname || "").toLowerCase();
    const isCodetantra = /(^|\.)codetantra\.com$/.test(host);

    const injectMonaco = () => {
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

      return { ok: true, lines: text.split("\n").length, editor: "monaco" };
    };

    const injectCodeMirror = () => {
      const el = document.querySelector(".cm-content");
      if (!el) {
        return { ok: false, error: "CodeMirror editor not found on this page." };
      }

      const view = el.cmView?.rootView?.view || el.cmView?.view || el.cmView;
      if (!view || typeof view.dispatch !== "function" || !view.state?.doc) {
        return { ok: false, error: "CodeMirror editor view is not ready." };
      }

      const docLength = view.state.doc.length;
      let from = 0;
      let to = docLength;

      if (mode === "insert") {
        const sel = view.state.selection?.main;
        if (sel) {
          from = Math.min(sel.from, sel.to);
          to = Math.max(sel.from, sel.to);
        } else {
          from = docLength;
          to = docLength;
        }
      }

      view.dispatch({
        changes: { from, to, insert: text },
      });

      if (typeof view.focus === "function") {
        view.focus();
      }

      return { ok: true, lines: text.split("\n").length, editor: "codemirror" };
    };

    const hasMonaco = Boolean(window.monaco?.editor?.getEditors?.()?.length);
    const hasCodeMirror = Boolean(document.querySelector(".cm-content"));

    if (isCodetantra) {
      if (hasCodeMirror) return injectCodeMirror();
      if (hasMonaco) return injectMonaco();
    }

    if (hasMonaco) return injectMonaco();
    if (hasCodeMirror) return injectCodeMirror();

    return {
      ok: false,
      error: "No supported code editor (Monaco/CodeMirror) found on this page.",
    };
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

    const isCodetantra = /(^|\.)codetantra\.com$/.test(
      (window.location.hostname || "").toLowerCase()
    );

    const buttons = Array.from(document.querySelectorAll('button, [role="button"]'));
    const isUsable = (btn) => {
      if (!isVisible(btn) || btn.disabled || btn.getAttribute("aria-disabled") === "true") {
        return false;
      }
      if (btn.id === "submitSnippet") return false;
      if (btn.closest('.modal, dialog:not([open])')) return false;
      return true;
    };

    const exact = buttons.find((btn) => {
      if (!isUsable(btn)) return false;
      return /^submit(\s+(code|answer|solution))?$/i.test((btn.textContent || "").trim());
    });
    const codetantraSubmit = isCodetantra
      ? buttons.find((btn) => {
          if (!isUsable(btn)) return false;
          const txt = (btn.textContent || "").trim();
          const cls = typeof btn.className === "string" ? btn.className : "";
          return /^submit$/i.test(txt) && /\bno-animation\b|\bbtn-xs\b/.test(cls);
        })
      : null;
    const fallback =
      codetantraSubmit ||
      exact ||
      buttons.find((btn) => {
        if (!isUsable(btn)) return false;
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
    clone
      ?.querySelectorAll(".monaco-editor, .cm-editor, script, style")
      .forEach((n) => n.remove());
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
      /^submit(\s+(code|answer|solution))?$/i.test((btn.textContent || "").trim())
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
      if (
        !isVisible(el) ||
        el.disabled ||
        el.getAttribute("aria-disabled") === "true" ||
        el.closest('.modal, dialog:not([open])')
      ) {
        return false;
      }
      const txt = (el.textContent || "").trim();
      const aria = (el.getAttribute("aria-label") || el.getAttribute("title") || "").trim();
      return (
        /^next(\s+(problem|question|challenge))?(\s*[→>›»])?$/i.test(txt) ||
        /\bnext(\s+(problem|question|challenge))?\b/i.test(aria)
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
