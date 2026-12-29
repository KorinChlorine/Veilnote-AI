import type {
  AppSettings,
  EfficiencyPreset,
  EfficiencySettings,
  MeetingMode,
  NoteTemplate,
  ProviderId,
  ProviderPresetInfo,
  TokenStats,
} from './types';
import { detectTextLanguage, isLikelySttHallucination } from './languageUtils';

export const PROVIDER_CATALOG: Record<ProviderId, ProviderPresetInfo> = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    tagline: 'Best single-key choice: Native Audio + Vision + Ultra-Cheap Gemini 3.5 Flash-Lite',
    supportsNativeAudio: true,
    supportsWhisperStt: false,
    supportsVision: true,
    defaultModel: 'gemini-3.5-flash-lite',
    models: [
      {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash-Lite (Ultra-Low Cost · Audio + Vision)',
        tier: 'ultra-cheap',
        supportsVision: true,
        supportsAudio: true,
        inputPer1M: 0.1,
        outputPer1M: 0.4,
      },
      {
        id: 'gemini-3.5-flash',
        label: 'Gemini 3.5 Flash (Balanced · Audio + Vision)',
        tier: 'balanced',
        supportsVision: true,
        supportsAudio: true,
        inputPer1M: 0.3,
        outputPer1M: 2.5,
      },
      {
        id: 'gemini-3-flash-preview',
        label: 'Gemini 3 Flash Preview (Audio + Vision)',
        tier: 'balanced',
        supportsVision: true,
        supportsAudio: true,
        inputPer1M: 0.3,
        outputPer1M: 2.5,
      },
      {
        id: 'gemini-2.5-flash',
        label: 'Gemini 2.5 Flash (Legacy Keys)',
        tier: 'balanced',
        supportsVision: true,
        supportsAudio: true,
        inputPer1M: 0.3,
        outputPer1M: 2.5,
      },
    ],
    keyPlaceholder: 'AIzaSy...',
    docsUrl: 'https://aistudio.google.com/apikey',
  },
  groq: {
    id: 'groq',
    name: 'Groq',
    tagline: 'Blazing-fast Whisper Turbo STT + ultra-cheap Llama inference',
    supportsNativeAudio: false,
    supportsWhisperStt: true,
    supportsVision: true,
    defaultModel: 'llama-3.1-8b-instant',
    models: [
      {
        id: 'llama-3.1-8b-instant',
        label: 'Llama 3.1 8B Instant (Ultra-Cheap)',
        tier: 'ultra-cheap',
        supportsVision: false,
        inputPer1M: 0.05,
        outputPer1M: 0.08,
      },
      {
        id: 'meta-llama/llama-4-scout-17b-16e-instruct',
        label: 'Llama 4 Scout 17B (Vision + Fast)',
        tier: 'balanced',
        supportsVision: true,
        inputPer1M: 0.11,
        outputPer1M: 0.34,
      },
      {
        id: 'llama-3.3-70b-versatile',
        label: 'Llama 3.3 70B Versatile',
        tier: 'balanced',
        supportsVision: false,
        inputPer1M: 0.59,
        outputPer1M: 0.79,
      },
    ],
    keyPlaceholder: 'gsk_...',
    docsUrl: 'https://console.groq.com/keys',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    tagline: 'GPT-4.1 Nano / Mini + Whisper transcription + Vision',
    supportsNativeAudio: false,
    supportsWhisperStt: true,
    supportsVision: true,
    defaultModel: 'gpt-4.1-nano',
    models: [
      {
        id: 'gpt-4.1-nano',
        label: 'GPT-4.1 Nano (Ultra-Cheap + Vision)',
        tier: 'ultra-cheap',
        supportsVision: true,
        inputPer1M: 0.1,
        outputPer1M: 0.4,
      },
      {
        id: 'gpt-4o-mini',
        label: 'GPT-4o Mini (Balanced + Vision)',
        tier: 'ultra-cheap',
        supportsVision: true,
        inputPer1M: 0.15,
        outputPer1M: 0.6,
      },
      {
        id: 'gpt-4.1-mini',
        label: 'GPT-4.1 Mini (High Quality + Vision)',
        tier: 'balanced',
        supportsVision: true,
        inputPer1M: 0.4,
        outputPer1M: 1.6,
      },
    ],
    keyPlaceholder: 'sk-proj-...',
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic Claude',
    tagline: 'Crisp executive notes & vision (pair with Gemini/Groq/OpenAI for STT)',
    supportsNativeAudio: false,
    supportsWhisperStt: false,
    supportsVision: true,
    defaultModel: 'claude-3-5-haiku-latest',
    models: [
      {
        id: 'claude-3-5-haiku-latest',
        label: 'Claude 3.5 Haiku (Fast + Vision)',
        tier: 'balanced',
        supportsVision: true,
        inputPer1M: 0.8,
        outputPer1M: 4.0,
      },
      {
        id: 'claude-sonnet-4-20250514',
        label: 'Claude Sonnet 4 (Premium + Vision)',
        tier: 'premium',
        supportsVision: true,
        inputPer1M: 3.0,
        outputPer1M: 15.0,
      },
    ],
    keyPlaceholder: 'sk-ant-...',
    docsUrl: 'https://console.anthropic.com/settings/keys',
  },
  custom: {
    id: 'custom',
    name: 'Custom / Local (OpenAI-Compatible)',
    tagline: 'OpenRouter, DeepSeek, Ollama, LM Studio, or local Whisper endpoint',
    supportsNativeAudio: false,
    supportsWhisperStt: true,
    supportsVision: true,
    defaultModel: 'google/gemini-2.5-flash-lite',
    models: [
      {
        id: 'google/gemini-2.5-flash-lite',
        label: 'Custom Model ID (edit below)',
        tier: 'ultra-cheap',
        supportsVision: true,
        inputPer1M: 0.1,
        outputPer1M: 0.4,
      },
    ],
    keyPlaceholder: 'sk-or-... or local key',
    docsUrl: 'https://openrouter.ai/keys',
  },
};

