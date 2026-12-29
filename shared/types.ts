export type ProviderId = 'gemini' | 'openai' | 'groq' | 'anthropic' | 'custom';
export type SttProviderId =
  | 'auto'
  | 'gemini-native'
  | 'groq-whisper'
  | 'openai-whisper'
  | 'custom-whisper';

export type EfficiencyPreset = 'ultra-lite' | 'balanced' | 'detailed' | 'high-realtime';

export type NoteTemplate =
  | 'structured'
  | 'interview-qa'
  | 'cornell'
  | 'timeline'
  | 'tech-spec';

export type MeetingMode =
  | 'general'
  | 'engineering'
  | 'sales'
  | 'lecture'
  | 'interview'
  | 'executive';

export interface ProviderPresetInfo {
  id: ProviderId;
  name: string;
  tagline: string;
  supportsNativeAudio: boolean;
  supportsWhisperStt: boolean;
  supportsVision: boolean;
  defaultModel: string;
  models: Array<{
    id: string;
    label: string;
    tier: 'ultra-cheap' | 'balanced' | 'premium';
    supportsVision: boolean;
    supportsAudio?: boolean;
    inputPer1M: number;
    outputPer1M: number;
  }>;
  keyPlaceholder: string;
  docsUrl: string;
}

export type FrostStyle = 'crystal' | 'alabaster' | 'pearl';

export interface StealthSettings {
  contentProtection: boolean;
  skipTaskbar: boolean;
  alwaysOnTop: boolean;
  opacity: number; // 0.30 - 1.0
  clickThrough: boolean;
  compactHud: boolean;
  hudPeekNotes: boolean;
  frostStyle: FrostStyle;
}

export interface EfficiencySettings {
  preset: EfficiencyPreset;
  chunkDurationSec: number; // active speech seconds before flushing
  silenceEndpointMs: number; // pause duration to end a speech chunk early
  vadThreshold: number; // 0.005 - 0.08 RMS threshold
  minMeaningfulWords: number; // skip LLM if below this
  maxRollingDigestWords: number;
  screenshotMaxWidth: number; // e.g. 960, 1280, 1440
  screenshotJpegQuality: number; // 55 - 85
  dedupeScreenshots: boolean;
  tokenBudgetCap: number; // 0 = unlimited (recommended — user stops manually)
  stripFillers: boolean;
  liveScreenWatch: boolean; // auto-watch screen changes (great for interviews/slides)
  liveScreenIntervalSec: number; // poll interval in seconds (only calls AI when screen changes!)
  antiHallucinationStrict: boolean; // strict grounding against transcript/audio
}

export interface AppSettings {
  llmProvider: ProviderId;
  llmModel: string;
  sttProvider: SttProviderId;
  customBaseUrl: string;
  customSttUrl: string;
  customModel: string;
  language: string; // 'auto' or ISO 639-1 spoken input language
  outputLanguage: string; // 'same' or target language for notes (e.g. 'en')
  defaultMode: MeetingMode;
  noteTemplate: NoteTemplate;
  audioBitrateKbps: number;
  saveAudioRecordings: boolean;
  defaultAttendees: string;
  customGlossary: string;
  userName: string;
  userRole: string;
  userBio: string;
  copilotTone: 'concise' | 'executive' | 'technical' | 'friendly' | 'direct';
  onboardingCompleted?: boolean;
  stealth: StealthSettings;
  efficiency: EfficiencySettings;
}

export interface ApiKeyStatusMap {
  gemini: { configured: boolean; masked: string };
  openai: { configured: boolean; masked: string };
  groq: { configured: boolean; masked: string };
  anthropic: { configured: boolean; masked: string };
  custom: { configured: boolean; masked: string };
}

export interface TokenStats {
  inputTokens: number;
  outputTokens: number;
  savedTokensEstimate: number;
  skippedSilentChunks: number;
  skippedLowInfoChunks: number;
  skippedDuplicateScreenshots: number;
  apiCalls: number;
  audioSecondsProcessed: number;
  audioSecondsSkippedSilence: number;
  estimatedCostUsd: number;
}

export interface ScreenshotEntry {
  id: string;
  timestamp: string;
  elapsedSec: number;
  sourceName: string;
  filePath: string;
  dataUrl: string; // compressed preview
  width: number;
  height: number;
  byteSize: number;
  hash: string;
  title: string;
  summary: string;
  bullets: string[];
  tokensUsed: number;
}

export interface TranscriptEntry {
  id: string;
  timestamp: string;
  elapsedSec: number;
  speaker: 'Meeting' | 'You' | 'Mixed' | 'Imported';
  text: string;
  compressedText: string;
  durationSec: number;
  detectedLang?: string;
}

export interface ChunkActivityLog {
  id: string;
  timestamp: string;
  type:
    | 'summary'
    | 'skip-silence'
    | 'skip-lowinfo'
    | 'skip-duplicate'
    | 'screenshot'
    | 'copilot'
    | 'finalize'
    | 'bookmark'
    | 'error'
    | 'info';
  message: string;
  tokensUsed?: number;
  tokensSaved?: number;
}

