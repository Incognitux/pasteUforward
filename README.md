# pasteUforward

A lightweight Manifest V3 browser extension for **Chrome** and **Firefox** that injects pasted code—or scans the active problem, solves it via an LLM API (Cerebras, Groq, Google Gemini, OpenRouter, or OpenAI), injects the code into Monaco Editor, and auto-submits.

## Features

- **Scan & Solve (LLM API + Auto-submit):** Reads the problem statement, Monaco language, and exact starter code signature from the page, generates a matching solution using your API key, injects it into Monaco, and clicks **Submit**.
- **Auto All (Full Automation):** Runs a background loop that solves the current problem, submits, waits for the judge, clicks **Next**, and continues until the last problem (or until you click **Stop**).
- **Provider Presets:** Built-in support for **Cerebras**, **Groq**, **Google Gemini**, **OpenRouter**, and **OpenAI** (stored locally via `storage.local`).
- **Manual Paste & Inject:** Paste code (`Ctrl+V`) and inject with **Replace all** or **At cursor** (`Ctrl+Enter` / `Cmd+Enter`).
- Preserves Monaco undo history (`pushUndoStop`).
- Works on both **Chrome** and **Firefox 142+**.

## Installation

[![Firefox: Get the Addon](https://blog.mozilla.org/addons/files/2015/11/get-the-addon.png)](https://addons.mozilla.org/en-CA/firefox/addon/pasteuforward/)

### Chrome / Chromium / Brave / Edge

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select `dist/chrome` (or the repo root folder)

## Development Installation
### Firefox (142+)

1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on...**
3. Select `dist/firefox/manifest.json`

## Usage

### Auto-Solve
1. Open a problem page with the Monaco editor.
2. Click the **pasteUforward** icon in the toolbar.
3. Click **API Key**, select your provider (e.g. **Cerebras** or **Groq**), and paste your key (saved locally).
4. Click **Scan & Solve** (uncheck **Auto-submit** if you want to review the code before submitting).

### Manual Paste
1. Paste your code (`Ctrl+V`) into the text box.
2. Choose **Replace all** or **At cursor**, and click **Inject** (or press `Ctrl+Enter`).

## Disclaimer

This project is **not affiliated with, endorsed by, or sponsored by takeUforward** (or Striver). The name is used only to describe compatibility.

**Intended use.** pasteUforward is a personal learning and productivity aid. Automating a website may violate its terms of service, so review the platform's terms and use it at your own discretion.

**Third-party services.** Your API key is stored locally in your browser (`storage.local`) and sent only to the provider you select. API usage and any associated costs are yours.

**No warranty.** Provided "as is", without warranty of any kind. LLM-generated solutions may be incorrect, insecure, or inefficient. The authors accept no liability for any damages arising from use.

## License

Licensed under the **GNU General Public License v3.0**. See [LICENSE](LICENSE) for the full text.

Copyright (C) 2026 Incognitux.