export const EFFICIENCY_PRESETS: Record<EfficiencyPreset, EfficiencySettings> = {
  'ultra-lite': {
    preset: 'ultra-lite',
    chunkDurationSec: 40,
    silenceEndpointMs: 2600,
    vadThreshold: 0.017,
    minMeaningfulWords: 12,
    maxRollingDigestWords: 110,
    screenshotMaxWidth: 960,
    screenshotJpegQuality: 68,
    dedupeScreenshots: true,
    tokenBudgetCap: 0, // Unlimited by default — user decides when to end the meeting
    stripFillers: true,
    liveScreenWatch: false,
    liveScreenIntervalSec: 10,
    antiHallucinationStrict: true,
  },
  balanced: {
    preset: 'balanced',
    chunkDurationSec: 22,
    silenceEndpointMs: 2000,
    vadThreshold: 0.014,
    minMeaningfulWords: 8,
    maxRollingDigestWords: 160,
    screenshotMaxWidth: 1280,
    screenshotJpegQuality: 74,
    dedupeScreenshots: true,
    tokenBudgetCap: 0,
    stripFillers: true,
    liveScreenWatch: false,
    liveScreenIntervalSec: 8,
    antiHallucinationStrict: true,
  },
  detailed: {
    preset: 'detailed',
    chunkDurationSec: 14,
    silenceEndpointMs: 1600,
    vadThreshold: 0.012,
    minMeaningfulWords: 5,
    maxRollingDigestWords: 220,
    screenshotMaxWidth: 1440,
    screenshotJpegQuality: 80,
    dedupeScreenshots: true,
    tokenBudgetCap: 0,
    stripFillers: false,
    liveScreenWatch: false,
    liveScreenIntervalSec: 8,
    antiHallucinationStrict: true,
  },
  'high-realtime': {
    preset: 'high-realtime',
    chunkDurationSec: 7, // Fast 7-second real-time voice transcript chunks!
    silenceEndpointMs: 1100, // Fast endpointing when speaker finishes a question
    vadThreshold: 0.011,
    minMeaningfulWords: 3, // Capture even short interview questions immediately
    maxRollingDigestWords: 260,
    screenshotMaxWidth: 1440,
    screenshotJpegQuality: 82,
    dedupeScreenshots: true, // Still 0 tokens when screen hasn't changed!
    tokenBudgetCap: 0,
    stripFillers: false,
    liveScreenWatch: true, // Automatically watches screen changes for instant interview/slide context!
    liveScreenIntervalSec: 6,
    antiHallucinationStrict: true,
  },
};

export const NOTE_TEMPLATE_META: Record<
  NoteTemplate,
  { label: string; short: string; description: string }
> = {
  structured: {
    label: 'Structured Executive',
    short: 'Executive',
    description: 'Key Points, Action Items, Decisions, Open Questions & Screen Context',
  },
  'interview-qa': {
    label: 'Interview Q&A Tracker',
    short: 'Interview Q&A',
    description: 'Questions Asked, Answers & Talking Points, Technical Specs, Follow-ups',
  },
  cornell: {
    label: 'Cornell Study Notes',
    short: 'Cornell Study',
    description: 'Core Concepts, Key Questions & Cues, Examples, Action Deadlines',
  },
  timeline: {
    label: 'Chronological Timeline',
    short: 'Timeline',
    description: 'Clean timestamped progression of topics, speaker takeaways & decisions',
  },
  'tech-spec': {
    label: 'Engineering Spec & Decisions',
    short: 'Tech Spec',
    description: 'Architecture Decisions, Exact Metrics/APIs, Risks & Action Tickets',
  },
};

