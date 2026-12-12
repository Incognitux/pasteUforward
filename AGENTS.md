# AGENTS.md

Instructions and architecture notes for agents working on **pasteUforward**.

## Overview

**pasteUforward** is a Manifest V3 browser extension for **Chrome** and **Firefox** that:
1. Injects pasted code into Monaco Editor (`window.monaco.editor.getEditors()[0].executeEdits`).
2. Scans the active problem page (title, statement, Monaco language, and original editor boilerplate) and solves it using an LLM API (Cerebras, Groq, Google Gemini, OpenRouter, or OpenAI).
3. Auto-submits and advances through problems via **Auto All** (without waiting on judge verification or retrying).

## File Map

- `manifest.json` — MV3 manifest (`activeTab`, `scripting`, `storage`, LLM `host_permissions`, `background.service_worker` as `module`).
- `popup.html` / `popup.css` / `popup.js` — Extension popup UI, API settings (`puf_llm_settings` in `storage.local`), single-problem **Scan & Solve**, **Auto All** / **Stop** controls, and manual **Inject**.
- `background.js` — Background service worker running the **Auto All** loop (`START_AUTO_LOOP` / `STOP_AUTO_LOOP`), persisting live state to `puf_loop_state` in `storage.local`, solving, injecting, submitting, and advancing to the next problem.
- `pageScripts.js` — Self-contained functions serialized into the page's `MAIN` world via `scripting.executeScript`:
  - `scanPageContext()` — Extracts `title`, `problemText` (excluding `.monaco-editor`), `language`, `starterCode`, and `url`.
  - `injectIntoMonaco(text, mode)` — Replaces full model or inserts at cursor with `pushUndoStop()`.
  - `clickSubmitButton()` — Finds and clicks the visible, enabled Submit button.
  - `checkSubmissionState()` — Detects `accepted` (including `Passed N/N` where `N > 0`), `failed` (plus up to 1,500 chars of `errorOutput`), or `pending`.
  - `clickNextButton()` — Finds and clicks the visible, enabled Next problem button/link.
- `solver.js` — OpenAI-compatible LLM client (`solveWithLLM`) and live model auto-fetcher (`fetchAvailableModels`). In **Auto** mode it ranks likely free-tier models first, retries the next candidate when a model is paid-only/out of quota, and caches the working model per provider in `puf_auto_model_cache` for 6 hours.
- `icons/` — 16x16, 48x48, 128x128 PNG icons.

## Rules & Conventions

1. **Bump Version on Every Update:** Always increment `"version"` in `manifest.json` (semver) whenever making changes, then run `./build.sh` so `dist/chrome/` and `dist/firefox/` stay in sync.
2. **Chrome vs. Firefox MV3 Quirks:**
   - **Background script:** Chrome MV3 rejects `background.scripts` and requires `"service_worker": "background.js"`, whereas Firefox MV3 rejects `service_worker` (disabled by default) and requires `"scripts": ["background.js"]`. Keep root `manifest.json` Chrome-compatible and use `./build.sh` to generate `dist/chrome/` and `dist/firefox/`.
   - **Permissions:** Firefox MV3 does not auto-grant `host_permissions` and throws `permissions.request may only be called from a user input handler` after any `await`. Always call `api.permissions.request(...)` synchronously at the start of click handlers before any `await`.
   - **Cross-browser API:** Use `const api = globalThis.browser ?? globalThis.chrome;`.
3. **UI Theme:** Keep cohesive with takeUforward's dark theme (`#111214` background, `#18191d` surface, `#272930` border, `#2f7cf6` blue accent) and tight corner radii (`2px`–`3px`).
4. **MAIN World Functions:** Functions in `pageScripts.js` passed to `scripting.executeScript({ func })` are serialized with `.toString()` — they must remain self-contained with no external closures or imports.

## Verification

Validate `manifest.json` after edits:
```bash
python3 -c 'import json; json.load(open("manifest.json")); print("manifest.json valid")'
```
