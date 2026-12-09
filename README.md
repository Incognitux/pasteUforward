# pasteUforward

A lightweight Manifest V3 browser extension for **Chrome** and **Firefox** that injects pasted code directly into sites using Monaco Editor (such as TakeUForward) via `monaco.editor.getEditors()[0].executeEdits(...)`.

## Features

- Works on both Chrome and Firefox (MV3 with `activeTab` + `scripting` in `MAIN` world)
- **Replace all** (replaces the full editor model) or **At cursor** (inserts at current selection/cursor)
- Preserves Monaco undo history (`pushUndoStop`)
- `Ctrl+Enter` (or `Cmd+Enter` on macOS) shortcut to inject immediately

## Installation

### Chrome / Chromium / Brave / Edge

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select this folder (`pasteYouForward`)

### Firefox (128+)

1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on...**
3. Select `manifest.json` in this folder

## Usage

1. Open the problem page with the Monaco editor.
2. Click the **pasteUforward** icon in the toolbar.
3. Paste your code (`Ctrl+V`), choose **Replace all** or **At cursor**, and click **Inject** (or press `Ctrl+Enter`).
