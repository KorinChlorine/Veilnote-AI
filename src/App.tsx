import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Camera,
  Check,
  CheckSquare,
  ChevronDown,
  Columns2,
  Copy,
  Download,
  FileDown,
  FileText,
  FolderOpen,
  Globe,
  Headphones,
  History,
  Image as ImageIcon,
  KeyRound,
  Languages,
  Library,
  Loader2,
  Mail,
  MessageSquareQuote,
  Mic,
  MicOff,
  Monitor,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  Target,
  Upload,
  Users,
  Volume2,
  VolumeX,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import type {
  ApiKeyStatusMap,
  AppSettings,
  ChunkActivityLog,
  DisplaySource,
  EfficiencyPreset,
  HotkeyAction,
  MeetingMode,
  MeetingSession,
  MeetingSummaryCard,
  NoteTemplate,
  ProviderId,
  ScreenshotEntry,
  StealthSettings,
  StealthStatus,
} from '../shared/types';
import {
  DEFAULT_SETTINGS,
  EFFICIENCY_PRESETS,
  EMPTY_TOKEN_STATS,
  formatDuration,
  MEETING_MODE_META,
  NOTE_TEMPLATE_META,
} from '../shared/tokenOptimizer';
import { INPUT_LANGUAGES, OUTPUT_LANGUAGES } from '../shared/languageUtils';
import {
  appendActionTaskToMarkdown,
  appendBookmarkToMarkdown,
  appendDeltaToMarkdown,
  appendScreenshotToMarkdown,
  createInitialMarkdown,
  extractActionTasks,
  extractRecentBullets,
} from '../shared/markdownBuilder';
import { AudioChunkPayload, AudioMetrics, MeetingAudioEngine } from './lib/audioEngine';
import { buildDemoDeltaResult, DEMO_MEETING_SCRIPT } from './lib/demoSimulator';
import { TitleBar } from './components/TitleBar';
import { CompactHud } from './components/CompactHud';
import { MarkdownViewer } from './components/MarkdownViewer';
import { CopilotDrawer } from './components/CopilotDrawer';
import { LibraryView } from './components/LibraryView';
import { SettingsModal } from './components/SettingsModal';
import { OnboardingModal } from './components/OnboardingModal';
import { ShortcutsModal } from './components/ShortcutsModal';