export interface DeltaExtractionResult {
  skip: boolean;
  transcript?: string;
  detectedLang?: string;
  topic?: string;
  points: string[];
  actions: Array<{ text: string; owner?: string }>;
  decisions: string[];
  questions: string[];
  digest: string;
  inputTokens: number;
  outputTokens: number;
  savedTokensEstimate: number;
  estimatedCostUsd: number;
  skippedReason?: string;
}

export interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  tokensUsed?: number;
}

export interface MeetingSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  durationSec: number;
  mode: MeetingMode;
  noteTemplate?: NoteTemplate;
  status: 'idle' | 'recording' | 'paused' | 'completed';
  attendees?: string;
  glossary?: string;
  markdown: string;
  rollingDigest: string;
  transcripts: TranscriptEntry[];
  screenshots: ScreenshotEntry[];
  bookmarks: Array<{ id: string; timestamp: string; elapsedSec: number; note: string }>;
  agendaItems?: Array<{ id: string; text: string; done: boolean }>;
  copilotMessages: CopilotMessage[];
  audioFilePath?: string;
  tokenStats: TokenStats;
  activityLog: ChunkActivityLog[];
}

export interface MeetingSummaryCard {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  durationSec: number;
  mode: MeetingMode;
  status: MeetingSession['status'];
  screenshotCount: number;
  transcriptCount: number;
  totalTokens: number;
  estimatedCostUsd: number;
  hasAudio: boolean;
}

export interface StealthStatus {
  contentProtection: boolean;
  supportedWdaExclude: boolean;
  osBuild: number;
  platform: string;
  skipTaskbar: boolean;
  alwaysOnTop: boolean;
  opacity: number;
  clickThrough: boolean;
  compactHud: boolean;
  hudPeekNotes: boolean;
  frostStyle: FrostStyle;
  hidden: boolean;
  hotkeysRegistered: string[];
}

export interface SystemDiagnostics {
  appVersion: string;
  osBuild: number;
  wdaProtected: boolean;
  wdaAffinity: number;
  vaultEncrypted: boolean;
  displayCount: number;
  launchAtLogin: boolean;
  dataDir: string;
}

export interface DisplaySource {
  id: string;
  name: string;
  kind: 'screen' | 'window';
  thumbnailDataUrl: string;
}

export interface ExportPdfOptions {
  title: string;
  markdown: string;
  createdAt: string;
  durationSec: number;
  mode: MeetingMode;
  includeScreenshots: boolean;
  includeTranscript?: boolean;
  pdfStyle?: 'executive' | 'compact';
  screenshots: ScreenshotEntry[];
  transcripts?: TranscriptEntry[];
  tokenStats: TokenStats;
}

export type HotkeyAction =
  | 'toggle-hide'
  | 'capture-screenshot'
  | 'toggle-pause'
  | 'toggle-ghost'
  | 'add-bookmark'
  | 'catch-up'
  | 'instant-answer';

export interface VeilNoteApi {
  // Window & Stealth controls
  getStealthStatus: () => Promise<StealthStatus>;
  updateStealth: (patch: Partial<StealthSettings>) => Promise<StealthStatus>;
  windowMinimize: () => Promise<void>;
  windowMaximizeToggle: () => Promise<void>;
  windowClose: () => Promise<void>;
  verifyScreenShareProtection: () => Promise<{
    protected: boolean;
    wdaAffinity: number;
    osBuild: number;
    message: string;
  }>;

  // Settings & Encrypted API Keys
  getSettings: () => Promise<AppSettings>;
  saveSettings: (settings: AppSettings) => Promise<AppSettings>;
  getApiKeyStatus: () => Promise<ApiKeyStatusMap>;
  setApiKey: (provider: ProviderId, key: string) => Promise<ApiKeyStatusMap>;
  testProviderConnection: (
    provider: ProviderId,
    model?: string
  ) => Promise<{ ok: boolean; latencyMs: number; message: string }>;
  listGeminiModels: () => Promise<Array<{ id: string; label: string }>>;

  // Screen & Audio capture helpers
  listDisplaySources: () => Promise<DisplaySource[]>;
  captureStealthScreenshot: (options: {
    meetingId: string;
    sourceId?: string;
    promptHint?: string;
    rollingDigest: string;
    elapsedSec: number;
    mode: MeetingMode;
    lastHash?: string;
  }) => Promise<{
    skippedDuplicate?: boolean;
    entry?: ScreenshotEntry;
    updatedDigest?: string;
    inputTokens: number;
    outputTokens: number;
    savedTokensEstimate: number;
    estimatedCostUsd: number;
    error?: string;
  }>;

  // Live AI Pipeline (Low-Token)
  processAudioChunk: (payload: {
    audioBase64: string;
    mimeType: string;
    durationSec: number;
    speakerHint: 'Meeting' | 'You' | 'Mixed';
    rollingDigest: string;
    recentPoints: string[];
    mode: MeetingMode;
    elapsedLabel: string;
    attendees?: string;
    glossary?: string;
    noteTemplate?: NoteTemplate;
  }) => Promise<DeltaExtractionResult>;

