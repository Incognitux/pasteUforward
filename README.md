# pasteUforward

A lightweight Manifest V3 browser extension for **Chrome** and **Firefox** that injects pasted code—or scans the active problem, solves it via an LLM API, injects the generated code into **Monaco** or **CodeMirror 6**, and optionally auto-submits.

## Supported Sites & Editors

- **takeUforward** — Monaco Editor
- **Codetantra** — CodeMirror 6 inside the course iframe
- Other pages using Monaco or CodeMirror 6 editors

Scanning, injection, submission, and next-problem detection are frame-aware so editors inside iframes are handled correctly.

## Features

- **Scan & Solve (background):** Reads the problem title, statement, editor language, and starter-code signature from the page, generates a solution with your selected AI provider, injects it into the editor, and optionally clicks **Submit**. The job runs in the background, so closing the popup does not cancel it. Reopen the popup to see progress, restore generated code, or use **Stop**.
- **Auto All:** Runs a background loop that solves the current problem, injects the solution, submits, and advances to the next problem. Loop state persists across popup close/reopen, and **Stop** immediately cancels in-flight LLM requests. Single solve and Auto All cannot run simultaneously.
- **Language selection:** Detects the target language automatically (including Codetantra file tabs) and remembers manual language choices.
- **Flexible AI providers:** Built-in support for **Cerebras**, **Groq**, **Google Gemini**, **NVIDIA NIM**, **OpenRouter**, and **OpenAI**. In Auto model mode, the extension ranks likely fast/free models, retries alternative candidates when a model is rejected or unavailable, and remembers the last working model.
- **Faster Gemini 3 responses:** Gemini 3 Flash Preview uses minimal reasoning effort, other Gemini 3/4 models use low effort, and stalled requests time out after 60 seconds.
- **Manual Paste & Inject:** Paste code into the popup and inject it with **Replace all** or **At cursor** using `Ctrl+Enter` / `Cmd+Enter`. Monaco undo history is preserved.
- **Local settings:** Provider, model, API key, language, and auto-submit preferences are stored locally with `storage.local` and restored when the popup reopens.
- Works on **Chrome** and **Firefox 142+**.

## Installation

[![Firefox: Get the Addon](https://blog.mozilla.org/addons/files/2015/11/get-the-addon.png)](https://addons.mozilla.org/en-CA/firefox/addon/pasteuforward/)

### Chrome / Chromium / Brave / Edge

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select `dist/chrome` (or the repo root folder)

### Firefox (142+)

1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on...**
3. Select `dist/firefox/manifest.json`

## Usage

### Scan & Solve
1. Open a supported problem page.
2. Click the **pasteUforward** icon in the toolbar.
3. Open Settings, choose a provider and model, and paste your API key (saved locally).
4. Click **Scan & Solve** (uncheck **Auto-submit** if you want to review the code before submitting).
5. The solve continues in the background if the popup closes. Reopen the popup to check progress or click **Stop** to cancel.

### Auto All
1. Open a problem page with an editor.
2. Configure your provider and API key in Settings.
3. Click **Auto All** to solve, inject, submit, and advance through the problem set.
4. Click **Stop** at any time to abort the current request and stop advancing.

### Manual Paste
1. Paste your code (`Ctrl+V`) into the code box.
2. Choose **Replace all** or **At cursor**, then click **Inject** or press `Ctrl+Enter` / `Cmd+Enter`.

## Privacy

Your API key is stored locally in your browser using extension storage (`storage.local`) and is sent only to the AI provider you select. pasteUforward does not collect or transmit usage data.

## Disclaimer

This project is **not affiliated with, endorsed by, or sponsored by takeUforward**, Striver, or Codetantra. Names are used only to describe compatibility.

**Intended use.** pasteUforward is a personal learning and productivity aid. Automating a website may violate its terms of service, so review the platform's terms and use it at your own discretion.

**Third-party services.** Your API key is stored locally and sent only to the provider you select. API usage and any associated costs are yours.

**No warranty.** Provided "as is", without warranty of any kind. LLM-generated solutions may be incorrect, insecure, or inefficient. The authors accept no liability for any damages arising from use.

## License

Licensed under the **GNU General Public License v3.0**. See [LICENSE](LICENSE) for the full text.

Copyright (C) 2026 Incognitux.