function makeNewSession(
  mode: MeetingMode = 'general',
  defaultAttendees = '',
  customGlossary = '',
  noteTemplate: NoteTemplate = 'structured'
): MeetingSession {
  const now = new Date();
  const id = `mtg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const title = `Meeting ${now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  return {
    id,
    title,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    durationSec: 0,
    mode,
    noteTemplate,
    status: 'idle',
    attendees: defaultAttendees,
    glossary: customGlossary,
    markdown: createInitialMarkdown(title, mode, now.toISOString(), noteTemplate),
    rollingDigest: '',
    transcripts: [],
    screenshots: [],
    bookmarks: [],
    copilotMessages: [],
    tokenStats: { ...EMPTY_TOKEN_STATS },
    activityLog: [],
  };
}

interface ToastItem {
  id: string;
  text: string;
  kind: 'info' | 'success' | 'error';
  actionLabel?: string;
  onAction?: () => void;
}

const DEFAULT_STEALTH_STATUS: StealthStatus = {
  contentProtection: true,
  supportedWdaExclude: true,
  osBuild: 19044,
  platform: 'win32',
  skipTaskbar: false,
  alwaysOnTop: true,
  opacity: 0.9,
  clickThrough: false,
  compactHud: false,
  hudPeekNotes: false,
  frostStyle: 'alabaster',
  hidden: false,
  hotkeysRegistered: [],
};

const EMPTY_KEYS: ApiKeyStatusMap = {
  gemini: { configured: false, masked: '' },
  openai: { configured: false, masked: '' },
  groq: { configured: false, masked: '' },
  anthropic: { configured: false, masked: '' },
  custom: { configured: false, masked: '' },
};

const INITIAL_METRICS: AudioMetrics = {
  systemLevel: 0,
  micLevel: 0,
  combinedLevel: 0,
  isSpeaking: false,
  bufferedSpeechSec: 0,
  waveform: new Array(28).fill(0.06),
};

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [keyStatus, setKeyStatus] = useState<ApiKeyStatusMap>(EMPTY_KEYS);
  const [stealth, setStealth] = useState<StealthStatus>(DEFAULT_STEALTH_STATUS);

  const [navView, setNavView] = useState<'session' | 'library'>('session');
  const [workspaceTab, setWorkspaceTab] = useState<
    'preview' | 'tasks' | 'edit' | 'transcript' | 'screenshots'
  >('preview');
  const [showRightDrawer, setShowRightDrawer] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showAgendaPopover, setShowAgendaPopover] = useState(false);
  const [newAgendaText, setNewAgendaText] = useState('');

  const [session, setSession] = useState<MeetingSession>(() => makeNewSession('general'));
  const [meetingsList, setMeetingsList] = useState<MeetingSummaryCard[]>([]);

  // Audio capture state
  const [captureSystem, setCaptureSystem] = useState(true);
  const [captureMic, setCaptureMic] = useState(true);
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [audioMetrics, setAudioMetrics] = useState<AudioMetrics>(INITIAL_METRICS);
  const [audioDataUrl, setAudioDataUrl] = useState<string | null>(null);

  // Async flags
  const [isProcessingChunk, setIsProcessingChunk] = useState(false);
  const [isCapturingScreen, setIsCapturingScreen] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isAskingCopilot, setIsAskingCopilot] = useState(false);
  const [isImportingAudio, setIsImportingAudio] = useState(false);
  const [isRunningDemo, setIsRunningDemo] = useState(false);
  const [isCatchingUp, setIsCatchingUp] = useState(false);
  const [isSuggestingReply, setIsSuggestingReply] = useState(false);
  const [isNamingTitle, setIsNamingTitle] = useState(false);
  const [isInstantAnswering, setIsInstantAnswering] = useState(false);
  const [isAuditingNotes, setIsAuditingNotes] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [isRefining, setIsRefining] = useState(false);

  // Live split transcript & undo snapshots
  const [splitLiveTranscript, setSplitLiveTranscript] = useState(false);
  const [markdownHistory, setMarkdownHistory] = useState<string[]>([]);

  // Soft token checkpoint (NEVER auto-stops — user decides!)
  const [checkpointDismissedAt, setCheckpointDismissedAt] = useState<number>(0);

  // Popovers & modals
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showContextPopover, setShowContextPopover] = useState(false);
  const [showNoteTools, setShowNoteTools] = useState(false);
  const [showLangPopover, setShowLangPopover] = useState(false);
  const [translateTargetLang, setTranslateTargetLang] = useState('en');
  const [displaySources, setDisplaySources] = useState<DisplaySource[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>('');
  const [screenshotHint, setScreenshotHint] = useState('');
  const [lightboxShot, setLightboxShot] = useState<ScreenshotEntry | null>(null);

  // Catch-up, Smart Replies & Instant Interview Answer overlays
  const [catchUpOverlay, setCatchUpOverlay] = useState<{
    oneLiner: string;
    bullets: string[];
  } | null>(null);
  const [replyOverlay, setReplyOverlay] = useState<Array<{ label: string; text: string }> | null>(
    null
  );
  const [instantAnswerOverlay, setInstantAnswerOverlay] = useState<{
    detectedQuestion: string;
    directAnswer: string;
    keyPoints: string[];
    codeOrExample?: string;
    followUp?: string;
    screenshotUsed: boolean;
  } | null>(null);

  // Search, Tasks board, Quick note, PDF options
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [taskFilter, setTaskFilter] = useState<'all' | 'open' | 'done'>('all');
  const [newTaskText, setNewTaskText] = useState('');
  const [newTaskOwner, setNewTaskOwner] = useState('');
  const [quickInput, setQuickInput] = useState('');
  const [includeShotsInPdf, setIncludeShotsInPdf] = useState(true);
  const [includeTranscriptInPdf, setIncludeTranscriptInPdf] = useState(false);
  const [pdfStyle, setPdfStyle] = useState<'executive' | 'compact'>('executive');
  const [copiedMd, setCopiedMd] = useState(false);
  const [followUpModal, setFollowUpModal] = useState<{
    format: 'email' | 'slack' | 'tasks';
    content: string;
    loading: boolean;
  } | null>(null);

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Refs for fresh state inside async audio/hotkey callbacks
  const sessionRef = useRef<MeetingSession>(session);
  sessionRef.current = session;
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;
  const isRecordingRef = useRef(isRecording);
  isRecordingRef.current = isRecording;
  const isPausedRef = useRef(isPaused);
  isPausedRef.current = isPaused;
  const engineRef = useRef<MeetingAudioEngine | null>(null);
  const recentPointsRef = useRef<string[]>([]);
  const demoTimersRef = useRef<number[]>([]);

  const hasAnyApiKey = useMemo(
    () => Object.values(keyStatus).some((v) => v.configured),
    [keyStatus]
  );

  const parsedTasks = useMemo(() => extractActionTasks(session.markdown), [session.markdown]);
  const openTasksCount = useMemo(
    () => parsedTasks.filter((t) => !t.checked).length,
    [parsedTasks]
  );
  const recentBullets = useMemo(
    () => extractRecentBullets(session.markdown, 6),
    [session.markdown]
  );

  const pushToast = useCallback(
    (
      text: string,
      kind: 'info' | 'success' | 'error' = 'info',
      action?: { label: string; onClick: () => void }
    ) => {
      const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
      setToasts((prev) => [
        ...prev.slice(-2),
        { id, text, kind, actionLabel: action?.label, onAction: action?.onClick },
      ]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((x) => x.id !== id));
      }, action ? 6500 : 3800);
    },
    []
  );

  const pushActivity = useCallback((entry: Omit<ChunkActivityLog, 'id' | 'timestamp'>) => {
    const full: ChunkActivityLog = {
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    setSession((prev) => ({
      ...prev,
      activityLog: [full, ...prev.activityLog].slice(0, 60),
    }));
  }, []);

  const refreshMeetings = useCallback(async () => {
    if (!window.veilnote) return;
    const list = await window.veilnote.listMeetings();
    setMeetingsList(list);
  }, []);

  const persistSession = useCallback(
    async (target?: MeetingSession) => {
      if (!window.veilnote) return;
      const toSave = target ?? sessionRef.current;
      await window.veilnote.saveMeeting(toSave);
      await refreshMeetings();
    },
    [refreshMeetings]
  );

  // Boot load & keyboard shortcuts Ctrl+F and Ctrl+/
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowSearchBar((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        setShowShortcuts((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    if (!window.veilnote) {
      return () => window.removeEventListener('keydown', onKeyDown);
    }

    let unsubHotkey = () => {};
    let unsubStealth = () => {};

    void (async () => {
      const [loadedSettings, loadedKeys, loadedStealth, savedMeetings] = await Promise.all([
        window.veilnote.getSettings(),
        window.veilnote.getApiKeyStatus(),
        window.veilnote.getStealthStatus(),
        window.veilnote.listMeetings(),
      ]);
      setSettings(loadedSettings);
      setKeyStatus(loadedKeys);
      setStealth(loadedStealth);
      setMeetingsList(savedMeetings);
      const anyKey = Object.values(loadedKeys).some((v) => v.configured);
      if (!anyKey && !loadedSettings.onboardingCompleted) {
        setShowOnboarding(true);
      }
      setSession((prev) => ({
        ...prev,
        mode: loadedSettings.defaultMode || 'general',
        noteTemplate: loadedSettings.noteTemplate || 'structured',
        attendees: prev.attendees || loadedSettings.defaultAttendees || '',
        glossary: prev.glossary || loadedSettings.customGlossary || '',
      }));
    })();

    unsubStealth = window.veilnote.onStealthChanged((status) => {
      setStealth(status);
    });

    unsubHotkey = window.veilnote.onHotkeyAction((action: HotkeyAction) => {
      if (action === 'capture-screenshot') {
        void handleCaptureScreenRef.current();
      } else if (action === 'toggle-pause') {
        handlePauseToggleRef.current();
      } else if (action === 'add-bookmark') {
        handleQuickBookmarkRef.current();
      } else if (action === 'catch-up') {
        void handleCatchUpRef.current();
      } else if (action === 'instant-answer') {
        void handleInstantAnswerRef.current();
      }
    });

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unsubHotkey();
      unsubStealth();
      demoTimersRef.current.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  // Meeting elapsed timer
  useEffect(() => {
    if (!isRecording || isPaused) return;
    const interval = window.setInterval(() => {
      setSession((prev) => ({
        ...prev,
        durationSec: prev.durationSec + 1,
      }));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isRecording, isPaused]);

  // Auto Live Screen Watch loop (active in High · Live Interview mode or when toggled ON)
  // Perceptual dedupe guarantees 0 tokens are spent when the screen hasn't changed!
  useEffect(() => {
    if (!isRecording || isPaused || !settings.efficiency.liveScreenWatch || !hasAnyApiKey) return;
    const sec = Math.max(4, Math.min(30, settings.efficiency.liveScreenIntervalSec || 6));
    const timer = window.setInterval(() => {
      void handleCaptureScreenRef.current(undefined, true);
    }, sec * 1000);
    return () => window.clearInterval(timer);
  }, [
    isRecording,
    isPaused,
    settings.efficiency.liveScreenWatch,
    settings.efficiency.liveScreenIntervalSec,
    hasAnyApiKey,
  ]);

  // Debounced auto-save
  useEffect(() => {
    if (!window.veilnote) return;
    const hasMeaningfulData =
      session.transcripts.length > 0 ||
      session.screenshots.length > 0 ||
      session.bookmarks.length > 0 ||
      session.durationSec > 5;
    if (!hasMeaningfulData) return;

    const timer = window.setTimeout(() => {
      void window.veilnote.saveMeeting(sessionRef.current).then(refreshMeetings);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [
    session.markdown,
    session.title,
    session.screenshots.length,
    session.transcripts.length,
    session.bookmarks.length,
    refreshMeetings,
  ]);

  // Stealth controls
  const handleUpdateStealth = useCallback(async (patch: Partial<StealthSettings>) => {
    if (!window.veilnote) return;
    const next = await window.veilnote.updateStealth(patch);
    setStealth(next);
    setSettings((prev) => ({ ...prev, stealth: { ...prev.stealth, ...patch } }));
  }, []);

  const handleVerifyStealth = useCallback(async () => {
    if (!window.veilnote) return;
    const res = await window.veilnote.verifyScreenShareProtection();
    pushToast(res.message, res.protected ? 'success' : 'error');
  }, [pushToast]);

  // Settings & API keys
  const handleSaveSettings = useCallback(async (next: AppSettings) => {
    const saved = await window.veilnote.saveSettings(next);
    setSettings(saved);
    engineRef.current?.updateConfig({
      vadThreshold: saved.efficiency.vadThreshold,
      chunkDurationSec: saved.efficiency.chunkDurationSec,
      silenceEndpointMs: saved.efficiency.silenceEndpointMs,
      chunkBitrateKbps: saved.audioBitrateKbps,
    });
  }, []);

  const handleSaveApiKey = useCallback(
    async (provider: ProviderId, key: string) => {
      const updated = await window.veilnote.setApiKey(provider, key);
      setKeyStatus(updated);
      pushToast(
        key
          ? `${provider.toUpperCase()} API key saved & encrypted.`
          : `${provider.toUpperCase()} key removed.`,
        'success'
      );
    },
    [pushToast]
  );

  // Process a live speech audio chunk (NEVER silently stops at a cap — user decides when meeting ends!)
  const handleSpeechChunk = useCallback(
    async (chunk: AudioChunkPayload) => {
      const cur = sessionRef.current;
      setIsProcessingChunk(true);
      const elapsedLabel = formatDuration(cur.durationSec);

      try {
        const res = await window.veilnote.processAudioChunk({
          audioBase64: chunk.audioBase64,
          mimeType: chunk.mimeType,
          durationSec: chunk.durationSec,
          speakerHint: chunk.speakerHint,
          rollingDigest: cur.rollingDigest,
          recentPoints: recentPointsRef.current,
          mode: cur.mode,
          elapsedLabel,
          attendees: cur.attendees,
          glossary: cur.glossary,
          noteTemplate: cur.noteTemplate ?? settingsRef.current.noteTemplate,
        });

        setSession((prev) => {
          const nextTranscripts =
            res.transcript && res.transcript.trim()
              ? [
                  ...prev.transcripts,
                  {
                    id: `tr_${Date.now()}`,
                    timestamp: new Date().toISOString(),
                    elapsedSec: prev.durationSec,
                    speaker: chunk.speakerHint,
                    text: res.transcript.trim(),
                    compressedText: res.transcript.trim(),
                    durationSec: chunk.durationSec,
                    detectedLang: res.detectedLang,
                  },
                ]
              : prev.transcripts;

          const nextMarkdown = res.skip
            ? prev.markdown
            : appendDeltaToMarkdown(prev.markdown, res, elapsedLabel, chunk.speakerHint);

          const nextStats = {
            ...prev.tokenStats,
            inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
            outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
            savedTokensEstimate: prev.tokenStats.savedTokensEstimate + res.savedTokensEstimate,
            skippedLowInfoChunks: prev.tokenStats.skippedLowInfoChunks + (res.skip ? 1 : 0),
            apiCalls: prev.tokenStats.apiCalls + (res.inputTokens > 0 ? 1 : 0),
            audioSecondsProcessed: prev.tokenStats.audioSecondsProcessed + chunk.durationSec,
            estimatedCostUsd: Number(
              (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
            ),
          };

          if (!res.skip) {
            recentPointsRef.current = [
              ...recentPointsRef.current,
              ...res.points,
              ...res.decisions,
              ...res.actions.map((a) => a.text),
            ].slice(-8);
          }

          return {
            ...prev,
            markdown: nextMarkdown,
            rollingDigest: res.digest || prev.rollingDigest,
            transcripts: nextTranscripts,
            tokenStats: nextStats,
          };
        });

        if (res.skip) {
          pushActivity({
            type: 'skip-lowinfo',
            message: res.skippedReason || 'Skipped low-signal speech chunk',
            tokensUsed: res.inputTokens + res.outputTokens,
            tokensSaved: res.savedTokensEstimate,
          });
        } else {
          const addedCount =
            res.points.length + res.actions.length + res.decisions.length + res.questions.length;
          pushActivity({
            type: 'summary',
            message: `Extracted +${addedCount} live note item${addedCount === 1 ? '' : 's'} (${chunk.speakerHint})`,
            tokensUsed: res.inputTokens + res.outputTokens,
            tokensSaved: res.savedTokensEstimate,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        pushActivity({ type: 'error', message: msg });
        pushToast(msg, 'error');
      } finally {
        setIsProcessingChunk(false);
      }
    },
    [pushActivity, pushToast]
  );

  // Start Live Listening & Recording
  const handleStartMeeting = useCallback(async () => {
    if (!hasAnyApiKey) {
      pushToast('Add an API key in Settings first (or click "Demo Meeting" to preview).', 'error', {
        label: 'Open Settings',
        onClick: () => setShowSettings(true),
      });
      return;
    }

    const engine = new MeetingAudioEngine(
      {
        captureSystemAudio: captureSystem,
        captureMicrophone: captureMic,
        vadThreshold: settings.efficiency.vadThreshold,
        chunkDurationSec: settings.efficiency.chunkDurationSec,
        silenceEndpointMs: settings.efficiency.silenceEndpointMs,
        chunkBitrateKbps: settings.audioBitrateKbps,
        recordFullAudio: settings.saveAudioRecordings,
      },
      {
        onMetrics: (m) => setAudioMetrics(m),
        onSpeechChunkReady: (chunk) => {
          void handleSpeechChunk(chunk);
        },
        onSilenceSkipped: (skippedSec) => {
          const savedTok = skippedSec * 32 + 95;
          setSession((prev) => ({
            ...prev,
            tokenStats: {
              ...prev.tokenStats,
              skippedSilentChunks: prev.tokenStats.skippedSilentChunks + 1,
              audioSecondsSkippedSilence: prev.tokenStats.audioSecondsSkippedSilence + skippedSec,
              savedTokensEstimate: prev.tokenStats.savedTokensEstimate + savedTok,
            },
          }));
          pushActivity({
            type: 'skip-silence',
            message: `VAD dropped ${skippedSec}s silence — 0 tokens spent`,
            tokensSaved: savedTok,
          });
        },
        onStatusMessage: (msg) => pushActivity({ type: 'info', message: msg }),
        onError: (err) => pushToast(err, 'error'),
      }
    );

    try {
      const { systemActive, micActive } = await engine.start();
      engineRef.current = engine;
      setIsRecording(true);
      setIsPaused(false);
      setSession((prev) => ({ ...prev, status: 'recording' }));
      const activeLabels = [systemActive ? 'System Audio' : null, micActive ? 'Mic' : null]
        .filter(Boolean)
        .join(' + ');
      pushToast(`Live listening started (${activeLabels}). Stealth shield active.`, 'success');
      pushActivity({ type: 'info', message: `Listening started: ${activeLabels}` });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [
    captureMic,
    captureSystem,
    handleSpeechChunk,
    hasAnyApiKey,
    pushActivity,
    pushToast,
    settings,
  ]);

  const handlePauseToggle = useCallback(() => {
    if (!isRecordingRef.current) return;
    const nextPaused = !isPausedRef.current;
    engineRef.current?.setPaused(nextPaused);
    setIsPaused(nextPaused);
    setSession((prev) => ({ ...prev, status: nextPaused ? 'paused' : 'recording' }));
    pushToast(nextPaused ? 'Listening paused (0 tokens).' : 'Listening resumed.', 'info');
  }, [pushToast]);

  const handleStopMeeting = useCallback(async () => {
    if (!engineRef.current) return;
    setIsRecording(false);
    setIsPaused(false);
    setAudioMetrics(INITIAL_METRICS);

    const { fullAudioBase64, ext } = await engineRef.current.stop();
    engineRef.current = null;

    let savedAudioPath = sessionRef.current.audioFilePath;
    if (fullAudioBase64 && settingsRef.current.saveAudioRecordings) {
      savedAudioPath = await window.veilnote.saveMeetingAudio(
        sessionRef.current.id,
        fullAudioBase64,
        ext
      );
      setAudioDataUrl(`data:audio/webm;base64,${fullAudioBase64}`);
    }

    const updated: MeetingSession = {
      ...sessionRef.current,
      status: 'completed',
      audioFilePath: savedAudioPath,
      updatedAt: new Date().toISOString(),
    };
    setSession(updated);
    await persistSession(updated);
    pushToast(
      savedAudioPath
        ? 'Meeting stopped & audio recording saved locally.'
        : 'Meeting stopped & notes saved.',
      'success'
    );
  }, [persistSession, pushToast]);

  // Stealth Screenshot Context Capture
  const handleOpenSourcePicker = useCallback(async () => {
    if (showSourcePicker) {
      setShowSourcePicker(false);
      return;
    }
    const sources = await window.veilnote.listDisplaySources();
    setDisplaySources(sources);
    setShowSourcePicker(true);
  }, [showSourcePicker]);

  const handleCaptureScreen = useCallback(
    async (overrideSourceId?: string, silentAutoWatch = false) => {
      if (isCapturingScreen) return;
      if (!hasAnyApiKey) {
        if (!silentAutoWatch) {
          pushToast('Configure an API key in Settings to analyze screenshots with AI.', 'error', {
            label: 'Open Settings',
            onClick: () => setShowSettings(true),
          });
        }
        return;
      }

      setIsCapturingScreen(true);
      if (!silentAutoWatch) setShowSourcePicker(false);
      const cur = sessionRef.current;
      const lastHash = cur.screenshots[cur.screenshots.length - 1]?.hash;

      try {
        const res = await window.veilnote.captureStealthScreenshot({
          meetingId: cur.id,
          sourceId: overrideSourceId ?? (selectedSourceId || undefined),
          promptHint: silentAutoWatch ? undefined : screenshotHint.trim() || undefined,
          rollingDigest: cur.rollingDigest,
          elapsedSec: cur.durationSec,
          mode: cur.mode,
          lastHash,
        });

        if (!silentAutoWatch) setScreenshotHint('');

        if (res.error) {
          if (!silentAutoWatch) pushToast(res.error, 'error');
          pushActivity({ type: 'error', message: `Screenshot failed: ${res.error}` });
          return;
        }

        if (res.skippedDuplicate) {
          setSession((prev) => ({
            ...prev,
            tokenStats: {
              ...prev.tokenStats,
              skippedDuplicateScreenshots: prev.tokenStats.skippedDuplicateScreenshots + 1,
              savedTokensEstimate: prev.tokenStats.savedTokensEstimate + res.savedTokensEstimate,
            },
          }));
          if (!silentAutoWatch) {
            pushToast('Screen unchanged since last snap — skipped to save tokens!', 'info');
            pushActivity({
              type: 'skip-duplicate',
              message: 'Duplicate screen detected — 0 tokens used',
              tokensSaved: res.savedTokensEstimate,
            });
          }
          return;
        }

        if (res.entry) {
          const entry = res.entry;
          setSession((prev) => ({
            ...prev,
            markdown: appendScreenshotToMarkdown(prev.markdown, entry),
            rollingDigest: res.updatedDigest || prev.rollingDigest,
            screenshots: [...prev.screenshots, entry],
            tokenStats: {
              ...prev.tokenStats,
              inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
              outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
              savedTokensEstimate: prev.tokenStats.savedTokensEstimate + res.savedTokensEstimate,
              apiCalls: prev.tokenStats.apiCalls + 1,
              estimatedCostUsd: Number(
                (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
              ),
            },
          }));

          pushActivity({
            type: 'screenshot',
            message: `${silentAutoWatch ? 'Live Watch' : 'Captured'} screen: ${entry.title} (${Math.round(entry.byteSize / 1024)} KB)`,
            tokensUsed: entry.tokensUsed,
            tokensSaved: res.savedTokensEstimate,
          });
          pushToast(
            `${silentAutoWatch ? 'Screen updated' : 'Captured'}: "${entry.title}" (${entry.tokensUsed} tok)`,
            'success'
          );
        }
      } finally {
        setIsCapturingScreen(false);
      }
    },
    [hasAnyApiKey, isCapturingScreen, pushActivity, pushToast, screenshotHint, selectedSourceId]
  );

  // Instant Interview Answer (Live Screen + Real-Time Voice Transcript -> Immediate Structured Answer!)
  const handleInstantAnswer = useCallback(async () => {
    if (isInstantAnswering) return;
    if (!hasAnyApiKey) {
      pushToast('Add an API key in Settings to use Instant Answer.', 'error');
      return;
    }
    setIsInstantAnswering(true);
    try {
      const cur = sessionRef.current;
      const recentTranscript = cur.transcripts
        .slice(-10)
        .map(
          (t) =>
            `[${formatDuration(t.elapsedSec)} ${t.speaker}${t.detectedLang ? `/${t.detectedLang}` : ''}] ${t.compressedText}`
        )
        .join('\n');
      const lastShot = cur.screenshots[cur.screenshots.length - 1];

      const res = await window.veilnote.instantInterviewAnswer({
        meetingId: cur.id,
        sourceId: selectedSourceId || undefined,
        captureFreshScreen: true,
        rollingDigest: cur.rollingDigest,
        recentTranscript: recentTranscript || cur.markdown.slice(-1600),
        lastScreenshotDataUrl: lastShot?.dataUrl,
        mode: cur.mode,
      });

      setInstantAnswerOverlay({
        detectedQuestion: res.detectedQuestion,
        directAnswer: res.directAnswer,
        keyPoints: res.keyPoints,
        codeOrExample: res.codeOrExample,
        followUp: res.followUp,
        screenshotUsed: res.screenshotUsed,
      });

      setSession((prev) => ({
        ...prev,
        tokenStats: {
          ...prev.tokenStats,
          inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
          outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
          apiCalls: prev.tokenStats.apiCalls + 1,
          estimatedCostUsd: Number(
            (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
          ),
        },
      }));
      pushActivity({
        type: 'copilot',
        message: `Instant Answer generated${res.screenshotUsed ? ' (Live Screen + Voice)' : ' (Voice)'}`,
        tokensUsed: res.inputTokens + res.outputTokens,
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsInstantAnswering(false);
    }
  }, [hasAnyApiKey, isInstantAnswering, pushActivity, pushToast, selectedSourceId]);

  // Switch Efficiency / Interview Preset quickly from Left Rail
  const handleQuickPresetSwitch = useCallback(
    async (preset: EfficiencyPreset) => {
      const next: AppSettings = {
        ...settingsRef.current,
        efficiency: {
          ...EFFICIENCY_PRESETS[preset],
          tokenBudgetCap: settingsRef.current.efficiency.tokenBudgetCap,
        },
      };
      await handleSaveSettings(next);
      if (preset === 'high-realtime') {
        setSplitLiveTranscript(true);
        setWorkspaceTab('preview');
        pushToast(
          'High · Live Interview mode ON: 7s real-time voice transcript + Live Screen Watch!',
          'success'
        );
      } else {
        pushToast(`Switched to ${preset} mode.`, 'info');
      }
    },
    [handleSaveSettings, pushToast]
  );

  // Push Undo snapshot before major AI note rewrites
  const pushUndoSnapshot = useCallback((currentMd: string) => {
    setMarkdownHistory((prev) => [...prev.slice(-11), currentMd]);
  }, []);

  const handleUndoMarkdown = () => {
    if (markdownHistory.length === 0) return;
    const previous = markdownHistory[markdownHistory.length - 1];
    setMarkdownHistory((prev) => prev.slice(0, -1));
    setSession((prev) => ({ ...prev, markdown: previous }));
    pushToast('Reverted to previous note version.', 'info');
  };

  // Fact-Check & Remove Hallucinations Audit
  const handleAuditNotes = async () => {
    if (isAuditingNotes) return;
    if (!hasAnyApiKey) {
      pushToast('Add an API key in Settings to run Fact-Check Audit.', 'error');
      return;
    }
    setShowNoteTools(false);
    setIsAuditingNotes(true);
    try {
      const cur = sessionRef.current;
      pushUndoSnapshot(cur.markdown);
      const res = await window.veilnote.auditNotesAgainstTranscript({
        markdown: cur.markdown,
        transcripts: cur.transcripts.map((t) => ({
          elapsedSec: t.elapsedSec,
          speaker: t.speaker,
          text: t.compressedText,
        })),
        screenshots: cur.screenshots.map((s) => ({
          elapsedSec: s.elapsedSec,
          title: s.title,
          summary: s.summary,
        })),
      });

      setSession((prev) => ({
        ...prev,
        markdown: res.cleanedMarkdown,
        tokenStats: {
          ...prev.tokenStats,
          inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
          outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
          apiCalls: prev.tokenStats.apiCalls + 1,
          estimatedCostUsd: Number(
            (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
          ),
        },
      }));
      const removedMsg =
        res.removedHallucinations.length > 0
          ? `Removed ${res.removedHallucinations.length} unsupported item(s). ${res.summary}`
          : `All notes verified against transcript! ${res.summary}`;
      pushActivity({
        type: 'finalize',
        message: `Fact-Check Audit: ${removedMsg}`,
        tokensUsed: res.inputTokens + res.outputTokens,
      });
      pushToast(removedMsg, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsAuditingNotes(false);
    }
  };

  // Translate Entire Markdown Notes
  const handleTranslateNotes = async (targetLang: string) => {
    if (isTranslating) return;
    if (!hasAnyApiKey) {
      pushToast('Add an API key in Settings to translate notes.', 'error');
      return;
    }
    setShowNoteTools(false);
    setIsTranslating(true);
    try {
      const cur = sessionRef.current;
      pushUndoSnapshot(cur.markdown);
      const res = await window.veilnote.translateNotes({
        markdown: cur.markdown,
        targetLanguage: targetLang,
      });
      setSession((prev) => ({
        ...prev,
        markdown: res.markdown,
        tokenStats: {
          ...prev.tokenStats,
          inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
          outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
          apiCalls: prev.tokenStats.apiCalls + 1,
          estimatedCostUsd: Number(
            (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
          ),
        },
      }));
      pushToast(`Translated notes cleanly (Undo available in Note Tools).`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsTranslating(false);
    }
  };

  // Refine Notes (Expand / Condense / Study Flashcards / Glossary)
  const handleRefineNotes = async (action: 'expand' | 'condense' | 'flashcards' | 'glossary') => {
    if (isRefining) return;
    if (!hasAnyApiKey) {
      pushToast('Add an API key in Settings to refine notes.', 'error');
      return;
    }
    setShowNoteTools(false);
    setIsRefining(true);
    try {
      const cur = sessionRef.current;
      pushUndoSnapshot(cur.markdown);
      const recentTranscript = cur.transcripts
        .map((t) => `[${formatDuration(t.elapsedSec)} ${t.speaker}] ${t.compressedText}`)
        .join('\n');
      const res = await window.veilnote.refineNotes({
        action,
        markdown: cur.markdown,
        recentTranscript,
        mode: cur.mode,
      });
      setSession((prev) => ({
        ...prev,
        markdown: res.markdown,
        tokenStats: {
          ...prev.tokenStats,
          inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
          outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
          apiCalls: prev.tokenStats.apiCalls + 1,
          estimatedCostUsd: Number(
            (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
          ),
        },
      }));
      pushToast(`Notes updated (${action}) — Undo available anytime.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsRefining(false);
    }
  };

  const handleInsertChapterBreak = () => {
    setShowNoteTools(false);
    const label = formatDuration(session.durationSec);
    setSession((prev) => ({
      ...prev,
      markdown: `${prev.markdown.trimEnd()}\n\n### Topic Chapter · \`[${label}]\`\n- `,
    }));
    setWorkspaceTab('edit');
    pushToast(`Added topic chapter divider at ${label} (0 tokens).`, 'info');
  };

  // Catch Me Up ("What Did I Miss?")
  const handleCatchUp = useCallback(async () => {
    if (isCatchingUp) return;
    if (!hasAnyApiKey) {
      pushToast('Add an API key in Settings to use Catch Me Up.', 'error');
      return;
    }
    setIsCatchingUp(true);
    try {
      const cur = sessionRef.current;
      const recentTranscript = cur.transcripts
        .slice(-5)
        .map((t) => `[${formatDuration(t.elapsedSec)} ${t.speaker}] ${t.compressedText}`)
        .join('\n');
      const lastShot = cur.screenshots[cur.screenshots.length - 1];
      const res = await window.veilnote.catchUpRecent({
        rollingDigest: cur.rollingDigest,
        recentTranscript: recentTranscript || cur.markdown.slice(-1400),
        lastScreenshotSummary: lastShot ? `${lastShot.title}: ${lastShot.summary}` : undefined,
        mode: cur.mode,
      });

      setCatchUpOverlay({ oneLiner: res.oneLiner, bullets: res.bullets });
      setSession((prev) => ({
        ...prev,
        tokenStats: {
          ...prev.tokenStats,
          inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
          outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
          apiCalls: prev.tokenStats.apiCalls + 1,
          estimatedCostUsd: Number(
            (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
          ),
        },
      }));
      pushActivity({
        type: 'copilot',
        message: 'Generated Catch-Me-Up recap',
        tokensUsed: res.inputTokens + res.outputTokens,
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsCatchingUp(false);
    }
  }, [hasAnyApiKey, isCatchingUp, pushActivity, pushToast]);

  // Suggest Smart Replies ("What Should I Say?")
  const handleSuggestReplies = useCallback(async () => {
    if (isSuggestingReply) return;
    if (!hasAnyApiKey) {
      pushToast('Add an API key in Settings to get smart reply suggestions.', 'error');
      return;
    }
    setIsSuggestingReply(true);
    try {
      const cur = sessionRef.current;
      const recentTranscript = cur.transcripts
        .slice(-5)
        .map((t) => `[${formatDuration(t.elapsedSec)} ${t.speaker}] ${t.compressedText}`)
        .join('\n');
      const lastShot = cur.screenshots[cur.screenshots.length - 1];
      const res = await window.veilnote.suggestSmartReplies({
        rollingDigest: cur.rollingDigest,
        recentTranscript: recentTranscript || cur.markdown.slice(-1400),
        lastScreenshotSummary: lastShot ? `${lastShot.title}: ${lastShot.summary}` : undefined,
        uncheckedAgenda: (cur.agendaItems || []).filter((g) => !g.done).map((g) => g.text),
        mode: cur.mode,
      });

      setReplyOverlay(res.suggestions);
      setSession((prev) => ({
        ...prev,
        tokenStats: {
          ...prev.tokenStats,
          inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
          outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
          apiCalls: prev.tokenStats.apiCalls + 1,
          estimatedCostUsd: Number(
            (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
          ),
        },
      }));
      pushActivity({
        type: 'copilot',
        message: 'Drafted 3 live talking-point suggestions',
        tokensUsed: res.inputTokens + res.outputTokens,
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsSuggestingReply(false);
    }
  }, [hasAnyApiKey, isSuggestingReply, pushActivity, pushToast]);

  // Smart Auto-Title
  const handleGenerateTitle = async () => {
    if (isNamingTitle) return;
    if (!hasAnyApiKey) {
      pushToast('Add an API key to auto-title meetings.', 'error');
      return;
    }
    setIsNamingTitle(true);
    try {
      const res = await window.veilnote.generateSmartTitle({
        markdown: session.markdown,
        rollingDigest: session.rollingDigest,
      });
      setSession((prev) => ({
        ...prev,
        title: res.title,
        markdown: prev.markdown.replace(/^#\s+.+$/m, `# ${res.title}`),
        tokenStats: {
          ...prev.tokenStats,
          inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
          outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
          apiCalls: prev.tokenStats.apiCalls + 1,
          estimatedCostUsd: Number(
            (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
          ),
        },
      }));
      pushToast(`Renamed to "${res.title}"`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsNamingTitle(false);
    }
  };

  // Quick Bookmark Moment
  const handleQuickBookmark = useCallback(
    (customNote?: string) => {
      const cur = sessionRef.current;
      const elapsedLabel = formatDuration(cur.durationSec);
      const note = (customNote || 'Important highlight flagged during meeting').trim();
      setSession((prev) => ({
        ...prev,
        markdown: appendBookmarkToMarkdown(prev.markdown, elapsedLabel, note),
        bookmarks: [
          ...prev.bookmarks,
          {
            id: `bm_${Date.now()}`,
            timestamp: new Date().toISOString(),
            elapsedSec: cur.durationSec,
            note,
          },
        ],
      }));
      pushActivity({ type: 'bookmark', message: `Bookmarked [${elapsedLabel}]: ${note}` });
      pushToast(`Bookmarked moment at ${elapsedLabel}`, 'success');
    },
    [pushActivity, pushToast]
  );

  // Keep refs updated for global hotkeys
  const handleCaptureScreenRef = useRef(handleCaptureScreen);
  handleCaptureScreenRef.current = handleCaptureScreen;
  const handlePauseToggleRef = useRef(handlePauseToggle);
  handlePauseToggleRef.current = handlePauseToggle;
  const handleQuickBookmarkRef = useRef(handleQuickBookmark);
  handleQuickBookmarkRef.current = handleQuickBookmark;
  const handleCatchUpRef = useRef(handleCatchUp);
  handleCatchUpRef.current = handleCatchUp;
  const handleInstantAnswerRef = useRef(handleInstantAnswer);
  handleInstantAnswerRef.current = handleInstantAnswer;

  // Manual quick note / chat paste summarization
  const handleSubmitQuickNote = async (useAi: boolean) => {
    const text = quickInput.trim();
    if (!text) return;
    setQuickInput('');

    const cur = sessionRef.current;
    const elapsedLabel = formatDuration(cur.durationSec);

    if (!useAi || !hasAnyApiKey) {
      handleQuickBookmark(text);
      return;
    }

    setIsProcessingChunk(true);
    try {
      const res = await window.veilnote.processTextDelta({
        text,
        speakerHint: 'You',
        rollingDigest: cur.rollingDigest,
        recentPoints: recentPointsRef.current,
        mode: cur.mode,
        elapsedLabel,
        attendees: cur.attendees,
        glossary: cur.glossary,
      });

      setSession((prev) => ({
        ...prev,
        markdown: res.skip
          ? appendBookmarkToMarkdown(prev.markdown, elapsedLabel, text)
          : appendDeltaToMarkdown(prev.markdown, res, elapsedLabel),
        rollingDigest: res.digest || prev.rollingDigest,
        transcripts: [
          ...prev.transcripts,
          {
            id: `tr_${Date.now()}`,
            timestamp: new Date().toISOString(),
            elapsedSec: prev.durationSec,
            speaker: 'You',
            text,
            compressedText: res.transcript || text,
            durationSec: 5,
          },
        ],
        tokenStats: {
          ...prev.tokenStats,
          inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
          outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
          savedTokensEstimate: prev.tokenStats.savedTokensEstimate + res.savedTokensEstimate,
          apiCalls: prev.tokenStats.apiCalls + (res.inputTokens > 0 ? 1 : 0),
          estimatedCostUsd: Number(
            (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
          ),
        },
      }));
      pushActivity({
        type: 'summary',
        message: 'Summarized manual snippet into Markdown notes',
        tokensUsed: res.inputTokens + res.outputTokens,
        tokensSaved: res.savedTokensEstimate,
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsProcessingChunk(false);
    }
  };

  // Add manual task in Tasks board
  const handleAddManualTask = () => {
    const text = newTaskText.trim();
    if (!text) return;
    const elapsedLabel = formatDuration(session.durationSec);
    setSession((prev) => ({
      ...prev,
      markdown: appendActionTaskToMarkdown(prev.markdown, text, newTaskOwner, elapsedLabel),
    }));
    setNewTaskText('');
    setNewTaskOwner('');
    pushToast('Action item added to Markdown notes.', 'success');
  };

  // Finalize & Polish
  const handleFinalizeNotes = async () => {
    if (!hasAnyApiKey) {
      pushToast('Add an API key in Settings to run AI Executive Polish.', 'error');
      return;
    }
    setIsFinalizing(true);
    try {
      const cur = sessionRef.current;
      pushUndoSnapshot(cur.markdown);
      const res = await window.veilnote.finalizeMeetingNotes({
        title: cur.title,
        markdown: cur.markdown,
        rollingDigest: cur.rollingDigest,
        mode: cur.mode,
        durationSec: cur.durationSec,
        screenshots: cur.screenshots.map((s) => ({
          timestamp: formatDuration(s.elapsedSec),
          title: s.title,
          summary: s.summary,
        })),
      });

      setSession((prev) => ({
        ...prev,
        markdown: res.markdown,
        tokenStats: {
          ...prev.tokenStats,
          inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
          outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
          apiCalls: prev.tokenStats.apiCalls + 1,
          estimatedCostUsd: Number(
            (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
          ),
        },
      }));
      pushActivity({
        type: 'finalize',
        message: 'Generated polished Executive Summary & final Markdown report',
        tokensUsed: res.inputTokens + res.outputTokens,
      });
      pushToast('Meeting notes polished and ready for PDF export!', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsFinalizing(false);
    }
  };

  // Live Copilot Q&A
  const handleAskCopilot = async (question: string, includeLastScreenshot: boolean) => {
    if (!hasAnyApiKey) {
      pushToast('Configure an API key in Settings to use the live Meeting Copilot.', 'error', {
        label: 'Settings',
        onClick: () => setShowSettings(true),
      });
      return;
    }
    const userMsg = {
      id: `cp_u_${Date.now()}`,
      role: 'user' as const,
      text: question,
      timestamp: new Date().toISOString(),
    };
    setSession((prev) => ({ ...prev, copilotMessages: [...prev.copilotMessages, userMsg] }));
    setIsAskingCopilot(true);

    try {
      const cur = sessionRef.current;
      const recentTranscript = cur.transcripts
        .slice(-5)
        .map((t) => `[${formatDuration(t.elapsedSec)} ${t.speaker}] ${t.compressedText}`)
        .join('\n');
      const lastShot = cur.screenshots[cur.screenshots.length - 1];

      const res = await window.veilnote.askCopilot({
        question,
        markdown: cur.markdown,
        rollingDigest: cur.rollingDigest,
        recentTranscript,
        lastScreenshotDataUrl: lastShot?.dataUrl,
        includeLastScreenshot: includeLastScreenshot && Boolean(lastShot),
        uncheckedAgenda: (cur.agendaItems || []).filter((g) => !g.done).map((g) => g.text),
        mode: cur.mode,
      });

      const assistantMsg = {
        id: `cp_a_${Date.now()}`,
        role: 'assistant' as const,
        text: res.answer,
        timestamp: new Date().toISOString(),
        tokensUsed: res.inputTokens + res.outputTokens,
      };
      setSession((prev) => ({
        ...prev,
        copilotMessages: [...prev.copilotMessages, assistantMsg],
        tokenStats: {
          ...prev.tokenStats,
          inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
          outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
          apiCalls: prev.tokenStats.apiCalls + 1,
          estimatedCostUsd: Number(
            (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
          ),
        },
      }));
      pushActivity({
        type: 'copilot',
        message: `Copilot answered: "${question.slice(0, 42)}${question.length > 42 ? '...' : ''}"`,
        tokensUsed: res.inputTokens + res.outputTokens,
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsAskingCopilot(false);
    }
  };

  // Follow-up generator
  const handleGenerateFollowUp = async (format: 'email' | 'slack' | 'tasks') => {
    if (!hasAnyApiKey) {
      pushToast('Add an API key in Settings to draft follow-up messages.', 'error');
      return;
    }
    setFollowUpModal({ format, content: '', loading: true });
    try {
      const res = await window.veilnote.generateFollowUp({
        format,
        title: session.title,
        markdown: session.markdown,
      });
      setFollowUpModal({ format, content: res.content, loading: false });
      setSession((prev) => ({
        ...prev,
        tokenStats: {
          ...prev.tokenStats,
          inputTokens: prev.tokenStats.inputTokens + res.inputTokens,
          outputTokens: prev.tokenStats.outputTokens + res.outputTokens,
          apiCalls: prev.tokenStats.apiCalls + 1,
          estimatedCostUsd: Number(
            (prev.tokenStats.estimatedCostUsd + res.estimatedCostUsd).toFixed(6)
          ),
        },
      }));
    } catch (err) {
      setFollowUpModal(null);
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  // Import Existing Audio Recording
  const handleImportAudio = async () => {
    if (!hasAnyApiKey) {
      pushToast('Add a Gemini, Groq, or OpenAI key in Settings to summarize recordings.', 'error', {
        label: 'Settings',
        onClick: () => setShowSettings(true),
      });
      return;
    }
    setIsImportingAudio(true);
    try {
      const res = await window.veilnote.importAndSummarizeAudioFile({ mode: session.mode });
      if (res.canceled) return;
      if (res.error) {
        pushToast(res.error, 'error');
        return;
      }

      const nextSession = makeNewSession(
        session.mode,
        settings.defaultAttendees,
        settings.customGlossary
      );
      nextSession.title = res.title || 'Imported Recording Summary';
      nextSession.status = 'completed';
      nextSession.markdown = res.markdown || nextSession.markdown;
      nextSession.rollingDigest = res.rollingDigest || '';
      if (res.transcript) {
        nextSession.transcripts = [
          {
            id: `tr_imp_${Date.now()}`,
            timestamp: new Date().toISOString(),
            elapsedSec: 0,
            speaker: 'Imported',
            text: res.transcript,
            compressedText: res.transcript,
            durationSec: res.durationSec || 60,
          },
        ];
      }
      nextSession.tokenStats = {
        ...EMPTY_TOKEN_STATS,
        inputTokens: res.inputTokens || 0,
        outputTokens: res.outputTokens || 0,
        savedTokensEstimate: res.savedTokensEstimate || 0,
        apiCalls: 1,
        estimatedCostUsd: res.estimatedCostUsd || 0,
      };
      nextSession.activityLog = [
        {
          id: `log_imp_${Date.now()}`,
          timestamp: new Date().toISOString(),
          type: 'finalize',
          message: `Summarized imported recording "${nextSession.title}"`,
          tokensUsed: (res.inputTokens || 0) + (res.outputTokens || 0),
          tokensSaved: res.savedTokensEstimate || 0,
        },
      ];

      setSession(nextSession);
      setAudioDataUrl(null);
      setNavView('session');
      setWorkspaceTab('preview');
      await persistSession(nextSession);
      pushToast(`Summarized "${nextSession.title}" into Markdown!`, 'success');
    } finally {
      setIsImportingAudio(false);
    }
  };

  // Interactive Demo Meeting Simulation
  const handleRunDemoMeeting = () => {
    if (isRunningDemo) return;
    demoTimersRef.current.forEach((t) => window.clearTimeout(t));
    demoTimersRef.current = [];

    const demo = makeNewSession('engineering');
    demo.title = 'Q3 Mobile Launch Sync (Interactive Demo)';
    demo.markdown = createInitialMarkdown(demo.title, 'engineering', demo.createdAt);
    setSession(demo);
    setAudioDataUrl(null);
    setNavView('session');
    setWorkspaceTab('preview');
    setIsRunningDemo(true);
    pushToast('Running live low-token demo meeting simulation...', 'info');

    let accDelay = 0;
    DEMO_MEETING_SCRIPT.forEach((step, index) => {
      accDelay += step.delayMs;
      const timerId = window.setTimeout(() => {
        const delta = buildDemoDeltaResult(step);
        const elapsedLabel = formatDuration(step.elapsedSec);

        setSession((prev) => {
          const silenceSaved = step.silenceSkipSec ? step.silenceSkipSec * 32 : 0;
          return {
            ...prev,
            durationSec: step.elapsedSec,
            status: index === DEMO_MEETING_SCRIPT.length - 1 ? 'completed' : 'recording',
            markdown: delta.skip
              ? prev.markdown
              : appendDeltaToMarkdown(prev.markdown, delta, elapsedLabel),
            rollingDigest: delta.digest || prev.rollingDigest,
            transcripts: [
              ...prev.transcripts,
              {
                id: `demo_tr_${index}`,
                timestamp: new Date().toISOString(),
                elapsedSec: step.elapsedSec,
                speaker: step.speaker,
                text: step.rawSpeech,
                compressedText: delta.transcript || step.rawSpeech,
                durationSec: 20,
              },
            ],
            tokenStats: {
              ...prev.tokenStats,
              inputTokens: prev.tokenStats.inputTokens + delta.inputTokens,
              outputTokens: prev.tokenStats.outputTokens + delta.outputTokens,
              savedTokensEstimate:
                prev.tokenStats.savedTokensEstimate + delta.savedTokensEstimate + silenceSaved,
              skippedSilentChunks:
                prev.tokenStats.skippedSilentChunks + (step.silenceSkipSec ? 1 : 0),
              audioSecondsSkippedSilence:
                prev.tokenStats.audioSecondsSkippedSilence + (step.silenceSkipSec ?? 0),
              skippedLowInfoChunks: prev.tokenStats.skippedLowInfoChunks + (delta.skip ? 1 : 0),
              apiCalls: prev.tokenStats.apiCalls + (delta.skip ? 0 : 1),
              estimatedCostUsd: Number(
                (prev.tokenStats.estimatedCostUsd + delta.estimatedCostUsd).toFixed(6)
              ),
            },
            activityLog: [
              {
                id: `demo_log_${index}`,
                timestamp: new Date().toISOString(),
                type: delta.skip ? 'skip-lowinfo' : 'summary',
                message: delta.skip
                  ? 'VAD + Importance Gate skipped small talk & 22s silence — 0 tokens spent'
                  : `Live delta summarized (${step.speaker})`,
                tokensUsed: delta.inputTokens + delta.outputTokens,
                tokensSaved: delta.savedTokensEstimate + silenceSaved,
              },
              ...prev.activityLog,
            ],
          };
        });

        if (index === DEMO_MEETING_SCRIPT.length - 1) {
          setIsRunningDemo(false);
          pushToast('Demo complete! Check Tasks tab or Export PDF.', 'success');
        }
      }, accDelay);
      demoTimersRef.current.push(timerId);
    });
  };

  // Interactive checkbox toggling
  const handleToggleMarkdownCheckbox = (checkboxIdx: number, nextChecked: boolean) => {
    setSession((prev) => {
      let seen = 0;
      const updated = prev.markdown.replace(/- \[([ xX])\]/g, (match) => {
        if (seen === checkboxIdx) {
          seen++;
          return nextChecked ? '- [x]' : '- [ ]';
        }
        seen++;
        return match;
      });
      return { ...prev, markdown: updated };
    });
  };

  // Exports
  const handleExportPdf = async () => {
    setIsExportingPdf(true);
    setShowExportMenu(false);
    try {
      const res = await window.veilnote.exportPdf({
        title: session.title,
        markdown: session.markdown,
        createdAt: session.createdAt,
        durationSec: session.durationSec,
        mode: session.mode,
        includeScreenshots: includeShotsInPdf,
        includeTranscript: includeTranscriptInPdf,
        pdfStyle,
        screenshots: session.screenshots,
        transcripts: session.transcripts,
        tokenStats: session.tokenStats,
      });
      if (!res.canceled && res.filePath) {
        pushToast('Exported polished PDF report!', 'success', {
          label: 'Show File',
          onClick: () => void window.veilnote.openPathInExplorer(res.filePath!),
        });
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleExportMarkdown = async () => {
    setShowExportMenu(false);
    const res = await window.veilnote.exportMarkdown({
      title: session.title,
      markdown: session.markdown,
    });
    if (!res.canceled && res.filePath) {
      pushToast('Saved Markdown file!', 'success', {
        label: 'Show File',
        onClick: () => void window.veilnote.openPathInExplorer(res.filePath!),
      });
    }
  };

  const handleExportDocument = async (format: 'doc' | 'txt' | 'json') => {
    setShowExportMenu(false);
    const res = await window.veilnote.exportDocument({
      format,
      title: session.title,
      markdown: session.markdown,
      sessionJson: format === 'json' ? JSON.stringify(session, null, 2) : undefined,
    });
    if (!res.canceled && res.filePath) {
      pushToast(`Exported .${format.toUpperCase()} document!`, 'success', {
        label: 'Show File',
        onClick: () => void window.veilnote.openPathInExplorer(res.filePath!),
      });
    }
  };

  const handleCopyMarkdown = async () => {
    await navigator.clipboard.writeText(session.markdown);
    setCopiedMd(true);
    pushToast('Markdown copied to clipboard.', 'success');
    window.setTimeout(() => setCopiedMd(false), 1800);
  };

  // Library actions
  const handleOpenMeeting = async (id: string) => {
    if (isRecording) {
      pushToast('Stop your active recording before switching meetings.', 'error');
      return;
    }
    const loaded = await window.veilnote.loadMeeting(id);
    if (!loaded) return;
    setSession(loaded);
    setCheckpointDismissedAt(0);
    setNavView('session');
    setWorkspaceTab('preview');
    if (loaded.audioFilePath) {
      const url = await window.veilnote.readAudioDataUrl(loaded.audioFilePath);
      setAudioDataUrl(url);
    } else {
      setAudioDataUrl(null);
    }
  };

  const handleDeleteMeeting = async (id: string) => {
    await window.veilnote.deleteMeeting(id);
    await refreshMeetings();
    if (session.id === id) {
      setSession(
        makeNewSession(settings.defaultMode, settings.defaultAttendees, settings.customGlossary)
      );
      setAudioDataUrl(null);
    }
    pushToast('Meeting deleted.', 'info');
  };

  const handleNewMeeting = () => {
    if (isRecording) {
      pushToast('Stop the current recording before starting a new meeting.', 'error');
      return;
    }
    recentPointsRef.current = [];
    setCheckpointDismissedAt(0);
    setSession(
      makeNewSession(
        settings.defaultMode,
        settings.defaultAttendees,
        settings.customGlossary,
        settings.noteTemplate
      )
    );
    setMarkdownHistory([]);
    setAudioDataUrl(null);
    setNavView('session');
    setWorkspaceTab('preview');
  };

  const filteredTranscripts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return session.transcripts;
    return session.transcripts.filter(
      (t) =>
        t.compressedText.toLowerCase().includes(q) || t.speaker.toLowerCase().includes(q)
    );
  }, [searchQuery, session.transcripts]);

  const filteredMarkdownForPreview = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return session.markdown;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return session.markdown.replace(new RegExp(`(${escaped})`, 'gi'), '**`$1`**');
  }, [searchQuery, session.markdown]);

  const visibleTasks = useMemo(() => {
    return parsedTasks.filter((t) => {
      if (taskFilter === 'open' && t.checked) return false;
      if (taskFilter === 'done' && !t.checked) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        return (
          t.text.toLowerCase().includes(q) ||
          (t.owner || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [parsedTasks, searchQuery, taskFilter]);

  // Compact Floating Black Glass HUD
  if (stealth.compactHud) {
    const latestTr = session.transcripts[session.transcripts.length - 1];
    return (
      <CompactHud
        stealth={stealth}
        isRecording={isRecording}
        isPaused={isPaused}
        isSpeaking={audioMetrics.isSpeaking}
        isCapturingScreen={isCapturingScreen}
        isCatchingUp={isCatchingUp}
        isInstantAnswering={isInstantAnswering}
        liveScreenWatch={settings.efficiency.liveScreenWatch}
        elapsedSec={session.durationSec}
        waveform={audioMetrics.waveform}
        tokenStats={session.tokenStats}
        recentBullets={recentBullets}
        latestTranscript={
          latestTr
            ? `[${latestTr.speaker}${latestTr.detectedLang ? ` · ${latestTr.detectedLang}` : ''}] ${latestTr.compressedText}`
            : undefined
        }
        onStart={() => void handleStartMeeting()}
        onPauseToggle={handlePauseToggle}
        onStop={() => void handleStopMeeting()}
        onCaptureScreen={() => void handleCaptureScreen()}
        onInstantAnswer={() => void handleInstantAnswer()}
        onCatchUp={() => void handleCatchUp()}
        onBookmark={() => handleQuickBookmark()}
        onTogglePeek={() => void handleUpdateStealth({ hudPeekNotes: !stealth.hudPeekNotes })}
        onExpand={() =>
          void handleUpdateStealth({ compactHud: false, hudPeekNotes: false })
        }
      />
    );
  }

  const totalTokens = session.tokenStats.inputTokens + session.tokenStats.outputTokens;
  const potentialTokens = totalTokens + session.tokenStats.savedTokensEstimate;
  const savedPct =
    potentialTokens > 0
      ? Math.min(98, Math.round((session.tokenStats.savedTokensEstimate / potentialTokens) * 100))
      : 0;

  // Soft checkpoint alert: ONLY alerts if user opted into a cap > 0, NEVER auto-stops!
  const cap = settings.efficiency.tokenBudgetCap;
  const showCheckpointAlert = cap > 0 && totalTokens >= cap && checkpointDismissedAt < cap;

  const frostClass = `frost-${stealth.frostStyle || 'alabaster'}`;

  return (
    <div className={`glass-app-shell ${frostClass} ${stealth.clickThrough ? 'ghost-active' : ''}`}>
      <TitleBar
        stealth={stealth}
        isRecording={isRecording}
        isPaused={isPaused}
        isSpeaking={audioMetrics.isSpeaking}
        elapsedSec={session.durationSec}
        bufferedSpeechSec={audioMetrics.bufferedSpeechSec}
        onUpdateStealth={(p) => void handleUpdateStealth(p)}
        onVerifyStealth={() => void handleVerifyStealth()}
        onOpenShortcuts={() => setShowShortcuts(true)}
      />

      <div className="workspace-body">
        {/* Left Translucent White Glass Sidebar */}
        <aside className="left-rail">
          <div className="nav-group">
            <button
              className={`nav-item ${navView === 'session' ? 'active' : ''}`}
              onClick={() => setNavView('session')}
            >
              <Radio size={15} />
              <span>Live Meeting</span>
              {isRecording && <span className="rec-dot" style={{ marginLeft: 'auto' }} />}
            </button>

            <button
              className={`nav-item ${navView === 'library' ? 'active' : ''}`}
              onClick={() => {
                setNavView('library');
                void refreshMeetings();
              }}
            >
              <Library size={15} />
              <span>Library</span>
              <span className="nav-badge">{meetingsList.length}</span>
            </button>

            <button className="nav-item" onClick={() => setShowSettings(true)}>
              <Settings size={15} />
              <span>API Keys & Stealth</span>
              {!hasAnyApiKey && (
                <span
                  className="nav-badge"
                  style={{ background: 'rgba(251,191,36,0.2)', color: '#fcd34d' }}
                >
                  Setup
                </span>
              )}
            </button>
          </div>

          {/* Live Audio Capture Card */}
          <div className="glass-card col" style={{ gap: 9 }}>
            <div className="glass-card-title" style={{ marginBottom: 0 }}>
              <span>Audio Sources</span>
              <span className="mono" style={{ fontSize: 10 }}>
                {settings.audioBitrateKbps}kbps Opus
              </span>
            </div>

            <div className="col" style={{ gap: 6 }}>
              <button
                className="glass-btn sm"
                style={{
                  justifyContent: 'space-between',
                  borderColor: captureSystem ? 'rgba(255,255,255,0.38)' : undefined,
                  background: captureSystem ? 'rgba(255,255,255,0.16)' : undefined,
                }}
                disabled={isRecording}
                onClick={() => setCaptureSystem((v) => !v)}
              >
                <span className="row" style={{ gap: 6 }}>
                  {captureSystem ? <Volume2 size={13} color="#ffffff" /> : <VolumeX size={13} />}
                  Meeting Audio
                </span>
                <span
                  style={{
                    width: 34,
                    height: 5,
                    borderRadius: 99,
                    background: 'rgba(255,255,255,0.18)',
                    overflow: 'hidden',
                  }}
                >
                  <span
                    style={{
                      display: 'block',
                      height: '100%',
                      width: `${Math.round(audioMetrics.systemLevel * 100)}%`,
                      background: '#ffffff',
                    }}
                  />
                </span>
              </button>

              <button
                className="glass-btn sm"
                style={{
                  justifyContent: 'space-between',
                  borderColor: captureMic ? 'rgba(255,255,255,0.38)' : undefined,
                  background: captureMic ? 'rgba(255,255,255,0.16)' : undefined,
                }}
                disabled={isRecording}
                onClick={() => setCaptureMic((v) => !v)}
              >
                <span className="row" style={{ gap: 6 }}>
                  {captureMic ? <Mic size={13} color="#ffffff" /> : <MicOff size={13} />}
                  My Microphone
                </span>
                <span
                  style={{
                    width: 34,
                    height: 5,
                    borderRadius: 99,
                    background: 'rgba(255,255,255,0.18)',
                    overflow: 'hidden',
                  }}
                >
                  <span
                    style={{
                      display: 'block',
                      height: '100%',
                      width: `${Math.round(audioMetrics.micLevel * 100)}%`,
                      background: '#d4d4d8',
                    }}
                  />
                </span>
              </button>
            </div>

            {/* Live Monochrome Waveform */}
            <div className="waveform-strip">
              {audioMetrics.waveform.map((val, idx) => (
                <div
                  key={idx}
                  className={`wave-bar ${!isRecording || !audioMetrics.isSpeaking ? 'idle' : ''}`}
                  style={{ height: `${Math.max(10, Math.round(val * 100))}%` }}
                />
              ))}
            </div>

            <div className="row" style={{ justifyContent: 'space-between', fontSize: 10.5 }}>
              <span className="muted">
                {isProcessingChunk
                  ? 'Extracting delta...'
                  : isRecording
                    ? audioMetrics.isSpeaking
                      ? 'VAD: Active Speech'
                      : 'VAD: Silence (0 tok)'
                    : 'Ready to listen'}
              </span>
              {isRecording && (
                <button
                  className="glass-btn sm"
                  style={{ padding: '2px 7px', fontSize: 10.5 }}
                  onClick={() => void engineRef.current?.flushNow()}
                  disabled={isProcessingChunk}
                  title="Force summarize buffered speech right now"
                >
                  Flush
                </button>
              )}
            </div>
          </div>

          {/* Live Accuracy / High Interview Preset Switcher */}
          <div className="glass-card col" style={{ gap: 7 }}>
            <div className="glass-card-title" style={{ marginBottom: 0 }}>
              <span className="row" style={{ gap: 5 }}>
                <Zap size={12} color="#f4f4f5" /> Capture Mode
              </span>
              <span className="mono" style={{ fontSize: 10, color: '#6ee7b7' }}>
                {settings.efficiency.chunkDurationSec}s
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
              {(
                [
                  { id: 'ultra-lite', label: 'Ultra-Lite' },
                  { id: 'balanced', label: 'Balanced' },
                  { id: 'detailed', label: 'Detailed' },
                  { id: 'high-realtime', label: 'High · Live' },
                ] as Array<{ id: EfficiencyPreset; label: string }>
              ).map((p) => (
                <button
                  key={p.id}
                  className={`glass-btn sm ${settings.efficiency.preset === p.id ? 'primary' : ''}`}
                  style={{ padding: '4px 6px', fontSize: 10.5 }}
                  onClick={() => void handleQuickPresetSwitch(p.id)}
                  title={
                    p.id === 'high-realtime'
                      ? 'High Mode: 7s real-time voice transcript + Live Screen Watch for interviews!'
                      : `Switch to ${p.label}`
                  }
                >
                  {p.label}
                </button>
              ))}
            </div>

            <button
              className={`glass-btn sm ${settings.efficiency.liveScreenWatch ? 'emerald' : ''}`}
              style={{ justifyContent: 'space-between', padding: '5px 8px', fontSize: 11 }}
              onClick={() =>
                void handleSaveSettings({
                  ...settings,
                  efficiency: {
                    ...settings.efficiency,
                    liveScreenWatch: !settings.efficiency.liveScreenWatch,
                  },
                })
              }
              title="Automatically watch screen changes while listening (0 tokens when unchanged)"
            >
              <span className="row" style={{ gap: 5 }}>
                <Monitor size={12} /> Live Screen Watch
              </span>
              <span className="mono" style={{ fontSize: 10 }}>
                {settings.efficiency.liveScreenWatch
                  ? `ON (${settings.efficiency.liveScreenIntervalSec || 6}s)`
                  : 'OFF'}
              </span>
            </button>

            <div className="row" style={{ justifyContent: 'space-between', fontSize: 11.5, marginTop: 2 }}>
              <span className="mono" style={{ fontWeight: 700, color: '#ffffff' }}>
                {totalTokens.toLocaleString()} tok
              </span>
              <span className="mono" style={{ color: '#6ee7b7', fontSize: 11, fontWeight: 600 }}>
                ~${session.tokenStats.estimatedCostUsd.toFixed(4)}
              </span>
            </div>
            <div className="muted" style={{ fontSize: 10 }}>
              Saved ~{session.tokenStats.savedTokensEstimate.toLocaleString()} tok ({savedPct}%) ·{' '}
              {cap === 0 ? 'No auto-stop' : `Alert @ ${(cap / 1000).toFixed(0)}k`}
            </div>
          </div>

          {/* Quick Actions */}
          <div className="col" style={{ marginTop: 'auto', gap: 6 }}>
            <button className="glass-btn sm" onClick={handleNewMeeting}>
              <Plus size={13} /> New Meeting
            </button>
            <button
              className="glass-btn sm"
              onClick={() => void handleImportAudio()}
              disabled={isImportingAudio}
            >
              {isImportingAudio ? <Loader2 size={13} className="spin" /> : <Upload size={13} />}
              Summarize Recording File
            </button>
            <button
              className="glass-btn sm"
              onClick={handleRunDemoMeeting}
              disabled={isRunningDemo}
            >
              <Sparkles size={13} color="#f4f4f5" />
              {isRunningDemo ? 'Demo Running...' : 'Try Demo Meeting'}
            </button>
          </div>
        </aside>

        {/* Center Workspace */}
        {navView === 'library' ? (
          <main className="center-stage">
            <LibraryView
              meetings={meetingsList}
              activeMeetingId={session.id}
              onSelectMeeting={(id) => void handleOpenMeeting(id)}
              onDeleteMeeting={(id) => void handleDeleteMeeting(id)}
              onNewMeeting={handleNewMeeting}
            />
          </main>
        ) : (
          <main className="center-stage">
            {/* Onboarding quick strip when no API key is saved */}
            {!hasAnyApiKey && (
              <div
                style={{
                  padding: '9px 16px',
                  background: 'rgba(255, 255, 255, 0.08)',
                  borderBottom: '1px solid rgba(255,255,255,0.12)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  fontSize: 12,
                }}
              >
                <div className="row" style={{ gap: 8 }}>
                  <KeyRound size={14} color="#ffffff" />
                  <span>
                    Connect an API key (<strong>Gemini</strong>, <strong>Groq</strong>,{' '}
                    <strong>OpenAI</strong>, or <strong>Claude</strong>) for live AI summarization —
                    or click <strong>Try Demo Meeting</strong> right away.
                  </span>
                </div>
                <button className="glass-btn primary sm" onClick={() => setShowSettings(true)}>
                  Add API Key
                </button>
              </div>
            )}

            {/* Soft Token Checkpoint Banner — NEVER stops automatically, user decides! */}
            {showCheckpointAlert && (
              <div className="checkpoint-banner">
                <div className="row" style={{ gap: 8 }}>
                  <AlertTriangle size={15} color="#fbbf24" />
                  <span>
                    <strong>Checkpoint reached:</strong> {totalTokens.toLocaleString()} tokens used
                    (~${session.tokenStats.estimatedCostUsd.toFixed(4)}). Live listening is{' '}
                    <strong>still active</strong> — you decide when to stop.
                  </span>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    className="glass-btn sm"
                    onClick={() => {
                      void handleSaveSettings({
                        ...settings,
                        efficiency: { ...settings.efficiency, tokenBudgetCap: cap + 100000 },
                      });
                    }}
                  >
                    +100k More
                  </button>
                  <button
                    className="glass-btn sm"
                    onClick={() => {
                      setCheckpointDismissedAt(cap);
                      void handleSaveSettings({
                        ...settings,
                        efficiency: { ...settings.efficiency, tokenBudgetCap: 0 },
                      });
                    }}
                  >
                    Unlimited
                  </button>
                  {isRecording && (
                    <button
                      className="glass-btn danger sm"
                      onClick={() => void handleStopMeeting()}
                    >
                      Stop Meeting
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Primary Meeting Action Toolbar */}
            <div className="session-toolbar">
              <div className="row" style={{ flex: 1, minWidth: 250, gap: 6 }}>
                <input
                  className="title-input"
                  value={session.title}
                  onChange={(e) => setSession((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="Meeting title..."
                />
                <button
                  className="icon-btn"
                  onClick={() => void handleGenerateTitle()}
                  disabled={isNamingTitle}
                  title="Auto-generate smart meeting title from notes"
                >
                  {isNamingTitle ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
                </button>

                <select
                  className="glass-select"
                  value={session.mode}
                  onChange={(e) =>
                    setSession((prev) => ({ ...prev, mode: e.target.value as MeetingMode }))
                  }
                  title="Meeting AI Extraction Focus"
                >
                  {(Object.keys(MEETING_MODE_META) as MeetingMode[]).map((m) => (
                    <option key={m} value={m}>
                      {MEETING_MODE_META[m].short}
                    </option>
                  ))}
                </select>

                {/* Quick Multilingual Selector Popover */}
                <div style={{ position: 'relative' }}>
                  <button
                    className="glass-btn sm"
                    style={{ padding: '5px 8px', fontSize: 11 }}
                    onClick={() => setShowLangPopover((v) => !v)}
                    title="Change spoken input language & output notes language"
                  >
                    <Globe size={12} />
                    <span className="mono" style={{ textTransform: 'uppercase' }}>
                      {settings.language === 'auto' ? 'Auto' : settings.language}→
                      {settings.outputLanguage === 'same' ? 'Same' : settings.outputLanguage}
                    </span>
                  </button>
                  {showLangPopover && (
                    <div className="glass-popover col" style={{ width: 265, left: 0, right: 'auto' }}>
                      <div className="glass-card-title" style={{ marginBottom: 2 }}>
                        <span>Multilingual Settings</span>
                        <button
                          className="icon-btn"
                          style={{ width: 20, height: 20 }}
                          onClick={() => setShowLangPopover(false)}
                        >
                          <X size={12} />
                        </button>
                      </div>
                      <label className="muted" style={{ fontSize: 10.5 }}>
                        Spoken Input Language
                      </label>
                      <select
                        className="glass-select"
                        value={settings.language || 'auto'}
                        onChange={(e) =>
                          void handleSaveSettings({ ...settings, language: e.target.value })
                        }
                      >
                        {INPUT_LANGUAGES.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                      <label className="muted" style={{ fontSize: 10.5 }}>
                        Output Notes Language
                      </label>
                      <select
                        className="glass-select"
                        value={settings.outputLanguage || 'same'}
                        onChange={(e) =>
                          void handleSaveSettings({ ...settings, outputLanguage: e.target.value })
                        }
                      >
                        {OUTPUT_LANGUAGES.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                      <label className="muted" style={{ fontSize: 10.5 }}>
                        Note Structure Template
                      </label>
                      <select
                        className="glass-select"
                        value={session.noteTemplate || settings.noteTemplate || 'structured'}
                        onChange={(e) => {
                          const tpl = e.target.value as NoteTemplate;
                          setSession((prev) => ({ ...prev, noteTemplate: tpl }));
                          void handleSaveSettings({ ...settings, noteTemplate: tpl });
                        }}
                      >
                        {(Object.keys(NOTE_TEMPLATE_META) as NoteTemplate[]).map((t) => (
                          <option key={t} value={t}>
                            {NOTE_TEMPLATE_META[t].label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {/* Pre-Meeting Agenda & Goal Tracker Popover */}
                <div style={{ position: 'relative' }}>
                  <button
                    className={`glass-btn sm ${(session.agendaItems?.length || 0) > 0 ? 'emerald' : ''}`}
                    style={{ padding: '5px 8px', fontSize: 11 }}
                    onClick={() => setShowAgendaPopover((v) => !v)}
                    title="Set your meeting agenda & talking goals — Copilot reminds you if any goal is uncovered"
                  >
                    <Target size={12} />
                    <span>
                      Goals
                      {(session.agendaItems?.length || 0) > 0
                        ? ` ${(session.agendaItems || []).filter((g) => g.done).length}/${session.agendaItems!.length}`
                        : ''}
                    </span>
                  </button>
                  {showAgendaPopover && (
                    <div className="glass-popover col" style={{ width: 310, left: 0, right: 'auto' }}>
                      <div className="glass-card-title" style={{ marginBottom: 2 }}>
                        <span>Pre-Meeting Goals &amp; Agenda</span>
                        <button
                          className="icon-btn"
                          style={{ width: 20, height: 20 }}
                          onClick={() => setShowAgendaPopover(false)}
                        >
                          <X size={12} />
                        </button>
                      </div>
                      <p className="muted" style={{ fontSize: 11, lineHeight: 1.4 }}>
                        Track topics you want to cover. Unchecked goals guide Copilot &amp; What to Say.
                      </p>
                      <div className="row" style={{ gap: 5 }}>
                        <input
                          className="glass-input"
                          style={{ flex: 1, padding: '5px 8px' }}
                          placeholder="e.g. Confirm budget & deadline"
                          value={newAgendaText}
                          onChange={(e) => setNewAgendaText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && newAgendaText.trim()) {
                              const item = {
                                id: `ag_${Date.now()}`,
                                text: newAgendaText.trim(),
                                done: false,
                              };
                              setSession((prev) => ({
                                ...prev,
                                agendaItems: [...(prev.agendaItems || []), item],
                              }));
                              setNewAgendaText('');
                            }
                          }}
                        />
                        <button
                          className="glass-btn primary sm"
                          disabled={!newAgendaText.trim()}
                          onClick={() => {
                            const item = {
                              id: `ag_${Date.now()}`,
                              text: newAgendaText.trim(),
                              done: false,
                            };
                            setSession((prev) => ({
                              ...prev,
                              agendaItems: [...(prev.agendaItems || []), item],
                            }));
                            setNewAgendaText('');
                          }}
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                      <div className="col" style={{ maxHeight: 180, overflowY: 'auto', gap: 5 }}>
                        {(session.agendaItems || []).map((g) => (
                          <div
                            key={g.id}
                            className="row"
                            style={{
                              justifyContent: 'space-between',
                              padding: '5px 8px',
                              borderRadius: 8,
                              background: 'rgba(255,255,255,0.05)',
                              fontSize: 12,
                            }}
                          >
                            <label
                              className="row"
                              style={{
                                flex: 1,
                                cursor: 'pointer',
                                textDecoration: g.done ? 'line-through' : 'none',
                                opacity: g.done ? 0.55 : 1,
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={g.done}
                                onChange={(e) =>
                                  setSession((prev) => ({
                                    ...prev,
                                    agendaItems: (prev.agendaItems || []).map((x) =>
                                      x.id === g.id ? { ...x, done: e.target.checked } : x
                                    ),
                                  }))
                                }
                                style={{ accentColor: '#ffffff' }}
                              />
                              <span>{g.text}</span>
                            </label>
                            <button
                              className="icon-btn"
                              style={{ width: 20, height: 20 }}
                              onClick={() =>
                                setSession((prev) => ({
                                  ...prev,
                                  agendaItems: (prev.agendaItems || []).filter((x) => x.id !== g.id),
                                }))
                              }
                            >
                              <X size={11} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Per-Meeting Attendees & Glossary Popover */}
                <div style={{ position: 'relative' }}>
                  <button
                    className={`icon-btn ${session.attendees || session.glossary ? 'active' : ''}`}
                    onClick={() => setShowContextPopover((v) => !v)}
                    title="Set Attendees & Custom Dictionary for this meeting"
                  >
                    <Users size={14} />
                  </button>
                  {showContextPopover && (
                    <div className="glass-popover col" style={{ width: 295, left: 0, right: 'auto' }}>
                      <div className="glass-card-title" style={{ marginBottom: 2 }}>
                        <span>Meeting People & Terms</span>
                        <button
                          className="icon-btn"
                          style={{ width: 22, height: 22 }}
                          onClick={() => setShowContextPopover(false)}
                        >
                          <X size={13} />
                        </button>
                      </div>
                      <input
                        className="glass-input"
                        placeholder="Attendees: e.g. Alex, Maya, Sam"
                        value={session.attendees || ''}
                        onChange={(e) =>
                          setSession((prev) => ({ ...prev, attendees: e.target.value }))
                        }
                      />
                      <textarea
                        className="glass-textarea"
                        rows={2}
                        placeholder="Terms / acronyms: e.g. SOC2, PKCE, ARR"
                        value={session.glossary || ''}
                        onChange={(e) =>
                          setSession((prev) => ({ ...prev, glossary: e.target.value }))
                        }
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {!isRecording ? (
                  <button
                    className="glass-btn primary"
                    onClick={() => void handleStartMeeting()}
                  >
                    <Mic size={14} /> Start Listening
                  </button>
                ) : (
                  <>
                    <button className="glass-btn" onClick={handlePauseToggle}>
                      {isPaused ? <Play size={14} /> : <Pause size={14} />}
                      {isPaused ? 'Resume' : 'Pause'}
                    </button>
                    <button
                      className="glass-btn danger"
                      onClick={() => void handleStopMeeting()}
                    >
                      <Square size={13} /> Stop
                    </button>
                  </>
                )}

                {/* Instant Screen + Voice Interview Answer Button */}
                <button
                  className="glass-btn"
                  style={{
                    borderColor: 'rgba(255,255,255,0.34)',
                    background: 'rgba(255,255,255,0.12)',
                  }}
                  onClick={() => void handleInstantAnswer()}
                  disabled={isInstantAnswering}
                  title="Analyze live screen + last 90s voice transcript to answer immediately (Ctrl+Shift+A)"
                >
                  {isInstantAnswering ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <Zap size={14} />
                  )}
                  <span>Answer Now</span>
                </button>

                {/* Stealth Screenshot Context Button + Source Picker */}
                <div style={{ position: 'relative', display: 'inline-flex' }}>
                  <button
                    className="glass-btn emerald"
                    style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
                    onClick={() => void handleCaptureScreen()}
                    disabled={isCapturingScreen}
                    title="Invisibly capture screen & extract AI context (Ctrl+Shift+S)"
                  >
                    {isCapturingScreen ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <Camera size={14} />
                    )}
                    <span>Snap Screen</span>
                  </button>
                  <button
                    className="glass-btn emerald"
                    style={{
                      borderTopLeftRadius: 0,
                      borderBottomLeftRadius: 0,
                      borderLeft: 'none',
                      padding: '7px 7px',
                    }}
                    onClick={() => void handleOpenSourcePicker()}
                    title="Pick specific display/window or add focus hint"
                  >
                    <ChevronDown size={13} />
                  </button>

                  {showSourcePicker && (
                    <div className="glass-popover col" style={{ width: 310 }}>
                      <div className="glass-card-title" style={{ marginBottom: 4 }}>
                        <span>Stealth Screen Context</span>
                        <button
                          className="icon-btn"
                          style={{ width: 22, height: 22 }}
                          onClick={() => setShowSourcePicker(false)}
                        >
                          <X size={13} />
                        </button>
                      </div>
                      <input
                        className="glass-input"
                        placeholder="Optional hint (e.g. 'Read pricing chart')"
                        value={screenshotHint}
                        onChange={(e) => setScreenshotHint(e.target.value)}
                      />
                      <div style={{ maxHeight: 220, overflowY: 'auto' }} className="col">
                        {displaySources.map((src) => (
                          <button
                            key={src.id}
                            className="glass-btn sm"
                            style={{
                              justifyContent: 'flex-start',
                              padding: 6,
                              borderColor:
                                selectedSourceId === src.id ? 'rgba(255,255,255,0.45)' : undefined,
                            }}
                            onClick={() => {
                              setSelectedSourceId(src.id);
                              void handleCaptureScreen(src.id);
                            }}
                          >
                            <img
                              src={src.thumbnailDataUrl}
                              alt=""
                              style={{
                                width: 46,
                                height: 28,
                                objectFit: 'cover',
                                borderRadius: 4,
                                flexShrink: 0,
                              }}
                            />
                            <span
                              style={{
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {src.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <button
                  className="icon-btn"
                  onClick={() => void handleCatchUp()}
                  disabled={isCatchingUp}
                  title="Catch Me Up — 3-bullet recap of what you just missed (Ctrl+Shift+C)"
                >
                  {isCatchingUp ? <Loader2 size={14} className="spin" /> : <History size={14} />}
                </button>

                <button
                  className="icon-btn"
                  onClick={() => handleQuickBookmark()}
                  title="Bookmark important moment (Ctrl+Shift+M)"
                >
                  <Bookmark size={14} />
                </button>

                <button
                  className={`icon-btn ${showSearchBar ? 'active' : ''}`}
                  onClick={() => {
                    setShowSearchBar((v) => !v);
                    if (showSearchBar) setSearchQuery('');
                  }}
                  title="Search notes, tasks, and transcript (Ctrl+F)"
                >
                  <Search size={14} />
                </button>

                <button
                  className="icon-btn"
                  onClick={() => setShowRightDrawer((v) => !v)}
                  title={showRightDrawer ? 'Hide Copilot & Token Panel' : 'Show Copilot & Token Panel'}
                >
                  {showRightDrawer ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
                </button>
              </div>
            </div>

            {/* Optional Search Bar */}
            {showSearchBar && (
              <div
                style={{
                  padding: '7px 16px',
                  borderBottom: '1px solid rgba(255,255,255,0.08)',
                  background: 'rgba(255,255,255,0.04)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <Search size={13} color="#a1a1aa" />
                <input
                  className="glass-input"
                  style={{ flex: 1, padding: '4px 9px' }}
                  placeholder="Filter notes, tasks, or transcript..."
                  value={searchQuery}
                  autoFocus
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button className="glass-btn sm" onClick={() => setSearchQuery('')}>
                    Clear
                  </button>
                )}
              </div>
            )}

            {instantAnswerOverlay && (
              <div
                style={{
                  margin: '10px 16px 0',
                  padding: '13px 16px',
                  borderRadius: 14,
                  background: 'rgba(14,14,18,0.96)',
                  border: '1px solid rgba(255,255,255,0.28)',
                  boxShadow: '0 10px 30px rgba(0,0,0,0.55)',
                  userSelect: 'text',
                }}
              >
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 7 }}>
                  <div className="row" style={{ gap: 7 }}>
                    <Zap size={14} color="#ffffff" />
                    <strong style={{ fontSize: 13, color: '#ffffff' }}>
                      Instant Live Answer
                    </strong>
                    <span className="glass-pill stealth-on" style={{ fontSize: 10, padding: '1px 7px' }}>
                      {instantAnswerOverlay.screenshotUsed ? 'Live Screen + Voice' : 'Live Voice'}
                    </span>
                  </div>
                  <div className="row" style={{ gap: 4 }}>
                    <button
                      className="glass-btn sm"
                      onClick={() => {
                        const txt = `${instantAnswerOverlay.directAnswer}\n\n${instantAnswerOverlay.keyPoints.map((k) => `- ${k}`).join('\n')}${instantAnswerOverlay.codeOrExample ? `\n\n${instantAnswerOverlay.codeOrExample}` : ''}`;
                        void navigator.clipboard.writeText(txt);
                        pushToast('Copied answer to clipboard.', 'success');
                      }}
                    >
                      <Copy size={11} /> Copy
                    </button>
                    <button
                      className="glass-btn sm"
                      onClick={() => {
                        const label = formatDuration(session.durationSec);
                        const addition = `\n- \`[${label}]\` **Q:** ${instantAnswerOverlay.detectedQuestion}\n  - **Answer:** ${instantAnswerOverlay.directAnswer}\n`;
                        setSession((prev) => ({
                          ...prev,
                          markdown: `${prev.markdown.trimEnd()}${addition}`,
                        }));
                        pushToast('Added Q&A to meeting notes.', 'success');
                      }}
                    >
                      <Plus size={11} /> Add to Notes
                    </button>
                    <button
                      className="icon-btn"
                      style={{ width: 22, height: 22 }}
                      onClick={() => setInstantAnswerOverlay(null)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    fontSize: 11.5,
                    color: '#a1a1aa',
                    marginBottom: 6,
                    fontWeight: 600,
                  }}
                >
                  Detected: {instantAnswerOverlay.detectedQuestion}
                </div>
                <p
                  style={{
                    fontSize: 13,
                    lineHeight: 1.55,
                    color: '#ffffff',
                    marginBottom: 8,
                    padding: '8px 10px',
                    borderRadius: 9,
                    background: 'rgba(255,255,255,0.06)',
                  }}
                >
                  {instantAnswerOverlay.directAnswer}
                </p>

                {instantAnswerOverlay.keyPoints.length > 0 && (
                  <ul
                    style={{
                      paddingLeft: 18,
                      fontSize: 12,
                      color: '#e4e4e7',
                      lineHeight: 1.5,
                      marginBottom: instantAnswerOverlay.codeOrExample ? 8 : 4,
                    }}
                  >
                    {instantAnswerOverlay.keyPoints.map((kp, i) => (
                      <li key={i}>{kp}</li>
                    ))}
                  </ul>
                )}

                {instantAnswerOverlay.codeOrExample && (
                  <pre
                    className="mono"
                    style={{
                      padding: '9px 11px',
                      borderRadius: 9,
                      background: 'rgba(0,0,0,0.65)',
                      border: '1px solid rgba(255,255,255,0.12)',
                      fontSize: 11.5,
                      color: '#f4f4f5',
                      overflowX: 'auto',
                      marginBottom: 6,
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    {instantAnswerOverlay.codeOrExample}
                  </pre>
                )}

                {instantAnswerOverlay.followUp && (
                  <div style={{ fontSize: 11.5, color: '#6ee7b7', marginTop: 4 }}>
                    <strong>Smart follow-up to ask:</strong> {instantAnswerOverlay.followUp}
                  </div>
                )}
              </div>
            )}

            {/* Inline Catch-Me-Up / Smart Replies Glass Cards */}
            {catchUpOverlay && (
              <div
                style={{
                  margin: '10px 16px 0',
                  padding: '11px 14px',
                  borderRadius: 14,
                  background: 'rgba(18,18,22,0.92)',
                  border: '1px solid rgba(255,255,255,0.18)',
                  boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                }}
              >
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 5 }}>
                  <div className="row" style={{ gap: 6 }}>
                    <History size={14} color="#ffffff" />
                    <strong style={{ fontSize: 12.5, color: '#ffffff' }}>Catch-Me-Up Recap</strong>
                  </div>
                  <button
                    className="icon-btn"
                    style={{ width: 22, height: 22 }}
                    onClick={() => setCatchUpOverlay(null)}
                  >
                    <X size={13} />
                  </button>
                </div>
                <p style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 5, color: '#f4f4f5' }}>
                  {catchUpOverlay.oneLiner}
                </p>
                <ul style={{ paddingLeft: 18, fontSize: 12, color: '#d4d4d8', lineHeight: 1.5 }}>
                  {catchUpOverlay.bullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>
            )}

            {replyOverlay && (
              <div
                style={{
                  margin: '10px 16px 0',
                  padding: '11px 14px',
                  borderRadius: 14,
                  background: 'rgba(18,18,22,0.92)',
                  border: '1px solid rgba(255,255,255,0.18)',
                  boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                }}
              >
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 7 }}>
                  <div className="row" style={{ gap: 6 }}>
                    <MessageSquareQuote size={14} color="#ffffff" />
                    <strong style={{ fontSize: 12.5, color: '#ffffff' }}>What You Can Say Right Now</strong>
                  </div>
                  <button
                    className="icon-btn"
                    style={{ width: 22, height: 22 }}
                    onClick={() => setReplyOverlay(null)}
                  >
                    <X size={13} />
                  </button>
                </div>
                <div className="col" style={{ gap: 6 }}>
                  {replyOverlay.map((s, i) => (
                    <div
                      key={i}
                      className="row"
                      style={{
                        justifyContent: 'space-between',
                        padding: '8px 10px',
                        borderRadius: 10,
                        background: 'rgba(255,255,255,0.07)',
                        border: '1px solid rgba(255,255,255,0.1)',
                        color: '#f4f4f5',
                        alignItems: 'flex-start',
                      }}
                    >
                      <div style={{ fontSize: 12, lineHeight: 1.45 }}>
                        <span
                          className="glass-pill"
                          style={{ fontSize: 10, padding: '1px 7px', marginRight: 6 }}
                        >
                          {s.label}
                        </span>
                        {s.text}
                      </div>
                      <button
                        className="icon-btn"
                        style={{ width: 24, height: 24, flexShrink: 0 }}
                        title="Copy"
                        onClick={() => {
                          void navigator.clipboard.writeText(s.text);
                          pushToast('Copied talking point.', 'success');
                        }}
                      >
                        <Copy size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Sub-tabs & Export Bar */}
            <div className="tabs-bar">
              <div className="tab-pills">
                <button
                  className={`tab-pill ${workspaceTab === 'preview' ? 'active' : ''}`}
                  onClick={() => setWorkspaceTab('preview')}
                >
                  <FileText size={12.5} /> Notes
                </button>
                <button
                  className={`tab-pill ${workspaceTab === 'tasks' ? 'active' : ''}`}
                  onClick={() => setWorkspaceTab('tasks')}
                >
                  <CheckSquare size={12.5} /> Tasks ({openTasksCount})
                </button>
                <button
                  className={`tab-pill ${workspaceTab === 'edit' ? 'active' : ''}`}
                  onClick={() => setWorkspaceTab('edit')}
                >
                  Markdown
                </button>
                <button
                  className={`tab-pill ${workspaceTab === 'transcript' ? 'active' : ''}`}
                  onClick={() => setWorkspaceTab('transcript')}
                >
                  <Headphones size={12.5} /> Transcript ({session.transcripts.length})
                </button>
                <button
                  className={`tab-pill ${workspaceTab === 'screenshots' ? 'active' : ''}`}
                  onClick={() => setWorkspaceTab('screenshots')}
                >
                  <ImageIcon size={12.5} /> Screens ({session.screenshots.length})
                </button>
              </div>

              <div className="row" style={{ gap: 6 }}>
                {workspaceTab === 'preview' && (
                  <button
                    className={`glass-btn sm ${splitLiveTranscript ? 'primary' : ''}`}
                    onClick={() => setSplitLiveTranscript((v) => !v)}
                    title="View live real-time voice transcript side-by-side with Markdown notes"
                  >
                    <Columns2 size={12} /> Split Live
                  </button>
                )}

                {/* Note Tools Dropdown (Fact-Check, Translate, Expand, Condense, Flashcards, Glossary, Undo) */}
                <div style={{ position: 'relative' }}>
                  <button
                    className="glass-btn sm"
                    onClick={() => setShowNoteTools((v) => !v)}
                    disabled={isAuditingNotes || isTranslating || isRefining}
                    title="Fact-check hallucinations, translate notes, flashcards, glossary & undo"
                  >
                    {isAuditingNotes || isTranslating || isRefining ? (
                      <Loader2 size={12} className="spin" />
                    ) : (
                      <ShieldCheck size={12} />
                    )}
                    Note Tools
                    <ChevronDown size={11} />
                  </button>

                  {showNoteTools && (
                    <div className="glass-popover col" style={{ width: 268, gap: 6 }}>
                      <div className="glass-card-title" style={{ marginBottom: 0 }}>
                        <span>Grounded Note Tools</span>
                        <button
                          className="icon-btn"
                          style={{ width: 20, height: 20 }}
                          onClick={() => setShowNoteTools(false)}
                        >
                          <X size={12} />
                        </button>
                      </div>

                      <button
                        className="glass-btn emerald sm"
                        style={{ justifyContent: 'flex-start' }}
                        onClick={() => void handleAuditNotes()}
                      >
                        <ShieldCheck size={12} /> Fact-Check &amp; Remove Hallucinations
                      </button>

                      <button
                        className="glass-btn sm"
                        style={{ justifyContent: 'flex-start' }}
                        onClick={() => void handleRefineNotes('expand')}
                      >
                        <Sparkles size={12} /> Enrich Bullets from Transcript
                      </button>

                      <button
                        className="glass-btn sm"
                        style={{ justifyContent: 'flex-start' }}
                        onClick={() => void handleRefineNotes('condense')}
                      >
                        <FileText size={12} /> Condense to 1-Page Executive Brief
                      </button>

                      <button
                        className="glass-btn sm"
                        style={{ justifyContent: 'flex-start' }}
                        onClick={() => void handleRefineNotes('flashcards')}
                      >
                        <Bookmark size={12} /> Append Study Flashcards / Q&amp;A
                      </button>

                      <button
                        className="glass-btn sm"
                        style={{ justifyContent: 'flex-start' }}
                        onClick={() => void handleRefineNotes('glossary')}
                      >
                        <Globe size={12} /> Append Key Terms Glossary Table
                      </button>

                      <button
                        className="glass-btn sm"
                        style={{ justifyContent: 'flex-start' }}
                        onClick={handleInsertChapterBreak}
                      >
                        <Plus size={12} /> Insert Topic Chapter Break (0 tok)
                      </button>

                      <div style={{ height: 1, background: 'rgba(255,255,255,0.12)' }} />

                      <div className="row" style={{ gap: 5 }}>
                        <select
                          className="glass-select"
                          style={{ flex: 1, padding: '4px 7px', fontSize: 11.5 }}
                          value={translateTargetLang}
                          onChange={(e) => setTranslateTargetLang(e.target.value)}
                        >
                          {OUTPUT_LANGUAGES.filter((l) => l.code !== 'same').map((l) => (
                            <option key={l.code} value={l.code}>
                              {l.nativeName}
                            </option>
                          ))}
                        </select>
                        <button
                          className="glass-btn sm"
                          onClick={() => void handleTranslateNotes(translateTargetLang)}
                        >
                          <Languages size={12} /> Translate
                        </button>
                      </div>

                      {markdownHistory.length > 0 && (
                        <button
                          className="glass-btn sm"
                          style={{ justifyContent: 'flex-start' }}
                          onClick={() => {
                            setShowNoteTools(false);
                            handleUndoMarkdown();
                          }}
                        >
                          <RotateCcw size={12} /> Undo Last Change ({markdownHistory.length})
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <button
                  className="glass-btn sm"
                  onClick={() => void handleFinalizeNotes()}
                  disabled={isFinalizing}
                  title="Synthesize a polished Executive Summary & deduplicated final notes"
                >
                  {isFinalizing ? <Loader2 size={12} className="spin" /> : <Wand2 size={12} />}
                  Polish
                </button>

                <button
                  className="glass-btn sm"
                  onClick={() => void handleGenerateFollowUp('email')}
                  title="Draft Follow-Up Email, Slack Recap, or Task List"
                >
                  <Mail size={12} /> Follow-Up
                </button>

                <button
                  className="glass-btn sm"
                  onClick={() => void handleCopyMarkdown()}
                  title="Copy Markdown"
                >
                  {copiedMd ? <Check size={12} color="#059669" /> : <Copy size={12} />}
                  Copy
                </button>

                {/* Split Export PDF + More Formats Popover */}
                <div style={{ position: 'relative', display: 'inline-flex' }}>
                  <button
                    className="glass-btn primary sm"
                    style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
                    onClick={() => void handleExportPdf()}
                    disabled={isExportingPdf}
                    title="Export crisp PDF report"
                  >
                    {isExportingPdf ? (
                      <Loader2 size={12} className="spin" />
                    ) : (
                      <FileDown size={12} />
                    )}
                    Export PDF
                  </button>
                  <button
                    className="glass-btn primary sm"
                    style={{
                      borderTopLeftRadius: 0,
                      borderBottomLeftRadius: 0,
                      borderLeft: '1px solid rgba(255,255,255,0.2)',
                      padding: '5px 6px',
                    }}
                    onClick={() => setShowExportMenu((v) => !v)}
                    title="PDF options & more export formats (.md, .doc, .txt, .json)"
                  >
                    <ChevronDown size={12} />
                  </button>

                  {showExportMenu && (
                    <div className="glass-popover col" style={{ width: 252, gap: 8 }}>
                      <div className="glass-card-title" style={{ marginBottom: 0 }}>
                        <span>Export Options</span>
                        <button
                          className="icon-btn"
                          style={{ width: 20, height: 20 }}
                          onClick={() => setShowExportMenu(false)}
                        >
                          <X size={12} />
                        </button>
                      </div>

                      <div className="row" style={{ gap: 4 }}>
                        <button
                          className={`glass-btn sm ${pdfStyle === 'executive' ? 'primary' : ''}`}
                          style={{ flex: 1 }}
                          onClick={() => setPdfStyle('executive')}
                        >
                          Executive PDF
                        </button>
                        <button
                          className={`glass-btn sm ${pdfStyle === 'compact' ? 'primary' : ''}`}
                          style={{ flex: 1 }}
                          onClick={() => setPdfStyle('compact')}
                        >
                          Compact PDF
                        </button>
                      </div>

                      <label className="row" style={{ fontSize: 11.5, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={includeShotsInPdf}
                          onChange={(e) => setIncludeShotsInPdf(e.target.checked)}
                          style={{ accentColor: '#ffffff' }}
                        />
                        Include screenshots appendix
                      </label>

                      <label className="row" style={{ fontSize: 11.5, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={includeTranscriptInPdf}
                          onChange={(e) => setIncludeTranscriptInPdf(e.target.checked)}
                          style={{ accentColor: '#ffffff' }}
                        />
                        Include compressed transcript
                      </label>

                      <div style={{ height: 1, background: 'rgba(255,255,255,0.12)' }} />

                      <button
                        className="glass-btn sm"
                        style={{ justifyContent: 'flex-start' }}
                        onClick={() => void handleExportMarkdown()}
                      >
                        <Download size={12} /> Export Markdown (.md)
                      </button>
                      <button
                        className="glass-btn sm"
                        style={{ justifyContent: 'flex-start' }}
                        onClick={() => void handleExportDocument('doc')}
                      >
                        <FileText size={12} /> Export Word (.doc)
                      </button>
                      <button
                        className="glass-btn sm"
                        style={{ justifyContent: 'flex-start' }}
                        onClick={() => void handleExportDocument('txt')}
                      >
                        <FileText size={12} /> Export Plain Text (.txt)
                      </button>
                      <button
                        className="glass-btn sm"
                        style={{ justifyContent: 'flex-start' }}
                        onClick={() => void handleExportDocument('json')}
                      >
                        <Download size={12} /> Export Full Backup (.json)
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Active Workspace Canvas */}
            {workspaceTab === 'preview' &&
              (splitLiveTranscript ? (
                <div
                  style={{
                    flex: 1,
                    minHeight: 0,
                    display: 'grid',
                    gridTemplateColumns: 'minmax(240px, 38%) 1fr',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      borderRight: '1px solid rgba(255,255,255,0.08)',
                      padding: '12px 14px',
                      overflowY: 'auto',
                      background: 'rgba(0,0,0,0.2)',
                      userSelect: 'text',
                    }}
                    className="col"
                  >
                    <div className="glass-card-title" style={{ marginBottom: 4 }}>
                      <span className="row" style={{ gap: 6 }}>
                        {isRecording && !isPaused && <span className="rec-dot" />}
                        Live Voice Transcript
                      </span>
                      <span className="mono">{session.transcripts.length}</span>
                    </div>
                    {filteredTranscripts.length === 0 ? (
                      <p className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                        Start listening in <strong>High · Live</strong> mode to see real-time
                        multilingual speech transcripts stream here every few seconds.
                      </p>
                    ) : (
                      [...filteredTranscripts].reverse().map((t) => (
                        <div
                          key={t.id}
                          style={{
                            padding: '8px 10px',
                            borderRadius: 10,
                            background: 'rgba(255,255,255,0.045)',
                            border: '1px solid rgba(255,255,255,0.08)',
                          }}
                        >
                          <div
                            className="row"
                            style={{ justifyContent: 'space-between', marginBottom: 3 }}
                          >
                            <div className="row" style={{ gap: 5 }}>
                              <span
                                className="glass-pill"
                                style={{ fontSize: 9.5, padding: '1px 6px' }}
                              >
                                {t.speaker}
                              </span>
                              {t.detectedLang && (
                                <span
                                  className="glass-pill"
                                  style={{
                                    fontSize: 9.5,
                                    padding: '1px 6px',
                                    color: '#a1a1aa',
                                  }}
                                >
                                  {t.detectedLang}
                                </span>
                              )}
                            </div>
                            <span className="mono muted" style={{ fontSize: 10 }}>
                              {formatDuration(t.elapsedSec)}
                            </span>
                          </div>
                          <div style={{ fontSize: 12, lineHeight: 1.48, color: '#f4f4f5' }}>
                            {t.compressedText}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="notes-canvas">
                    <MarkdownViewer
                      markdown={filteredMarkdownForPreview}
                      onToggleCheckbox={handleToggleMarkdownCheckbox}
                    />
                  </div>
                </div>
              ) : (
                <div className="notes-canvas">
                  <MarkdownViewer
                    markdown={filteredMarkdownForPreview}
                    onToggleCheckbox={handleToggleMarkdownCheckbox}
                  />
                </div>
              ))}

            {workspaceTab === 'tasks' && (
              <div className="notes-canvas">
                <div style={{ maxWidth: 820, margin: '0 auto' }} className="col">
                  <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                    <div>
                      <strong style={{ fontSize: 15 }}>Action Items Tracker</strong>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {parsedTasks.length - openTasksCount} of {parsedTasks.length} completed ·
                        synced live with your Markdown checkboxes
                      </div>
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <div className="tab-pills">
                        {(['all', 'open', 'done'] as const).map((f) => (
                          <button
                            key={f}
                            className={`tab-pill ${taskFilter === f ? 'active' : ''}`}
                            onClick={() => setTaskFilter(f)}
                          >
                            {f === 'all' ? 'All' : f === 'open' ? 'Open' : 'Done'}
                          </button>
                        ))}
                      </div>
                      <button
                        className="glass-btn sm"
                        disabled={openTasksCount === 0}
                        onClick={() => {
                          const list = parsedTasks
                            .filter((t) => !t.checked)
                            .map((t) => `- [ ] ${t.text}${t.owner ? ` (${t.owner})` : ''}`)
                            .join('\n');
                          void navigator.clipboard.writeText(list);
                          pushToast('Copied open action items.', 'success');
                        }}
                      >
                        <Copy size={12} /> Copy Open
                      </button>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  {parsedTasks.length > 0 && (
                    <div
                      style={{
                        height: 6,
                        borderRadius: 999,
                        background: 'rgba(255,255,255,0.12)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${Math.round(((parsedTasks.length - openTasksCount) / parsedTasks.length) * 100)}%`,
                          background: '#ffffff',
                          transition: 'width 0.2s ease',
                        }}
                      />
                    </div>
                  )}

                  {/* Quick add action item */}
                  <div className="row" style={{ gap: 6 }}>
                    <input
                      className="glass-input"
                      style={{ flex: 2 }}
                      placeholder="Add a new action item..."
                      value={newTaskText}
                      onChange={(e) => setNewTaskText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleAddManualTask();
                      }}
                    />
                    <input
                      className="glass-input"
                      style={{ flex: 1 }}
                      placeholder="Owner (optional)"
                      value={newTaskOwner}
                      onChange={(e) => setNewTaskOwner(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleAddManualTask();
                      }}
                    />
                    <button
                      className="glass-btn primary sm"
                      disabled={!newTaskText.trim()}
                      onClick={handleAddManualTask}
                    >
                      <Plus size={13} /> Add
                    </button>
                  </div>

                  {visibleTasks.length === 0 ? (
                    <div className="glass-card" style={{ textAlign: 'center', padding: 30 }}>
                      <CheckSquare size={24} color="#71717a" style={{ marginBottom: 8 }} />
                      <p className="muted" style={{ fontSize: 12.5 }}>
                        No matching action items yet. VeilNote extracts tasks automatically during
                        your meeting, or you can add one above.
                      </p>
                    </div>
                  ) : (
                    <div className="col" style={{ gap: 7 }}>
                      {visibleTasks.map((t) => (
                        <div key={t.checkboxIndex} className={`task-row ${t.checked ? 'done' : ''}`}>
                          <input
                            type="checkbox"
                            checked={t.checked}
                            onChange={(e) =>
                              handleToggleMarkdownCheckbox(t.checkboxIndex, e.target.checked)
                            }
                            style={{
                              accentColor: '#ffffff',
                              width: 15,
                              height: 15,
                              marginTop: 2,
                              cursor: 'pointer',
                            }}
                          />
                          <div style={{ flex: 1 }}>
                            <div className="task-text" style={{ fontSize: 13, color: '#f4f4f5' }}>
                              {t.text}
                            </div>
                            <div className="row muted" style={{ fontSize: 11, marginTop: 4 }}>
                              {t.owner && (
                                <span
                                  className="glass-pill"
                                  style={{ fontSize: 10.5, padding: '1px 7px' }}
                                >
                                  {t.owner}
                                </span>
                              )}
                              {t.timestamp && <span className="mono">[{t.timestamp}]</span>}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {workspaceTab === 'edit' && (
              <div
                className="notes-canvas"
                style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                <div className="row muted" style={{ justifyContent: 'space-between', fontSize: 11.5 }}>
                  <span>Direct Markdown Editor — synced live with Preview, Tasks & PDF export</span>
                  <span className="mono">
                    {session.markdown.split(/\s+/).filter(Boolean).length} words
                  </span>
                </div>
                <textarea
                  className="md-editor-textarea"
                  value={session.markdown}
                  onChange={(e) => setSession((prev) => ({ ...prev, markdown: e.target.value }))}
                />
              </div>
            )}

            {workspaceTab === 'transcript' && (
              <div className="notes-canvas">
                <div style={{ maxWidth: 820, margin: '0 auto' }} className="col">
                  {audioDataUrl && (
                    <div className="glass-card" style={{ marginBottom: 6 }}>
                      <div className="glass-card-title">
                        <span>Saved Meeting Recording</span>
                        {session.audioFilePath && (
                          <button
                            className="glass-btn sm"
                            onClick={() =>
                              void window.veilnote.openPathInExplorer(session.audioFilePath!)
                            }
                          >
                            <FolderOpen size={11} /> Show File
                          </button>
                        )}
                      </div>
                      <audio controls src={audioDataUrl} style={{ width: '100%', height: 36 }} />
                    </div>
                  )}

                  {filteredTranscripts.length === 0 ? (
                    <div className="glass-card" style={{ textAlign: 'center', padding: 30 }}>
                      <p className="muted" style={{ fontSize: 12.5 }}>
                        {searchQuery
                          ? 'No transcript entries match your search.'
                          : 'Live compressed speech transcripts will appear here as VeilNote listens. Silent stretches are dropped automatically.'}
                      </p>
                    </div>
                  ) : (
                    filteredTranscripts.map((t) => (
                      <div key={t.id} className="glass-card" style={{ padding: '10px 13px' }}>
                        <div
                          className="row"
                          style={{ justifyContent: 'space-between', marginBottom: 4 }}
                        >
                          <div className="row" style={{ gap: 6 }}>
                            <span
                              className="glass-pill"
                              style={{
                                fontSize: 10.5,
                                padding: '2px 8px',
                                borderColor:
                                  t.speaker === 'You'
                                    ? 'rgba(255,255,255,0.38)'
                                    : 'rgba(255,255,255,0.16)',
                              }}
                            >
                              {t.speaker}
                            </span>
                            {t.detectedLang && (
                              <span
                                className="glass-pill"
                                style={{ fontSize: 10, padding: '2px 7px', color: '#a1a1aa' }}
                              >
                                {t.detectedLang}
                              </span>
                            )}
                          </div>
                          <span className="mono muted" style={{ fontSize: 11 }}>
                            {formatDuration(t.elapsedSec)}
                          </span>
                        </div>
                        <p style={{ fontSize: 13, lineHeight: 1.55, color: '#f4f4f5' }}>
                          {t.compressedText}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {workspaceTab === 'screenshots' && (
              <div className="notes-canvas">
                <div style={{ maxWidth: 880, margin: '0 auto' }} className="col">
                  <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                    <label
                      className="row"
                      style={{ fontSize: 12, color: '#d4d4d8', cursor: 'pointer' }}
                    >
                      <input
                        type="checkbox"
                        checked={includeShotsInPdf}
                        onChange={(e) => setIncludeShotsInPdf(e.target.checked)}
                        style={{ accentColor: '#ffffff' }}
                      />
                      <span>Embed screenshots in exported PDF report</span>
                    </label>
                    <button
                      className="glass-btn emerald sm"
                      onClick={() => void handleCaptureScreen()}
                      disabled={isCapturingScreen}
                    >
                      <Camera size={13} /> Capture Screen Now
                    </button>
                  </div>

                  {session.screenshots.length === 0 ? (
                    <div className="glass-card" style={{ textAlign: 'center', padding: 34 }}>
                      <Camera size={26} color="#71717a" style={{ marginBottom: 8 }} />
                      <div style={{ fontWeight: 600, marginBottom: 4 }}>
                        No screen context captured yet
                      </div>
                      <p className="muted" style={{ fontSize: 12 }}>
                        Click <strong>Snap Screen</strong> or press{' '}
                        <code className="mono">Ctrl+Shift+S</code> anytime to capture slides,
                        charts, or code invisibly and feed visual context to the AI.
                      </p>
                    </div>
                  ) : (
                    <div className="shots-grid">
                      {session.screenshots.map((shot) => (
                        <div key={shot.id} className="shot-tile">
                          <img
                            src={shot.dataUrl}
                            alt={shot.title}
                            onClick={() => setLightboxShot(shot)}
                          />
                          <div style={{ padding: 11 }} className="col">
                            <div className="row" style={{ justifyContent: 'space-between' }}>
                              <strong style={{ fontSize: 12.5 }}>{shot.title}</strong>
                              <span className="mono muted" style={{ fontSize: 10.5 }}>
                                {formatDuration(shot.elapsedSec)}
                              </span>
                            </div>
                            <p className="muted" style={{ fontSize: 11.5, lineHeight: 1.45 }}>
                              {shot.summary}
                            </p>
                            {shot.bullets.length > 0 && (
                              <ul style={{ paddingLeft: 16, fontSize: 11, color: '#d4d4d8' }}>
                                {shot.bullets.map((b, idx) => (
                                  <li key={idx} style={{ marginBottom: 2 }}>
                                    {b}
                                  </li>
                                ))}
                              </ul>
                            )}
                            <div
                              className="row muted mono"
                              style={{
                                justifyContent: 'space-between',
                                fontSize: 10,
                                marginTop: 'auto',
                              }}
                            >
                              <span>
                                {shot.width}×{shot.height} · {Math.round(shot.byteSize / 1024)} KB
                              </span>
                              <span>{shot.tokensUsed} tok</span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Quick Live Note / Paste Context Input */}
            <div className="quick-note-bar">
              <input
                className="glass-input"
                style={{ flex: 1 }}
                placeholder="Type a quick note or paste meeting chat text to add or summarize..."
                value={quickInput}
                onChange={(e) => setQuickInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmitQuickNote(hasAnyApiKey);
                  }
                }}
              />
              <button
                className="glass-btn sm"
                disabled={!quickInput.trim()}
                onClick={() => void handleSubmitQuickNote(false)}
                title="Add directly as timestamped bookmark (0 tokens)"
              >
                <Bookmark size={12} /> Pin (0 tok)
              </button>
              <button
                className="glass-btn primary sm"
                disabled={!quickInput.trim() || isProcessingChunk}
                onClick={() => void handleSubmitQuickNote(true)}
                title="Extract key points & action items via low-token AI"
              >
                <Send size={12} /> Summarize
              </button>
            </div>
          </main>
        )}

        {/* Right Copilot & Token Telemetry Drawer */}
        {showRightDrawer && navView === 'session' && (
          <CopilotDrawer
            messages={session.copilotMessages}
            tokenStats={session.tokenStats}
            tokenBudgetCap={settings.efficiency.tokenBudgetCap}
            activityLog={session.activityLog}
            hasScreenshots={session.screenshots.length > 0}
            isAsking={isAskingCopilot}
            isCatchingUp={isCatchingUp}
            isSuggestingReply={isSuggestingReply}
            onAsk={(q, includeShot) => void handleAskCopilot(q, includeShot)}
            onCatchUp={() => void handleCatchUp()}
            onSuggestReplies={() => void handleSuggestReplies()}
          />
        )}
      </div>

      {/* First-Launch Onboarding Wizard */}
      {showOnboarding && (
        <OnboardingModal
          settings={settings}
          onSaveSettings={handleSaveSettings}
          onSaveApiKey={handleSaveApiKey}
          onTryDemo={handleRunDemoMeeting}
          onComplete={() => setShowOnboarding(false)}
        />
      )}

      {/* Shortcuts & System Readiness Diagnostics Modal */}
      {showShortcuts && <ShortcutsModal onClose={() => setShowShortcuts(false)} />}

      {/* Settings & API Keys Modal */}
      {showSettings && (
        <SettingsModal
          settings={settings}
          keyStatus={keyStatus}
          stealth={stealth}
          onClose={() => setShowSettings(false)}
          onSaveSettings={handleSaveSettings}
          onSaveApiKey={handleSaveApiKey}
          onUpdateStealth={handleUpdateStealth}
          onVerifyStealth={handleVerifyStealth}
        />
      )}

      {/* Follow-Up Generator Modal */}
      {followUpModal && (
        <div className="modal-backdrop" onClick={() => setFollowUpModal(null)}>
          <div
            className="modal-glass"
            style={{ maxWidth: 640 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div className="row" style={{ gap: 8 }}>
                <Mail size={16} color="#ffffff" />
                <strong>Follow-Up Generator</strong>
              </div>
              <button className="icon-btn" onClick={() => setFollowUpModal(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body col" style={{ gap: 12 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div className="tab-pills">
                  {(['email', 'slack', 'tasks'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      className={`tab-pill ${followUpModal.format === fmt ? 'active' : ''}`}
                      onClick={() => void handleGenerateFollowUp(fmt)}
                    >
                      {fmt === 'email'
                        ? 'Email Recap'
                        : fmt === 'slack'
                          ? 'Slack / Teams'
                          : 'Task Checklist'}
                    </button>
                  ))}
                </div>
                {followUpModal.content && (
                  <button
                    className="glass-btn primary sm"
                    onClick={() => {
                      void navigator.clipboard.writeText(followUpModal.content);
                      pushToast('Follow-up copied to clipboard!', 'success');
                    }}
                  >
                    <Copy size={12} /> Copy
                  </button>
                )}
              </div>

              {followUpModal.loading ? (
                <div className="row muted" style={{ padding: 28, justifyContent: 'center' }}>
                  <Loader2 size={16} className="spin" /> Drafting crisp follow-up...
                </div>
              ) : (
                <textarea
                  className="md-editor-textarea"
                  style={{ minHeight: 280 }}
                  value={followUpModal.content}
                  onChange={(e) =>
                    setFollowUpModal((prev) =>
                      prev ? { ...prev, content: e.target.value } : null
                    )
                  }
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Screenshot Lightbox Modal */}
      {lightboxShot && (
        <div className="modal-backdrop" onClick={() => setLightboxShot(null)}>
          <div
            className="modal-glass"
            style={{ maxWidth: 880 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <strong>
                {lightboxShot.title} · {formatDuration(lightboxShot.elapsedSec)}
              </strong>
              <button className="icon-btn" onClick={() => setLightboxShot(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body col" style={{ gap: 12 }}>
              <img
                src={lightboxShot.dataUrl}
                alt={lightboxShot.title}
                style={{
                  width: '100%',
                  borderRadius: 10,
                  border: '1px solid rgba(255,255,255,0.14)',
                }}
              />
              <p style={{ fontSize: 13 }}>{lightboxShot.summary}</p>
            </div>
          </div>
        </div>
      )}

      {/* Toast Stack */}
      <div className="toast-container">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-pill ${t.kind}`}>
            <span>{t.text}</span>
            {t.actionLabel && t.onAction && (
              <button
                className="glass-btn sm"
                style={{ padding: '3px 8px', fontSize: 11 }}
                onClick={t.onAction}
              >
                {t.actionLabel}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