  processTextDelta: (payload: {
    text: string;
    speakerHint: 'Meeting' | 'You' | 'Mixed' | 'Imported';
    rollingDigest: string;
    recentPoints: string[];
    mode: MeetingMode;
    elapsedLabel: string;
    attendees?: string;
    glossary?: string;
    noteTemplate?: NoteTemplate;
  }) => Promise<DeltaExtractionResult>;

  instantInterviewAnswer: (payload: {
    meetingId: string;
    sourceId?: string;
    captureFreshScreen: boolean;
    rollingDigest: string;
    recentTranscript: string;
    lastScreenshotDataUrl?: string;
    mode: MeetingMode;
    customQuestion?: string;
  }) => Promise<{
    detectedQuestion: string;
    directAnswer: string;
    keyPoints: string[];
    codeOrExample?: string;
    followUp?: string;
    screenshotUsed: boolean;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;

  auditNotesAgainstTranscript: (payload: {
    markdown: string;
    transcripts: Array<{ elapsedSec: number; speaker: string; text: string }>;
    screenshots: Array<{ elapsedSec: number; title: string; summary: string }>;
  }) => Promise<{
    cleanedMarkdown: string;
    removedHallucinations: string[];
    verifiedCount: number;
    summary: string;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;

  translateNotes: (payload: {
    markdown: string;
    targetLanguage: string;
  }) => Promise<{
    markdown: string;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;

  refineNotes: (payload: {
    action: 'expand' | 'condense' | 'flashcards' | 'glossary';
    markdown: string;
    recentTranscript: string;
    mode: MeetingMode;
  }) => Promise<{
    markdown: string;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;

  catchUpRecent: (payload: {
    rollingDigest: string;
    recentTranscript: string;
    lastScreenshotSummary?: string;
    mode: MeetingMode;
  }) => Promise<{
    bullets: string[];
    oneLiner: string;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;

  suggestSmartReplies: (payload: {
    rollingDigest: string;
    recentTranscript: string;
    lastScreenshotSummary?: string;
    uncheckedAgenda?: string[];
    mode: MeetingMode;
  }) => Promise<{
    suggestions: Array<{ label: string; text: string }>;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;

  generateSmartTitle: (payload: {
    markdown: string;
    rollingDigest: string;
  }) => Promise<{
    title: string;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;

  finalizeMeetingNotes: (payload: {
    title: string;
    markdown: string;
    rollingDigest: string;
    mode: MeetingMode;
    durationSec: number;
    screenshots: Array<{ timestamp: string; title: string; summary: string }>;
  }) => Promise<{
    markdown: string;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;

  askCopilot: (payload: {
    question: string;
    markdown: string;
    rollingDigest: string;
    recentTranscript: string;
    lastScreenshotDataUrl?: string;
    includeLastScreenshot: boolean;
    uncheckedAgenda?: string[];
    mode: MeetingMode;
  }) => Promise<{
    answer: string;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;

  generateFollowUp: (payload: {
    format: 'email' | 'slack' | 'tasks';
    title: string;
    markdown: string;
  }) => Promise<{
    content: string;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;

  importAndSummarizeAudioFile: (payload: {
    mode: MeetingMode;
  }) => Promise<{
    canceled?: boolean;
    title?: string;
    transcript?: string;
    markdown?: string;
    rollingDigest?: string;
    durationSec?: number;
    inputTokens?: number;
    outputTokens?: number;
    savedTokensEstimate?: number;
    estimatedCostUsd?: number;
    error?: string;
  }>;

  // Storage, Recordings & Exports
  listMeetings: () => Promise<MeetingSummaryCard[]>;
  loadMeeting: (id: string) => Promise<MeetingSession | null>;
  saveMeeting: (meeting: MeetingSession) => Promise<void>;
  deleteMeeting: (id: string) => Promise<void>;
  saveMeetingAudio: (meetingId: string, audioBase64: string, ext: string) => Promise<string>;
  readAudioDataUrl: (filePath: string) => Promise<string | null>;

  exportPdf: (options: ExportPdfOptions) => Promise<{ canceled?: boolean; filePath?: string }>;
  exportMarkdown: (payload: {
    title: string;
    markdown: string;
  }) => Promise<{ canceled?: boolean; filePath?: string }>;
  exportDocument: (payload: {
    format: 'doc' | 'txt' | 'json';
    title: string;
    markdown: string;
    sessionJson?: string;
  }) => Promise<{ canceled?: boolean; filePath?: string }>;
  openPathInExplorer: (filePath: string) => Promise<void>;
  getSystemDiagnostics: () => Promise<SystemDiagnostics>;
  setLaunchAtLogin: (enabled: boolean) => Promise<boolean>;
  openDataFolder: () => Promise<void>;

  // Events from Main process
  onHotkeyAction: (cb: (action: HotkeyAction) => void) => () => void;
  onStealthChanged: (cb: (status: StealthStatus) => void) => () => void;
}

declare global {
  interface Window {
    veilnote: VeilNoteApi;
  }
}
