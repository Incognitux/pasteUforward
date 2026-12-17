# pasteUforward

A lightweight Manifest V3 browser extension for **Chrome** and **Firefox** that injects pasted code—or scans the active problem, solves it via an LLM API (Cerebras, Groq, Google Gemini, OpenRouter, or OpenAI), injects the code into Monaco Editor, and auto-submits.

## Features

- **Scan & Solve (LLM API + Auto-submit):** Reads the problem statement, Monaco language, and exact starter code signature from the page, generates a matching solution using your API key, injects it into Monaco, and clicks **Submit**.
- **Auto All (Full Automation):** Runs a background loop that solves the current problem, submits, waits for the judge, clicks **Next**, and continues until the last problem (or until you click **Stop**).
- **Provider Presets:** Built-in support for **Cerebras**, **Groq**, **Google Gemini**, **OpenRouter**, and **OpenAI** (stored locally via `storage.local`).
- **Manual Paste & Inject:** Paste code (`Ctrl+V`) and inject with **Replace all** or **At cursor** (`Ctrl+Enter` / `Cmd+Enter`).
- Preserves Monaco undo history (`pushUndoStop`).
- Works on both **Chrome** and **Firefox 128+**.

## Installation

[![Firefox: Get the Addon](https://blog.mozilla.org/addons/files/2015/11/get-the-addon.png)](https://addons.mozilla.org/en-CA/firefox/addon/pasteuforward/)

### Chrome / Chromium / Brave / Edge

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select `dist/chrome` (or the repo root folder)

## Development Installation
### Firefox (128+)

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
