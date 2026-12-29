import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  safeStorage,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { marked } from 'marked';
import type {
  AppSettings,
  DisplaySource,
  ExportPdfOptions,
  HotkeyAction,
  MeetingMode,
  MeetingSession,
  ProviderId,
  ScreenshotEntry,
  StealthSettings,
  StealthStatus,
} from '../shared/types';
import { buildPrintablePdfHtml } from '../shared/markdownBuilder';
import {
  deleteMeetingSession,
  getApiKeyStatusMap,
  getDataRoot,
  getScreenshotsDir,
  listMeetingSummaries,
  loadMeetingSession,
  loadSettings,
  saveMeetingAudioFile,
  saveMeetingSession,
  saveSettings,
  setApiKey,
} from './storage';
import {
  analyzeScreenshotWithAi,
  askCopilotWithAi,
  auditNotesAgainstTranscriptWithAi,
  catchUpRecentWithAi,
  finalizeMeetingNotesWithAi,
  generateFollowUpWithAi,
  generateSmartTitleWithAi,
  instantInterviewAnswerWithAi,
  listGeminiModels,
  processAudioChunkWithAi,
  processTextDeltaWithAi,
  refineNotesWithAi,
  suggestSmartRepliesWithAi,
  summarizeImportedAudioFile,
  testProviderConnection,
  translateNotesWithAi,
} from './aiService';
import {
  getWindowsBuildNumber,
  supportsWdaExcludeFromCapture,
  verifyWindowsDisplayAffinity,
} from './stealthWin';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let currentSettings: AppSettings;
let normalBounds: Electron.Rectangle | null = null;
let isExpandedMax = false;
let preMaxBounds: Electron.Rectangle | null = null;
let isHiddenByPanic = false;
let registeredHotkeys: string[] = [];

const COMPACT_HUD_WIDTH = 580;
const COMPACT_HUD_HEIGHT = 74;
const COMPACT_HUD_PEEK_HEIGHT = 278;

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(__dirname, '../build/icon.ico'),
    path.join(__dirname, '../build/icon.png'),
    path.join(process.resourcesPath || '', 'icon.ico'),
    path.join(process.resourcesPath || '', 'icon.png'),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return undefined;
}

