# VeilNote — Stealth Glassmorphism AI Meeting & Interview Assistant

VeilNote is a lightweight, standalone Windows desktop app with a translucent obsidian frosted-glass UI that listens to live meetings and interviews, streams real-time multilingual voice transcripts, watches screen context automatically, writes grounded Markdown notes, exports publication-grade PDF/Word reports, and stays **completely invisible during screen sharing**.

## Download (Windows 10 / 11 x64)

Grab the latest standalone build from **[GitHub Releases](https://github.com/KorinChlorine/Veilnote-AI/releases)**:
- **`VeilNote-Setup-1.0.0.exe`** — Standard Windows Installer (Start Menu + Desktop shortcut + uninstaller)
- **`VeilNote-Portable-1.0.0.exe`** — Standalone zero-install portable executable

---

## Core Highlights

### 1. Meeting-Ready Stealth (Invisible During Screen Sharing)
- **Native Windows Capture Exclusion (`WDA_EXCLUDEFROMCAPTURE`)**: Verified at the OS level via `GetWindowDisplayAffinity`, making VeilNote completely invisible in Zoom, Microsoft Teams, Google Meet, Discord, OBS, and screen captures.
- **Ghost Click-Through Mode (`Ctrl+Shift+G`)**, **Panic Hide/Show (`Ctrl+Shift+H`)**, **Hide from Taskbar & Alt+Tab**, **Always on Top**, **Compact Floating HUD** (with live Notes Peek), and **3 Black Glass Transparency Modes** (`Smoke`, `Obsidian`, `Matte`).

### 2. Grounded Anti-Hallucination & Multilingual Note-Taking
- **180+ Language Detection (`franc-min`) + Bilingual Code-Switching**: Natively understands **English, Tagalog / Taglish, Spanish, Japanese, Korean, Chinese, French, German, Hindi, Indonesian, Vietnamese, Arabic**, and mixed meetings — with independent **Spoken Input Language** (`Auto-Detect`) and **Output Notes Language** (`Match Spoken` or live translate to English/any language).
- **Studio Speech Pipeline**: Built-in Web Audio 85Hz high-pass filter, speech dynamics compressor, 32 kbps Opus clarity, 5-second pre-speech silence resets, and STT hallucination filtering (`"Thank you for watching"`, noise loops, etc.).
- **5 Note Structure Templates**: Structured Executive, Interview Q&A Tracker, Cornell Study Notes, Chronological Timeline, and Engineering Tech Spec.
- **Grounded `Note Tools` Suite**: 1-click **Fact-Check & Remove Hallucinations**, **Translate Full Notes**, **Enrich from Transcript**, **Condense to 1-Page Brief**, **Study Flashcards / Q&A**, **Key Terms Glossary**, **Topic Chapter Breaks**, and **Undo History**.

### 3. High · Live Interview Mode (Instant Screen + Real-Time Voice)
- **7-Second Real-Time Voice Transcripts** with **Split Live View** (live scrolling verbatim speech side-by-side with structured Markdown notes).
- **Auto Live Screen Watch**: Silently watches your monitor every 6 seconds — spends **0 tokens** when unchanged, and updates AI context automatically when a new slide, coding prompt, or diagram appears.
- **Instant Live Answer (`Ctrl+Shift+A` / `Answer Now`)**: Combines a fresh stealth screenshot + last 90 seconds of live voice transcript + your **About Me** profile for an instant structured answer (Direct Answer, Key Points, Code/Example, and Smart Follow-Up).

### 4. Ultra-Low-Token BYOK Architecture & Multi-Format Export
- **Bring Your Own Key (Encrypted via Windows DPAPI)**: Supports **Google Gemini** (`gemini-3.5-flash-lite` / `gemini-3.5-flash` with live model fetching and automatic 503 failover), **Groq**, **OpenAI**, **Anthropic Claude**, and **Custom OpenAI-Compatible** endpoints (OpenRouter, Ollama, LM Studio).
- **User-Controlled Unlimited Sessions**: Default `0` (Unlimited) — VeilNote never stops summarizing mid-meeting unless you click Stop, with an optional soft checkpoint reminder up to 2M tokens.
- **Pre-Meeting Goals & Agenda Tracker**, **Action Items (`Tasks`) Board**, **Catch Me Up (`Ctrl+Shift+C`)**, **What to Say Wingman**, **About Me Personalization**, **Meeting Library**, and **Audio Recording Import**.
- **One-Click Exports**: Executive/Compact **PDF** (with optional screenshots & transcript appendix), **Markdown (`.md`)**, **Word (`.doc`)**, **Plain Text (`.txt`)**, and **JSON Backup (`.json`)**.

---

## Global Hotkeys
| Shortcut | Action |
|---|---|
| `Ctrl + Shift + H` | Panic Hide / Show VeilNote |
| `Ctrl + Shift + A` | Instant Answer (Live Screen + Voice) |
| `Ctrl + Shift + S` | Stealth Screenshot Context |
| `Ctrl + Shift + C` | Catch Me Up (Last 2 Minutes) |
| `Ctrl + Shift + P` | Pause / Resume Listening |
| `Ctrl + Shift + G` | Toggle Ghost Click-Through Mode |
| `Ctrl + Shift + M` | Bookmark Important Moment |
| `Ctrl + F` | Search Notes, Tasks & Transcript |
| `Ctrl + /` | Shortcuts & System Readiness Check |

---

## Development & Building from Source

```bash
npm install
npm run start       # Build and launch locally
npm run test        # Run unit test suite
npm run dist:win    # Build Windows Setup .exe & Portable .exe into release/
```