export const DEFAULT_SETTINGS: AppSettings = {
  llmProvider: 'gemini',
  llmModel: 'gemini-3.5-flash-lite',
  sttProvider: 'auto',
  customBaseUrl: 'https://openrouter.ai/api/v1',
  customSttUrl: '',
  customModel: 'google/gemini-3.5-flash-lite',
  language: 'auto', // Auto-detect ANY language + code-switching (Taglish, Spanglish, Japanese, etc.)
  outputLanguage: 'same', // Keep notes in spoken language or translate cleanly
  defaultMode: 'general',
  noteTemplate: 'structured',
  audioBitrateKbps: 32, // 32 kbps Opus gives crisp voice quality at ZERO extra API token cost!
  saveAudioRecordings: true,
  defaultAttendees: '',
  customGlossary: '',
  userName: '',
  userRole: '',
  userBio: '',
  copilotTone: 'concise',
  onboardingCompleted: false,
  stealth: {
    contentProtection: true,
    skipTaskbar: false,
    alwaysOnTop: true,
    opacity: 0.9,
    clickThrough: false,
    compactHud: false,
    hudPeekNotes: false,
    frostStyle: 'alabaster',
  },
  efficiency: { ...EFFICIENCY_PRESETS['balanced'] },
};

export const EMPTY_TOKEN_STATS: TokenStats = {
  inputTokens: 0,
  outputTokens: 0,
  savedTokensEstimate: 0,
  skippedSilentChunks: 0,
  skippedLowInfoChunks: 0,
  skippedDuplicateScreenshots: 0,
  apiCalls: 0,
  audioSecondsProcessed: 0,
  audioSecondsSkippedSilence: 0,
  estimatedCostUsd: 0,
};

export const MEETING_MODE_META: Record<
  MeetingMode,
  { label: string; short: string; focusPrompt: string }
> = {
  general: {
    label: 'General Meeting',
    short: 'General',
    focusPrompt: 'key points, concrete decisions, action items with owners, blockers/questions',
  },
  engineering: {
    label: 'Engineering & Architecture',
    short: 'Eng / Tech',
    focusPrompt:
      'architecture decisions, API/schema specs, bugs, tradeoffs, milestones, PR/ticket owners',
  },
  sales: {
    label: 'Sales & Client Discovery',
    short: 'Sales',
    focusPrompt:
      'client pain points, requirements, budget/timeline signals, objections, next steps',
  },
  lecture: {
    label: 'Lecture & Study',
    short: 'Study',
    focusPrompt: 'core concepts, definitions, formulas, examples, exam/assignment deadlines',
  },
  interview: {
    label: 'Interview',
    short: 'Interview',
    focusPrompt: 'candidate strengths, concrete examples, red flags, technical answers, open questions',
  },
  executive: {
    label: 'Executive Briefing',
    short: 'Executive',
    focusPrompt: 'KPIs, strategic decisions, risks, resource asks, executive owners & deadlines',
  },
};

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'so', 'to', 'of', 'in', 'on', 'at', 'by',
  'for', 'with', 'about', 'as', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'have',
  'has', 'had', 'do', 'does', 'did', 'it', 'its', 'this', 'that', 'these', 'those', 'i', 'me',
  'my', 'we', 'our', 'you', 'your', 'he', 'she', 'they', 'them', 'their', 'just', 'very', 'really',
  'yeah', 'yes', 'yep', 'no', 'nope', 'ok', 'okay', 'sure', 'right', 'cool', 'great', 'nice',
  'thanks', 'thank', 'hello', 'hi', 'hey', 'bye', 'good', 'well', 'uh', 'um', 'hmm', 'mm', 'ah',
  'er', 'like', 'know', 'mean', 'going', 'gonna', 'got', 'get', 'can', 'could', 'would', 'should',
  'will', 'there', 'here', 'what', 'when', 'where', 'who', 'how', 'all', 'some', 'any', 'one',
]);

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.trim().length / 4));
}