function createTrayIcon() {
  const iconPath = resolveAppIconPath();
  if (iconPath) {
    const img = nativeImage.createFromPath(iconPath);
    if (!img.isEmpty()) return img.resize({ width: 16, height: 16 });
  }
  // Fallback minimalist monochrome frosted-white 16x16 tray icon
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect x="2" y="2" width="28" height="28" rx="9" fill="#0b0b0e" stroke="#ffffff" stroke-width="2.2"/>
    <path d="M10 11 L16 22 L22 11" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
  return nativeImage
    .createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`)
    .resize({ width: 16, height: 16 });
}

function getStealthStatus(): StealthStatus {
  const s = currentSettings.stealth;
  return {
    contentProtection: s.contentProtection,
    supportedWdaExclude: supportsWdaExcludeFromCapture(),
    osBuild: getWindowsBuildNumber(),
    platform: process.platform,
    skipTaskbar: s.skipTaskbar,
    alwaysOnTop: s.alwaysOnTop,
    opacity: s.opacity,
    clickThrough: s.clickThrough,
    compactHud: s.compactHud,
    hudPeekNotes: s.hudPeekNotes ?? false,
    frostStyle: s.frostStyle ?? 'alabaster',
    hidden: isHiddenByPanic,
    hotkeysRegistered: registeredHotkeys,
  };
}

function broadcastStealthStatus() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('stealth:changed', getStealthStatus());
  }
}

function enforceStealthOnWindow(win: BrowserWindow, stealth: StealthSettings) {
  // 1. Core Meeting-Ready Screen-Share Invisibility (WDA_EXCLUDEFROMCAPTURE on Win10 2004+ / Win11)
  win.setContentProtection(stealth.contentProtection);

  // 2. Taskbar / Alt+Tab visibility
  win.setSkipTaskbar(stealth.skipTaskbar);

  // 3. Always on top (screen-saver level stays cleanly above meeting apps)
  if (stealth.alwaysOnTop) {
    win.setAlwaysOnTop(true, 'screen-saver');
  } else {
    win.setAlwaysOnTop(false);
  }

  // 4. Opacity (clamped safely so window never vanishes accidentally)
  const safeOpacity = Math.min(1, Math.max(0.3, stealth.opacity));
  win.setOpacity(safeOpacity);

  // 5. Ghost click-through mode
  win.setIgnoreMouseEvents(stealth.clickThrough, { forward: true });

  // 6. Visible across workspaces/virtual desktops
  try {
    win.setVisibleOnAllWorkspaces(stealth.alwaysOnTop, { visibleOnFullScreen: true });
  } catch {
    // not supported on all Windows builds
  }
}

function applyCompactHudMode(win: BrowserWindow, compact: boolean, peekNotes = false) {
  if (compact) {
    if (win.isMaximized()) {
      win.unmaximize();
    }
    if (isExpandedMax) {
      isExpandedMax = false;
    }
    if (!normalBounds) {
      normalBounds = win.getBounds();
    }
    const curBounds = win.getBounds();
    const display = screen.getDisplayMatching(curBounds);
    const targetH = peekNotes ? COMPACT_HUD_PEEK_HEIGHT : COMPACT_HUD_HEIGHT;
    const x =
      curBounds.width <= COMPACT_HUD_WIDTH + 40
        ? curBounds.x
        : Math.round(display.workArea.x + (display.workArea.width - COMPACT_HUD_WIDTH) / 2);
    const y =
      curBounds.width <= COMPACT_HUD_WIDTH + 40 ? curBounds.y : display.workArea.y + 18;
    win.setMinimumSize(460, 68);
    win.setBounds({ x, y, width: COMPACT_HUD_WIDTH, height: targetH }, false);
  } else {
    win.setMinimumSize(820, 560);
    if (normalBounds) {
      win.setBounds(normalBounds, false);
      normalBounds = null;
    } else {
      win.setBounds({ x: 120, y: 80, width: 1180, height: 760 }, false);
    }
  }
}

function updateStealthSettings(patch: Partial<StealthSettings>): StealthStatus {
  const prevCompact = currentSettings.stealth.compactHud;
  const prevPeek = currentSettings.stealth.hudPeekNotes;
  currentSettings = {
    ...currentSettings,
    stealth: {
      ...currentSettings.stealth,
      ...patch,
    },
  };
  saveSettings(currentSettings);

  if (mainWindow && !mainWindow.isDestroyed()) {
    const compactChanged = patch.compactHud !== undefined && patch.compactHud !== prevCompact;
    const peekChanged =
      currentSettings.stealth.compactHud &&
      patch.hudPeekNotes !== undefined &&
      patch.hudPeekNotes !== prevPeek;
    if (compactChanged || peekChanged) {
      applyCompactHudMode(
        mainWindow,
        currentSettings.stealth.compactHud,
        currentSettings.stealth.hudPeekNotes
      );
    }
    enforceStealthOnWindow(mainWindow, currentSettings.stealth);
  }
  broadcastStealthStatus();
  rebuildTrayMenu();
  return getStealthStatus();
}

function togglePanicHide() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible()) {
    isHiddenByPanic = true;
    mainWindow.hide();
  } else {
    isHiddenByPanic = false;
    mainWindow.show();
    enforceStealthOnWindow(mainWindow, currentSettings.stealth);
    mainWindow.focus();
  }
  broadcastStealthStatus();
  rebuildTrayMenu();
}

function sendHotkeyAction(action: HotkeyAction) {
  if (action === 'toggle-hide') {
    togglePanicHide();
    return;
  }
  if (action === 'toggle-ghost') {
    updateStealthSettings({ clickThrough: !currentSettings.stealth.clickThrough });
    return;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('hotkey:action', action);
  }
}

function registerGlobalHotkeys() {
  globalShortcut.unregisterAll();
  registeredHotkeys = [];

  const bindings: Array<{ accelerator: string; action: HotkeyAction; label: string }> = [
    { accelerator: 'CommandOrControl+Shift+H', action: 'toggle-hide', label: 'Ctrl+Shift+H: Hide/Show' },
    { accelerator: 'CommandOrControl+Shift+S', action: 'capture-screenshot', label: 'Ctrl+Shift+S: Screenshot Context' },
    { accelerator: 'CommandOrControl+Shift+A', action: 'instant-answer', label: 'Ctrl+Shift+A: Instant Screen + Voice Answer' },
    { accelerator: 'CommandOrControl+Shift+P', action: 'toggle-pause', label: 'Ctrl+Shift+P: Pause/Resume' },
    { accelerator: 'CommandOrControl+Shift+G', action: 'toggle-ghost', label: 'Ctrl+Shift+G: Click-Through Ghost' },
    { accelerator: 'CommandOrControl+Shift+M', action: 'add-bookmark', label: 'Ctrl+Shift+M: Bookmark Moment' },
    { accelerator: 'CommandOrControl+Shift+C', action: 'catch-up', label: 'Ctrl+Shift+C: Catch Me Up' },
  ];

  for (const b of bindings) {
    try {
      const ok = globalShortcut.register(b.accelerator, () => sendHotkeyAction(b.action));
      if (ok) registeredHotkeys.push(b.label);
    } catch {
      // ignore shortcut collision
    }
  }
}

function rebuildTrayMenu() {
  if (!tray) return;
  const s = currentSettings.stealth;
  const menu = Menu.buildFromTemplate([
    {
      label: isHiddenByPanic ? 'Show VeilNote (Ctrl+Shift+H)' : 'Hide VeilNote (Ctrl+Shift+H)',
      click: () => togglePanicHide(),
    },
    { type: 'separator' },
    {
      label: `Screen-Share Stealth: ${s.contentProtection ? 'ON (Invisible)' : 'OFF'}`,
      type: 'checkbox',
      checked: s.contentProtection,
      click: () => updateStealthSettings({ contentProtection: !s.contentProtection }),
    },
    {
      label: 'Compact Floating HUD Mode',
      type: 'checkbox',
      checked: s.compactHud,
      click: () => updateStealthSettings({ compactHud: !s.compactHud }),
    },
    {
      label: 'Ghost Click-Through (Ctrl+Shift+G)',
      type: 'checkbox',
      checked: s.clickThrough,
      click: () => updateStealthSettings({ clickThrough: !s.clickThrough }),
    },
    {
      label: 'Hide from Taskbar',
      type: 'checkbox',
      checked: s.skipTaskbar,
      click: () => updateStealthSettings({ skipTaskbar: !s.skipTaskbar }),
    },
    { type: 'separator' },
    {
      label: 'Capture Screen Context (Ctrl+Shift+S)',
      click: () => sendHotkeyAction('capture-screenshot'),
    },
    { type: 'separator' },
    {
      label: 'Quit VeilNote',
      click: () => app.quit(),
    },
  ]);
  tray.setContextMenu(menu);
}

function createMainWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const width = Math.min(1220, workArea.width - 80);
  const height = Math.min(780, workArea.height - 80);

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 820,
    minHeight: 560,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: true,
    show: false,
    title: 'VeilNote',
    icon: resolveAppIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false, // Keep VAD & live meeting audio running smoothly in background!
    },
  });

  // Immediately enforce stealth protection BEFORE showing the window so it never flashes in a screen share!
  enforceStealthOnWindow(mainWindow, currentSettings.stealth);

  // Re-enforce on show/restore/focus (defensive against OS display/RDP changes)
  mainWindow.on('show', () => {
    if (mainWindow) enforceStealthOnWindow(mainWindow, currentSettings.stealth);
  });
  mainWindow.on('restore', () => {
    if (mainWindow) enforceStealthOnWindow(mainWindow, currentSettings.stealth);
  });
  mainWindow.on('ready-to-show', () => {
    if (!mainWindow) return;
    enforceStealthOnWindow(mainWindow, currentSettings.stealth);
    if (currentSettings.stealth.compactHud) {
      applyCompactHudMode(mainWindow, true);
    }
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Allow native Windows WASAPI system audio loopback via getDisplayMedia() with zero driver install
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      if (sources.length > 0) {
        callback({ video: sources[0], audio: 'loopback' });
      } else {
        callback({});
      }
    } catch (err) {
      console.error('[VeilNote] Display media request error:', err);
      callback({});
    }
  });

  // Grant microphone & display-capture permissions smoothly
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    const allowed = ['media', 'audioCapture', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write'];
    callback(allowed.includes(permission));
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

function setupIpcHandlers() {
  // Stealth & Window Controls
  ipcMain.handle('stealth:get-status', () => getStealthStatus());
  ipcMain.handle('stealth:update', (_e, patch: Partial<StealthSettings>) =>
    updateStealthSettings(patch)
  );
  ipcMain.handle('stealth:verify', async () => {
    if (!mainWindow) {
      return {
        protected: false,
        wdaAffinity: 0,
        osBuild: getWindowsBuildNumber(),
        message: 'Window not available.',
      };
    }
    return verifyWindowsDisplayAffinity(mainWindow);
  });

  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('window:maximize-toggle', () => {
    if (!mainWindow) return;
    if (currentSettings.stealth.compactHud) {
      updateStealthSettings({ compactHud: false });
      return;
    }
    if (isExpandedMax && preMaxBounds) {
      mainWindow.setBounds(preMaxBounds, true);
      isExpandedMax = false;
      preMaxBounds = null;
    } else {
      preMaxBounds = mainWindow.getBounds();
      const { workArea } = screen.getDisplayMatching(preMaxBounds);
      mainWindow.setBounds(
        {
          x: workArea.x + 8,
          y: workArea.y + 8,
          width: workArea.width - 16,
          height: workArea.height - 16,
        },
        true
      );
      isExpandedMax = true;
    }
  });

  ipcMain.handle('window:close', () => {
    app.quit();
  });

  // Settings & API Keys
  ipcMain.handle('settings:get', () => currentSettings);
  ipcMain.handle('settings:save', (_e, next: AppSettings) => {
    currentSettings = saveSettings(next);
    if (mainWindow && !mainWindow.isDestroyed()) {
      enforceStealthOnWindow(mainWindow, currentSettings.stealth);
    }
    broadcastStealthStatus();
    return currentSettings;
  });

  ipcMain.handle('keys:status', () => getApiKeyStatusMap());
  ipcMain.handle('keys:set', (_e, { provider, key }: { provider: ProviderId; key: string }) =>
    setApiKey(provider, key)
  );
  ipcMain.handle(
    'ai:test-connection',
    (_e, { provider, model }: { provider: ProviderId; model?: string }) =>
      testProviderConnection(currentSettings, provider, model)
  );
  ipcMain.handle('ai:list-gemini-models', () => listGeminiModels());

  // Screen Sources & Stealth Screenshot Context
  ipcMain.handle('screen:list-sources', async (): Promise<DisplaySource[]> => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 280, height: 160 },
      fetchWindowIcons: false,
    });

    return sources
      .filter((s) => s.name && s.name !== 'VeilNote')
      .slice(0, 14)
      .map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.id.startsWith('screen:') ? 'screen' : 'window',
        thumbnailDataUrl: s.thumbnail.toDataURL(),
      }));
  });

  ipcMain.handle(
    'screen:capture',
    async (
      _e,
      options: {
        meetingId: string;
        sourceId?: string;
        promptHint?: string;
        rollingDigest: string;
        elapsedSec: number;
        mode: MeetingMode;
        lastHash?: string;
      }
    ) => {
      try {
        // Ensure stealth protection is strictly active before capturing so VeilNote NEVER appears!
        if (mainWindow && !mainWindow.isDestroyed() && currentSettings.stealth.contentProtection) {
          mainWindow.setContentProtection(true);
        }

        const primary = screen.getPrimaryDisplay();
        const captureWidth = Math.min(
          1920,
          Math.max(1280, Math.round(primary.size.width * primary.scaleFactor))
        );
        const captureHeight = Math.min(
          1080,
          Math.max(720, Math.round(primary.size.height * primary.scaleFactor))
        );

        const sources = await desktopCapturer.getSources({
          types: options.sourceId?.startsWith('window:') ? ['window', 'screen'] : ['screen', 'window'],
          thumbnailSize: { width: captureWidth, height: captureHeight },
        });

        const chosen =
          (options.sourceId ? sources.find((s) => s.id === options.sourceId) : undefined) ||
          sources.find((s) => s.id.startsWith('screen:')) ||
          sources[0];

        if (!chosen || chosen.thumbnail.isEmpty()) {
          return {
            inputTokens: 0,
            outputTokens: 0,
            savedTokensEstimate: 0,
            estimatedCostUsd: 0,
            error: 'Could not capture display source.',
          };
        }

        // Token-saving image downscale & JPEG compression!
        const origSize = chosen.thumbnail.getSize();
        const maxW = currentSettings.efficiency.screenshotMaxWidth || 960;
        const resized =
          origSize.width > maxW
            ? chosen.thumbnail.resize({ width: maxW, quality: 'good' })
            : chosen.thumbnail;
        const finalSize = resized.getSize();
        const quality = currentSettings.efficiency.screenshotJpegQuality || 68;
        const jpegBuffer = resized.toJPEG(quality);

        // Perceptual / coarse hash deduplication using a tiny 16x9 grayscale-like thumbnail
        const tinyBuf = resized.resize({ width: 16, height: 9, quality: 'good' }).toBitmap();
        // Quantize to 4-bit buckets so minor clock/cursor ticks still match identical slides
        const quantized = Buffer.alloc(tinyBuf.length);
        for (let i = 0; i < tinyBuf.length; i++) {
          quantized[i] = tinyBuf[i] & 0xe0;
        }
        const hash = crypto.createHash('sha1').update(quantized).digest('hex').slice(0, 16);

        if (
          currentSettings.efficiency.dedupeScreenshots &&
          options.lastHash &&
          options.lastHash === hash &&
          !options.promptHint
        ) {
          return {
            skippedDuplicate: true,
            inputTokens: 0,
            outputTokens: 0,
            savedTokensEstimate: 650,
            estimatedCostUsd: 0,
          };
        }

        const base64 = jpegBuffer.toString('base64');
        const shotId = `shot_${Date.now()}`;
        const shotsDir = getScreenshotsDir(options.meetingId);
        const filePath = path.join(shotsDir, `${shotId}.jpg`);
        fs.writeFileSync(filePath, jpegBuffer);

        const aiResult = await analyzeScreenshotWithAi({
          settings: currentSettings,
          imageBase64: base64,
          sourceName: chosen.name,
          rollingDigest: options.rollingDigest,
          mode: options.mode,
          promptHint: options.promptHint,
        });

        // Estimate tokens saved by downscaling raw 1080p/4K PNG to compact JPEG
        const savedByDownscale = origSize.width > maxW ? 420 : 180;

        const entry: ScreenshotEntry = {
          id: shotId,
          timestamp: new Date().toISOString(),
          elapsedSec: options.elapsedSec,
          sourceName: chosen.name,
          filePath,
          dataUrl: `data:image/jpeg;base64,${base64}`,
          width: finalSize.width,
          height: finalSize.height,
          byteSize: jpegBuffer.length,
          hash,
          title: aiResult.title,
          summary: aiResult.summary,
          bullets: aiResult.bullets,
          tokensUsed: aiResult.inputTokens + aiResult.outputTokens,
        };

        return {
          entry,
          updatedDigest: aiResult.updatedDigest,
          inputTokens: aiResult.inputTokens,
          outputTokens: aiResult.outputTokens,
          savedTokensEstimate: savedByDownscale,
          estimatedCostUsd: aiResult.estimatedCostUsd,
        };
      } catch (err) {
        return {
          inputTokens: 0,
          outputTokens: 0,
          savedTokensEstimate: 0,
          estimatedCostUsd: 0,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  // AI Live Pipeline
  ipcMain.handle('ai:process-audio', (_e, payload) =>
    processAudioChunkWithAi({ settings: currentSettings, ...payload })
  );

  ipcMain.handle('ai:process-text', (_e, payload) =>
    processTextDeltaWithAi({ settings: currentSettings, ...payload })
  );

  ipcMain.handle(
    'ai:instant-answer',
    async (
      _e,
      payload: {
        meetingId: string;
        sourceId?: string;
        captureFreshScreen: boolean;
        rollingDigest: string;
        recentTranscript: string;
        lastScreenshotDataUrl?: string;
        mode: MeetingMode;
        customQuestion?: string;
      }
    ) => {
      let imageBase64: string | undefined;

      if (payload.captureFreshScreen) {
        try {
          if (mainWindow && !mainWindow.isDestroyed() && currentSettings.stealth.contentProtection) {
            mainWindow.setContentProtection(true);
          }
          const primary = screen.getPrimaryDisplay();
          const captureW = Math.min(1920, Math.max(1280, Math.round(primary.size.width * primary.scaleFactor)));
          const captureH = Math.min(1080, Math.max(720, Math.round(primary.size.height * primary.scaleFactor)));
          const sources = await desktopCapturer.getSources({
            types: payload.sourceId?.startsWith('window:') ? ['window', 'screen'] : ['screen', 'window'],
            thumbnailSize: { width: captureW, height: captureH },
          });
          const chosen =
            (payload.sourceId ? sources.find((s) => s.id === payload.sourceId) : undefined) ||
            sources.find((s) => s.id.startsWith('screen:')) ||
            sources[0];

          if (chosen && !chosen.thumbnail.isEmpty()) {
            const maxW = Math.max(1280, currentSettings.efficiency.screenshotMaxWidth || 1280);
            const resized =
              chosen.thumbnail.getSize().width > maxW
                ? chosen.thumbnail.resize({ width: maxW, quality: 'good' })
                : chosen.thumbnail;
            imageBase64 = resized.toJPEG(Math.max(76, currentSettings.efficiency.screenshotJpegQuality || 78)).toString('base64');
          }
        } catch {
          // fallback to last screenshot if fresh capture fails
        }
      }

      if (!imageBase64 && payload.lastScreenshotDataUrl) {
        imageBase64 = payload.lastScreenshotDataUrl.replace(/^data:image\/\w+;base64,/, '');
      }

      const result = await instantInterviewAnswerWithAi({
        settings: currentSettings,
        rollingDigest: payload.rollingDigest,
        recentTranscript: payload.recentTranscript,
        imageBase64,
        mode: payload.mode,
        customQuestion: payload.customQuestion,
      });

      return {
        ...result,
        screenshotUsed: Boolean(imageBase64),
      };
    }
  );

  ipcMain.handle('ai:audit-notes', (_e, payload) =>
    auditNotesAgainstTranscriptWithAi({ settings: currentSettings, ...payload })
  );

  ipcMain.handle('ai:translate-notes', (_e, payload) =>
    translateNotesWithAi({ settings: currentSettings, ...payload })
  );

  ipcMain.handle('ai:refine-notes', (_e, payload) =>
    refineNotesWithAi({ settings: currentSettings, ...payload })
  );

  ipcMain.handle('ai:catch-up', (_e, payload) =>
    catchUpRecentWithAi({ settings: currentSettings, ...payload })
  );

  ipcMain.handle('ai:suggest-reply', (_e, payload) =>
    suggestSmartRepliesWithAi({ settings: currentSettings, ...payload })
  );

  ipcMain.handle('ai:generate-title', (_e, payload) =>
    generateSmartTitleWithAi({ settings: currentSettings, ...payload })
  );

  ipcMain.handle('ai:finalize', (_e, payload) =>
    finalizeMeetingNotesWithAi({ settings: currentSettings, ...payload })
  );

  ipcMain.handle('ai:copilot', (_e, payload) => {
    const base64 =
      payload.includeLastScreenshot && payload.lastScreenshotDataUrl
        ? String(payload.lastScreenshotDataUrl).replace(/^data:image\/\w+;base64,/, '')
        : undefined;
    return askCopilotWithAi({
      settings: currentSettings,
      question: payload.question,
      markdown: payload.markdown,
      rollingDigest: payload.rollingDigest,
      recentTranscript: payload.recentTranscript,
      lastScreenshotBase64: base64,
      mode: payload.mode,
    });
  });

  ipcMain.handle('ai:followup', (_e, payload) =>
    generateFollowUpWithAi({ settings: currentSettings, ...payload })
  );

  ipcMain.handle('ai:import-audio', async (_e, payload: { mode: MeetingMode }) => {
    const res = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: 'Select Meeting Recording to Summarize',
      properties: ['openFile'],
      filters: [
        {
          name: 'Audio Recordings',
          extensions: ['mp3', 'wav', 'm4a', 'webm', 'ogg', 'flac', 'aac', 'mp4'],
        },
      ],
    });

    if (res.canceled || !res.filePaths[0]) {
      return { canceled: true };
    }

    try {
      const result = await summarizeImportedAudioFile({
        settings: currentSettings,
        filePath: res.filePaths[0],
        mode: payload.mode,
      });
      return result;
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // Meetings Storage & Audio Recordings
  ipcMain.handle('meetings:list', () => listMeetingSummaries());
  ipcMain.handle('meetings:load', (_e, id: string) => loadMeetingSession(id));
  ipcMain.handle('meetings:save', (_e, meeting: MeetingSession) => saveMeetingSession(meeting));
  ipcMain.handle('meetings:delete', (_e, id: string) => deleteMeetingSession(id));
  ipcMain.handle(
    'meetings:save-audio',
    (_e, { meetingId, audioBase64, ext }: { meetingId: string; audioBase64: string; ext: string }) =>
      saveMeetingAudioFile(meetingId, audioBase64, ext)
  );
  ipcMain.handle('meetings:read-audio', (_e, filePath: string) => {
    try {
      if (!filePath || !fs.existsSync(filePath)) return null;
      const ext = path.extname(filePath).replace('.', '').toLowerCase() || 'webm';
      const mime = ext === 'wav' ? 'audio/wav' : ext === 'mp3' ? 'audio/mpeg' : 'audio/webm';
      const buf = fs.readFileSync(filePath);
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  });

  // Native Publication-Grade PDF & Markdown Export
  ipcMain.handle('export:pdf', async (_e, options: ExportPdfOptions) => {
    const safeFileName =
      options.title
        .replace(/[^a-zA-Z0-9\s-_]/g, '')
        .trim()
        .replace(/\s+/g, '_') || 'VeilNote_Meeting_Summary';

    const saveRes = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      title: 'Export Meeting Notes as PDF',
      defaultPath: path.join(app.getPath('documents'), `${safeFileName}.pdf`),
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });

    if (saveRes.canceled || !saveRes.filePath) {
      return { canceled: true };
    }

    const renderedHtml = await marked.parse(options.markdown || '', { gfm: true, breaks: true });
    const fullHtml = buildPrintablePdfHtml(renderedHtml, options);

    const pdfWin = new BrowserWindow({
      show: false,
      width: 900,
      height: 1200,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    // Also protect hidden print window just in case
    pdfWin.setContentProtection(true);

    const tempHtmlPath = path.join(app.getPath('temp'), `veilnote-pdf-${Date.now()}.html`);
    try {
      fs.writeFileSync(tempHtmlPath, fullHtml, 'utf-8');
      await pdfWin.loadFile(tempHtmlPath);
      // Wait briefly for embedded base64 images & layout to settle
      await new Promise((r) => setTimeout(r, 220));
      const pdfBuffer = await pdfWin.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
      });
      fs.writeFileSync(saveRes.filePath, pdfBuffer);
      return { filePath: saveRes.filePath };
    } finally {
      pdfWin.destroy();
      try {
        if (fs.existsSync(tempHtmlPath)) fs.unlinkSync(tempHtmlPath);
      } catch {
        // ignore temp cleanup failure
      }
    }
  });

  ipcMain.handle(
    'export:markdown',
    async (_e, { title, markdown }: { title: string; markdown: string }) => {
      const safeFileName =
        title
          .replace(/[^a-zA-Z0-9\s-_]/g, '')
          .trim()
          .replace(/\s+/g, '_') || 'VeilNote_Meeting_Summary';

      const saveRes = await dialog.showSaveDialog(mainWindow ?? undefined!, {
        title: 'Export Markdown Notes',
        defaultPath: path.join(app.getPath('documents'), `${safeFileName}.md`),
        filters: [{ name: 'Markdown Document', extensions: ['md'] }],
      });

      if (saveRes.canceled || !saveRes.filePath) {
        return { canceled: true };
      }

      fs.writeFileSync(saveRes.filePath, markdown, 'utf-8');
      return { filePath: saveRes.filePath };
    }
  );

  ipcMain.handle(
    'export:document',
    async (
      _e,
      {
        format,
        title,
        markdown,
        sessionJson,
      }: { format: 'doc' | 'txt' | 'json'; title: string; markdown: string; sessionJson?: string }
    ) => {
      const safeFileName =
        title
          .replace(/[^a-zA-Z0-9\s-_]/g, '')
          .trim()
          .replace(/\s+/g, '_') || 'VeilNote_Meeting_Summary';

      const filterMap = {
        doc: { name: 'Word Document (.doc)', extensions: ['doc'] },
        txt: { name: 'Plain Text (.txt)', extensions: ['txt'] },
        json: { name: 'VeilNote JSON Backup (.json)', extensions: ['json'] },
      };

      const saveRes = await dialog.showSaveDialog(mainWindow ?? undefined!, {
        title: `Export Meeting as .${format.toUpperCase()}`,
        defaultPath: path.join(app.getPath('documents'), `${safeFileName}.${format}`),
        filters: [filterMap[format]],
      });

      if (saveRes.canceled || !saveRes.filePath) {
        return { canceled: true };
      }

      if (format === 'json') {
        fs.writeFileSync(saveRes.filePath, sessionJson || JSON.stringify({ title, markdown }, null, 2), 'utf-8');
      } else if (format === 'txt') {
        const plain = markdown
          .replace(/^#+\s*/gm, '')
          .replace(/<!--[^>]*-->/g, '')
          .replace(/\*\*/g, '')
          .replace(/`/g, '')
          .trim();
        fs.writeFileSync(saveRes.filePath, plain, 'utf-8');
      } else {
        const renderedHtml = await marked.parse(markdown || '', { gfm: true, breaks: true });
        const wordDoc = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${title}</title><style>body{font-family:Calibri,Segoe UI,Arial,sans-serif;color:#18181b;line-height:1.5;font-size:11pt;}h1{font-size:20pt;border-bottom:1.5pt solid #18181b;padding-bottom:6pt;}h2{font-size:13pt;margin-top:16pt;border-bottom:0.5pt solid #d4d4d8;padding-bottom:3pt;}blockquote{border-left:3pt solid #18181b;padding:6pt 10pt;background:#f4f4f5;color:#3f3f46;}code{font-family:Consolas,monospace;background:#f4f4f5;padding:1pt 4pt;}</style></head><body>${renderedHtml}</body></html>`;
        fs.writeFileSync(saveRes.filePath, wordDoc, 'utf-8');
      }

      return { filePath: saveRes.filePath };
    }
  );

  ipcMain.handle('shell:open-path', async (_e, filePath: string) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  });

  ipcMain.handle('system:diagnostics', async () => {
    const wda = mainWindow
      ? await verifyWindowsDisplayAffinity(mainWindow)
      : { protected: false, wdaAffinity: 0, osBuild: getWindowsBuildNumber(), message: '' };
    const displays = screen.getAllDisplays();
    let launchAtLogin = false;
    try {
      launchAtLogin = app.getLoginItemSettings().openAtLogin;
    } catch {
      launchAtLogin = false;
    }
    return {
      appVersion: app.getVersion(),
      osBuild: wda.osBuild,
      wdaProtected: wda.protected,
      wdaAffinity: wda.wdaAffinity,
      vaultEncrypted: safeStorage.isEncryptionAvailable(),
      displayCount: displays.length,
      launchAtLogin,
      dataDir: getDataRoot(),
    };
  });

  ipcMain.handle('system:set-launch-at-login', (_e, enabled: boolean) => {
    try {
      app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
      return app.getLoginItemSettings().openAtLogin;
    } catch {
      return false;
    }
  });

  ipcMain.handle('system:open-data-folder', async () => {
    await shell.openPath(getDataRoot());
  });
}

// Single-instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    currentSettings = loadSettings();
    setupIpcHandlers();
    createMainWindow();
    registerGlobalHotkeys();

    tray = new Tray(createTrayIcon());
    tray.setToolTip('VeilNote — Stealth AI Meeting Assistant');
    tray.on('click', () => togglePanicHide());
    rebuildTrayMenu();
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
