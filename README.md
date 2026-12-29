# VeilNote — Stealth Glassmorphism AI Meeting Assistant

VeilNote is a lightweight, meeting-ready Windows desktop app with a modern frosted-glass UI that listens to live meetings and recordings, extracts important points into clean Markdown, exports styled PDF reports, captures invisible screen context, and stays **completely hidden from screen sharing**.

## Key Features

### 1. Meeting-Ready Stealth (Invisible During Screen Sharing)
- **Windows Capture Exclusion (`WDA_EXCLUDEFROMCAPTURE`)**: Enforced on startup and verified at the OS level via `GetWindowDisplayAffinity` so VeilNote is invisible in Zoom, Microsoft Teams, Google Meet, Discord, OBS, and screen recordings.
- **Hide from Taskbar & Alt+Tab**: Optional stealth taskbar mode accessible via system tray or `Ctrl+Shift+H`.
- **Ghost Click-Through Mode (`Ctrl+Shift+G`)**: Interact with windows right behind VeilNote without moving it.
- **Compact Floating HUD Mode**: Shrinks the interface into a translucent capsule pill bar floating unobtrusively at the top of your screen.
- **Live Glass Opacity Slider** & **Always-on-Top Pin**.

### 2. Ultra-Low-Token AI Architecture
- **Real-Time Voice Activity Detection (VAD)**: Monitors human speech frequency bands (250Hz–3600Hz) locally; silent windows are dropped completely (**0 tokens spent**).
- **16 kbps Opus Audio Compression**: Sends ultra-compact mono speech batches only when speech occurs and endpoints naturally.
- **Single-Pass Gemini Native Audio** (or **Groq Whisper Turbo + Local Filler Compression + Importance Gate**): Strips fillers (`um`, `uh`, `you know`, stutters) and skips low-information small talk before calling your LLM.
- **O(1) Rolling Context Digest**: Never re-sends the full meeting transcript — keeps context capped at ~95–150 words so a 2-hour meeting costs nearly the same per chunk as minute 1.
- **Compact JSON Delta Schema & Vision Optimization**: Downscales screenshots (`960px` JPEG) with perceptual hash deduplication so unchanged slides cost **0 tokens**.
- **Live Token Efficiency Dashboard**: Real-time input/output token count, estimated % saved, USD cost tracker, and optional session budget cap.

### 3. Multi-Provider Encrypted API Key Vault
- Supports **Google Gemini** (`gemini-3.5-flash-lite`, `gemini-3.5-flash`), **Groq** (`whisper-large-v3-turbo` + Llama), **OpenAI** (`gpt-4.1-nano`, `gpt-4o-mini`, Whisper), **Anthropic Claude**, and **Custom OpenAI-Compatible** endpoints (OpenRouter, Ollama, LM Studio).
- Keys are encrypted locally at rest via Windows DPAPI (`safeStorage`).

### 4. Visual Screen Context, Copilot & PDF Export
- **Snap Screen (`Ctrl+Shift+S`)**: Invisibly captures your active monitor or chosen window (excluding VeilNote itself), extracts slide/chart/code takeaways, and injects them directly into your live Markdown notes and rolling AI context.
- **Live Meeting Copilot**: Ask questions about what was discussed or shown on screen using compact context.
- **Live Markdown + Interactive Checkboxes + Vector PDF Export**: Generates clean, light-themed, publication-ready PDFs with headers, metadata, formatted checklists, and optional embedded screenshots.
- **Audio Recording & File Import**: Records full meetings locally for replay, and lets you import existing `.mp3/.wav/.m4a/.webm` recordings for instant Markdown summarization.

## Quick Start

```bash
npm install
npm run start
```

Or double-click **`Launch VeilNote.bat`** after building.

## Global Hotkeys
- `Ctrl + Shift + H` — Panic Hide / Show VeilNote
- `Ctrl + Shift + S` — Stealth Screenshot Context
- `Ctrl + Shift + P` — Pause / Resume Listening
- `Ctrl + Shift + G` — Toggle Ghost Click-Through Mode
- `Ctrl + Shift + M` — Bookmark Current Moment