export function compressTranscriptDelta(
  rawText: string,
  stripFillers = true
): {
  compressed: string;
  originalTokensEst: number;
  compressedTokensEst: number;
  savedTokensEst: number;
  detectedLang: { code: string; name: string };
} {
  const originalTokensEst = estimateTokens(rawText);
  let text = rawText.replace(/\r\n/g, '\n').trim();
  const detectedLang = detectTextLanguage(text);

  if (stripFillers) {
    // Strip universal hesitation fillers safely (never corrupting non-Latin scripts)
    text = text.replace(/\b(um+|uh+|er+|ah+|hmm+|mm+|mhm+|uh-huh)\b[,.]*/gi, ' ');
    // Only strip English-specific filler phrases when speaking English/Taglish
    if (detectedLang.code === 'en' || detectedLang.code === 'tl-en') {
      text = text
        .replace(/\b(you know|i mean|sort of|kind of|basically|literally)\b[,.]*/gi, ' ')
        .replace(/\b(\p{L}+)(\s+\1\b){1,4}/giu, '$1');
    }
  }

  // Collapse repeated adjacent sentences/clauses (Unicode-aware!)
  const sentences = text
    .split(/(?<=[.!?。！？])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const deduped: string[] = [];
  let prevNorm = '';
  for (const s of sentences) {
    const norm = s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (norm && norm !== prevNorm) {
      deduped.push(s);
      prevNorm = norm;
    }
  }

  const compressed = deduped
    .join(' ')
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/,{2,}/g, ',')
    .replace(/\s+/g, ' ')
    .trim();

  const compressedTokensEst = estimateTokens(compressed);
  const savedTokensEst = Math.max(0, originalTokensEst - compressedTokensEst);

  return { compressed, originalTokensEst, compressedTokensEst, savedTokensEst, detectedLang };
}

export function evaluateMeaningfulness(
  text: string,
  minMeaningfulWords: number
): { pass: boolean; meaningfulWords: number; totalWords: number; hallucination?: boolean } {
  if (isLikelySttHallucination(text)) {
    return { pass: false, meaningfulWords: 0, totalWords: 0, hallucination: true };
  }

  // Handle non-spaced CJK & Thai scripts accurately (~2 chars ≈ 1 semantic word)
  const cjkMatches = text.match(/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af\u0e00-\u0e7f]/g);
  const cjkWordEquiv = cjkMatches ? Math.ceil(cjkMatches.length / 2) : 0;

  // Full Unicode word tokenization (supports Tagalog, Spanish, French, Arabic, Hindi, Cyrillic, Vietnamese, etc.)
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let meaningfulWords = cjkWordEquiv;
  for (const w of words) {
    if (w.length >= 2 && !STOPWORDS.has(w) && !/^[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af\u0e00-\u0e7f]+$/.test(w)) {
      meaningfulWords++;
    }
  }

  // Always pass if contains numbers, money, dates, code/version tokens, or a question mark with enough substance
  const hasHighSignalData =
    /\b(\d+%|\$\d+|\d{1,2}:\d{2}|q[1-4]|v\d+\.\d+|deadline|action|decided|bug|error|api)\b/i.test(
      text
    ) || (/[?？]/.test(text) && meaningfulWords >= 3);

  const pass = meaningfulWords >= minMeaningfulWords || (hasHighSignalData && meaningfulWords >= 3);
  return { pass, meaningfulWords, totalWords: Math.max(words.length, cjkWordEquiv) };
}

export function capRollingDigest(digest: string, maxWords: number): string {
  const cleaned = digest.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const words = cleaned.split(' ');
  if (words.length <= maxWords) return cleaned;
  // Keep the most recent portion + leading topic anchor
  const headCount = Math.floor(maxWords * 0.25);
  const tailCount = maxWords - headCount;
  return `${words.slice(0, headCount).join(' ')} ... ${words.slice(-tailCount).join(' ')}`;
}

export function estimateCostUsd(params: {
  provider: ProviderId;
  model: string;
  inputTokens: number;
  outputTokens: number;
  whisperSeconds?: number;
  sttProvider?: 'groq-whisper' | 'openai-whisper';
}): number {
  const preset = PROVIDER_CATALOG[params.provider];
  const modelMeta =
    preset?.models.find((m) => m.id === params.model) || preset?.models[0];

  const inRate = modelMeta?.inputPer1M ?? 0.15;
  const outRate = modelMeta?.outputPer1M ?? 0.6;
  let cost =
    (params.inputTokens / 1_000_000) * inRate +
    (params.outputTokens / 1_000_000) * outRate;

  if (params.whisperSeconds && params.whisperSeconds > 0) {
    // Groq whisper-large-v3-turbo ~$0.04/hr; OpenAI whisper-1 / mini-transcribe ~$0.18-$0.36/hr
    const perHour = params.sttProvider === 'groq-whisper' ? 0.04 : 0.18;
    cost += (params.whisperSeconds / 3600) * perHour;
  }

  return Number(cost.toFixed(6));
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
