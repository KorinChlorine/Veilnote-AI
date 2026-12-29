import fs from 'node:fs';
import path from 'node:path';
import type {
  AppSettings,
  DeltaExtractionResult,
  MeetingMode,
  NoteTemplate,
  ProviderId,
} from '../shared/types';
import {
  capRollingDigest,
  compressTranscriptDelta,
  estimateCostUsd,
  estimateTokens,
  evaluateMeaningfulness,
  MEETING_MODE_META,
  PROVIDER_CATALOG,
} from '../shared/tokenOptimizer';
import {
  detectTextLanguage,
  getLanguageLabel,
  isLikelySttHallucination,
} from '../shared/languageUtils';
import { getApiKey } from './storage';

interface LlmCallResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  provider: ProviderId;
  model: string;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

function safeParseJson<T>(raw: string): T | null {
  try {
    return JSON.parse(stripJsonFences(raw)) as T;
  } catch {
    return null;
  }
}

function getEffectiveModel(settings: AppSettings, provider: ProviderId): string {
  if (provider === 'custom') {
    return settings.customModel.trim() || settings.llmModel;
  }
  if (provider === settings.llmProvider && settings.llmModel) {
    return settings.llmModel;
  }
  return PROVIDER_CATALOG[provider].defaultModel;
}

function getVisionModel(settings: AppSettings, provider: ProviderId): string {
  const chosen = getEffectiveModel(settings, provider);
  if (provider === 'custom') return chosen;
  const catalog = PROVIDER_CATALOG[provider];
  const found = catalog.models.find((m) => m.id === chosen);
  if (found?.supportsVision) return chosen;
  const firstVision = catalog.models.find((m) => m.supportsVision);
  return firstVision?.id ?? chosen;
}

function getKeyOrThrow(provider: ProviderId): string {
  const key = getApiKey(provider);
  if (!key && provider !== 'custom') {
    throw new Error(
      `No API key configured for ${PROVIDER_CATALOG[provider].name}. Open Settings to add your API key.`
    );
  }
  return key;
}

async function callGemini(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  parts: Array<
    | { text: string }
    | { inline_data: { mime_type: string; data: string } }
  >;
  maxOutputTokens: number;
  jsonMode?: boolean;
  _retried?: boolean;
}): Promise<LlmCallResult> {
  const cleanModel = params.model.replace(/^models\//, '').trim() || 'gemini-3.5-flash-lite';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    cleanModel
  )}:generateContent`;

  // Minimize thinking tokens for speed & ultra-low token cost, while leaving safe headroom so JSON never truncates
  const isGemini3Plus = /^gemini-[3-9]/i.test(cleanModel);
  const isGemini25 = /^gemini-2\.5/i.test(cleanModel);

  const generationConfig: Record<string, unknown> = {
    temperature: params.jsonMode ? 0.05 : 0.2,
    maxOutputTokens: isGemini3Plus ? params.maxOutputTokens + 256 : params.maxOutputTokens,
    ...(params.jsonMode ? { responseMimeType: 'application/json' } : {}),
  };

  if (isGemini3Plus) {
    generationConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
  } else if (isGemini25) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const body: Record<string, unknown> = {
    system_instruction: { parts: [{ text: params.systemPrompt }] },
    contents: [{ role: 'user', parts: params.parts }],
    generationConfig,
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': params.apiKey,
    },
    body: JSON.stringify(body),
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: { message?: string; status?: string };
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };

  if (!res.ok) {
    const errMsg = data.error?.message || `Gemini API error (${res.status})`;

    // Auto-recover from transient high-demand / 503 / 429 spikes by retrying & falling back to an alternate Gemini model
    const isTransientOverload =
      res.status === 503 ||
      res.status === 429 ||
      /high demand|overloaded|try again later|unavailable|temporarily/i.test(errMsg);

    if (isTransientOverload && !params._retried) {
      const overloadFallbacks = [
        cleanModel,
        'gemini-3.5-flash',
        'gemini-3-flash-preview',
        'gemini-2.5-flash',
      ];
      for (const candidate of overloadFallbacks) {
        await new Promise((r) => setTimeout(r, candidate === cleanModel ? 900 : 300));
        try {
          return await callGemini({
            ...params,
            model: candidate,
            _retried: true,
          });
        } catch {
          // try next fallback model
        }
      }
    }

    // Auto-recover if Google deprecated a model and suggested a replacement (or 404 model not found)
    if (!params._retried) {
      const suggestedMatch = errMsg.match(/use\s+models\/([a-z0-9._-]+)/i);
      const fallbackModel =
        suggestedMatch?.[1] ||
        (res.status === 404 && cleanModel !== 'gemini-3.5-flash-lite'
          ? 'gemini-3.5-flash-lite'
          : null);

      if (fallbackModel && fallbackModel !== cleanModel) {
        return callGemini({
          ...params,
          model: fallbackModel,
          _retried: true,
        });
      }

      // If thinkingConfig isn't supported by an older/custom Gemini variant, retry once without it
      if (/thinking/i.test(errMsg) && generationConfig.thinkingConfig) {
        const retryBody = {
          ...body,
          generationConfig: {
            temperature: 0.15,
            maxOutputTokens: params.maxOutputTokens,
            ...(params.jsonMode ? { responseMimeType: 'application/json' } : {}),
          },
        };
        const retryRes = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': params.apiKey,
          },
          body: JSON.stringify(retryBody),
        });
        const retryData = (await retryRes.json().catch(() => ({}))) as typeof data;
        if (retryRes.ok) {
          const text =
            retryData.candidates?.[0]?.content?.parts
              ?.filter((p) => !p.thought)
              .map((p) => p.text ?? '')
              .join('')
              .trim() ?? '';
          return {
            text,
            inputTokens:
              retryData.usageMetadata?.promptTokenCount ?? estimateTokens(params.systemPrompt),
            outputTokens:
              retryData.usageMetadata?.candidatesTokenCount ?? estimateTokens(text),
            provider: 'gemini',
            model: cleanModel,
          };
        }
      }
    }

    throw new Error(errMsg);
  }

  // Filter out internal reasoning thought parts so JSON parsing stays clean
  const text =
    data.candidates?.[0]?.content?.parts
      ?.filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('')
      .trim() ?? '';

  return {
    text,
    inputTokens: data.usageMetadata?.promptTokenCount ?? estimateTokens(params.systemPrompt),
    outputTokens: data.usageMetadata?.candidatesTokenCount ?? estimateTokens(text),
    provider: 'gemini',
    model: cleanModel,
  };
}

export async function listGeminiModels(): Promise<Array<{ id: string; label: string }>> {
  const apiKey = getApiKey('gemini');
  if (!apiKey) return [];

  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
    headers: { 'x-goog-api-key': apiKey },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Gemini models (${res.status})`);
  }

  const data = (await res.json()) as {
    models?: Array<{
      name?: string;
      displayName?: string;
      supportedGenerationMethods?: string[];
    }>;
  };

  return (data.models ?? [])
    .filter(
      (m) =>
        m.name &&
        /gemini/i.test(m.name) &&
        !/embedding|imagen|veo|tts/i.test(m.name) &&
        (m.supportedGenerationMethods ?? []).includes('generateContent')
    )
    .map((m) => {
      const id = m.name!.replace(/^models\//, '');
      return {
        id,
        label: m.displayName ? `${m.displayName} (${id})` : id,
      };
    })
    .sort((a, b) => {
      const score = (id: string) =>
        (id.includes('flash-lite') ? 40 : id.includes('flash') ? 25 : 10) +
        (id.includes('3.5') ? 30 : id.includes('3.') || id.includes('3-') ? 20 : id.includes('2.5') ? 10 : 0);
      return score(b.id) - score(a.id);
    });
}

async function callOpenAiCompatible(params: {
  provider: 'openai' | 'groq' | 'custom';
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userText: string;
  imageBase64?: string;
  imageDetail?: 'low' | 'auto' | 'high';
  maxOutputTokens: number;
  jsonMode?: boolean;
}): Promise<LlmCallResult> {
  const url = `${params.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const userContent = params.imageBase64
    ? [
        { type: 'text', text: params.userText },
        {
          type: 'image_url',
          image_url: {
            url: `data:image/jpeg;base64,${params.imageBase64}`,
            detail: params.imageDetail ?? 'low',
          },
        },
      ]
    : params.userText;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.apiKey) {
    headers.Authorization = `Bearer ${params.apiKey}`;
  }

  const body: Record<string, unknown> = {
    model: params.model,
    temperature: 0.15,
    max_tokens: params.maxOutputTokens,
    messages: [
      { role: 'system', content: params.systemPrompt },
      { role: 'user', content: userContent },
    ],
  };

  if (params.jsonMode && !params.imageBase64) {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: { message?: string };
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  if (!res.ok) {
    throw new Error(data.error?.message || `${params.provider} API error (${res.status})`);
  }

  const text = data.choices?.[0]?.message?.content?.trim() ?? '';
  return {
    text,
    inputTokens:
      data.usage?.prompt_tokens ?? estimateTokens(params.systemPrompt + params.userText),
    outputTokens: data.usage?.completion_tokens ?? estimateTokens(text),
    provider: params.provider,
    model: params.model,
  };
}

async function callAnthropic(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userText: string;
  imageBase64?: string;
  maxOutputTokens: number;
}): Promise<LlmCallResult> {
  const content: Array<Record<string, unknown>> = [];
  if (params.imageBase64) {
    content.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: 'image/jpeg',
        data: params.imageBase64,
      },
    });
  }
  content.push({ type: 'text', text: params.userText });

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': params.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: params.model,
      max_tokens: params.maxOutputTokens,
      temperature: 0.15,
      system: params.systemPrompt,
      messages: [{ role: 'user', content }],
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: { message?: string };
    content?: Array<{ type: string; text?: string }>;
    usage?: { input_tokens?: number; output_tokens?: number };
  };

  if (!res.ok) {
    throw new Error(data.error?.message || `Anthropic API error (${res.status})`);
  }

  const text =
    data.content
      ?.filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('')
      .trim() ?? '';

  return {
    text,
    inputTokens:
      data.usage?.input_tokens ?? estimateTokens(params.systemPrompt + params.userText),
    outputTokens: data.usage?.output_tokens ?? estimateTokens(text),
    provider: 'anthropic',
    model: params.model,
  };
}

async function callUnifiedLlm(params: {
  settings: AppSettings;
  systemPrompt: string;
  userText: string;
  imageBase64?: string;
  maxOutputTokens: number;
  jsonMode?: boolean;
  providerOverride?: ProviderId;
  modelOverride?: string;
}): Promise<LlmCallResult> {
  const provider = params.providerOverride ?? params.settings.llmProvider;
  const apiKey = getKeyOrThrow(provider);
  const model =
    params.modelOverride ??
    (params.imageBase64
      ? getVisionModel(params.settings, provider)
      : getEffectiveModel(params.settings, provider));

  if (provider === 'gemini') {
    const parts: Array<
      { text: string } | { inline_data: { mime_type: string; data: string } }
    > = [{ text: params.userText }];
    if (params.imageBase64) {
      parts.push({
        inline_data: { mime_type: 'image/jpeg', data: params.imageBase64 },
      });
    }
    return callGemini({
      apiKey,
      model,
      systemPrompt: params.systemPrompt,
      parts,
      maxOutputTokens: params.maxOutputTokens,
      jsonMode: params.jsonMode,
    });
  }

  if (provider === 'anthropic') {
    return callAnthropic({
      apiKey,
      model,
      systemPrompt: params.systemPrompt,
      userText: params.userText,
      imageBase64: params.imageBase64,
      maxOutputTokens: params.maxOutputTokens,
    });
  }

  const baseUrl =
    provider === 'openai'
      ? 'https://api.openai.com/v1'
      : provider === 'groq'
        ? 'https://api.groq.com/openai/v1'
        : params.settings.customBaseUrl || 'https://openrouter.ai/api/v1';

  return callOpenAiCompatible({
    provider,
    baseUrl,
    apiKey,
    model,
    systemPrompt: params.systemPrompt,
    userText: params.userText,
    imageBase64: params.imageBase64,
    imageDetail:
      params.settings.efficiency.preset === 'ultra-lite'
        ? 'low'
        : params.settings.efficiency.preset === 'high-realtime'
          ? 'high'
          : 'auto',
    maxOutputTokens: params.maxOutputTokens,
    jsonMode: params.jsonMode,
  });
}

async function transcribeWithWhisper(params: {
  provider: 'groq-whisper' | 'openai-whisper' | 'custom-whisper';
  settings: AppSettings;
  audioBuffer: Buffer;
  mimeType: string;
  fileName: string;
}): Promise<string> {
  let url = '';
  let apiKey = '';
  let model = 'whisper-1';

  if (params.provider === 'groq-whisper') {
    url = 'https://api.groq.com/openai/v1/audio/transcriptions';
    apiKey = getKeyOrThrow('groq');
    model = 'whisper-large-v3-turbo';
  } else if (params.provider === 'openai-whisper') {
    url = 'https://api.openai.com/v1/audio/transcriptions';
    apiKey = getKeyOrThrow('openai');
    model = 'gpt-4o-mini-transcribe';
  } else {
    url = params.settings.customSttUrl.trim();
    if (!url) {
      throw new Error('Custom STT URL is not configured in Settings.');
    }
    apiKey = getApiKey('custom');
    model = 'whisper-1';
  }

  const doPost = async (targetModel: string) => {
    const form = new FormData();
    const blob = new Blob([new Uint8Array(params.audioBuffer)], {
      type: params.mimeType || 'audio/webm',
    });
    form.append('file', blob, params.fileName);
    form.append('model', targetModel);
    form.append('response_format', 'text');
    if (params.settings.language && params.settings.language !== 'auto') {
      form.append('language', params.settings.language);
    }

    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(url, { method: 'POST', headers, body: form });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Transcription error (${res.status}): ${errText.slice(0, 180)}`);
    }
    return (await res.text()).trim();
  };

  try {
    return await doPost(model);
  } catch (err) {
    if (params.provider === 'openai-whisper' && model !== 'whisper-1') {
      return doPost('whisper-1');
    }
    throw err;
  }
}

function resolveAudioPipeline(
  settings: AppSettings
): 'gemini-native' | 'groq-whisper' | 'openai-whisper' | 'custom-whisper' {
  if (settings.sttProvider !== 'auto') return settings.sttProvider;

  // Prefer single-pass Gemini Native Audio if Gemini is selected (cuts a full round-trip)
  if (settings.llmProvider === 'gemini' && getApiKey('gemini')) {
    return 'gemini-native';
  }
  if (getApiKey('groq')) return 'groq-whisper';
  if (getApiKey('openai')) return 'openai-whisper';
  if (getApiKey('gemini')) return 'gemini-native';
  if (settings.customSttUrl.trim()) return 'custom-whisper';

  throw new Error(
    'No audio-capable API key configured. Add a Gemini, Groq, or OpenAI key in Settings to transcribe live audio.'
  );
}

interface CompactDeltaJson {
  skip?: boolean;
  t?: string;
  lang?: string;
  topic?: string;
  p?: string[];
  a?: Array<{ t?: string; o?: string } | string>;
  d?: string[];
  q?: string[];
  g?: string;
}

function normalizeDeltaJson(
  parsed: CompactDeltaJson | null,
  fallbackDigest: string,
  maxDigestWords: number
): {
  skip: boolean;
  transcript?: string;
  detectedLang?: string;
  topic?: string;
  points: string[];
  actions: Array<{ text: string; owner?: string }>;
  decisions: string[];
  questions: string[];
  digest: string;
} {
  if (!parsed) {
    return {
      skip: true,
      points: [],
      actions: [],
      decisions: [],
      questions: [],
      digest: fallbackDigest,
    };
  }

  const rawTranscript = typeof parsed.t === 'string' ? parsed.t.trim() : '';
  // Guard against STT/audio hallucinations before allowing anything into notes!
  if (rawTranscript && isLikelySttHallucination(rawTranscript)) {
    return {
      skip: true,
      transcript: '',
      points: [],
      actions: [],
      decisions: [],
      questions: [],
      digest: fallbackDigest,
    };
  }

  const points = Array.isArray(parsed.p)
    ? parsed.p.filter((x) => typeof x === 'string' && x.trim() && !isLikelySttHallucination(x))
    : [];
  const decisions = Array.isArray(parsed.d)
    ? parsed.d.filter((x) => typeof x === 'string' && x.trim())
    : [];
  const questions = Array.isArray(parsed.q)
    ? parsed.q.filter((x) => typeof x === 'string' && x.trim())
    : [];
  const actions: Array<{ text: string; owner?: string }> = [];
  if (Array.isArray(parsed.a)) {
    for (const item of parsed.a) {
      if (typeof item === 'string' && item.trim()) {
        actions.push({ text: item.trim() });
      } else if (item && typeof item === 'object' && item.t?.trim()) {
        actions.push({ text: item.t.trim(), owner: item.o?.trim() || undefined });
      }
    }
  }

  const hasContent =
    points.length > 0 || actions.length > 0 || decisions.length > 0 || questions.length > 0;
  const skip = Boolean(parsed.skip && !hasContent);
  const nextDigest = capRollingDigest(
    (parsed.g && parsed.g.trim()) || fallbackDigest,
    maxDigestWords
  );

  const localLang = rawTranscript ? detectTextLanguage(rawTranscript).name : undefined;
  const detectedLang =
    (typeof parsed.lang === 'string' && parsed.lang.trim()) || localLang;

  return {
    skip,
    transcript: rawTranscript || undefined,
    detectedLang,
    topic: typeof parsed.topic === 'string' ? parsed.topic.trim().slice(0, 48) : undefined,
    points,
    actions,
    decisions,
    questions,
    digest: nextDigest,
  };
}

function buildLanguageRules(settings: AppSettings): string {
  const inputRule =
    !settings.language || settings.language === 'auto'
      ? 'MULTILINGUAL INPUT: Speech may be in ANY language or mixed bilingual code-switching (e.g., Taglish, Spanglish, Hinglish, Japanese, Korean, Chinese, Spanish, French, etc.). Understand idioms and mixed terms natively.'
      : `SPOKEN LANGUAGE: Primarily ${getLanguageLabel(settings.language)} (may include English/technical terms).`;

  const outputRule =
    !settings.outputLanguage || settings.outputLanguage === 'same'
      ? 'OUTPUT LANGUAGE: Write notes (p, a, d, q, topic, g) in the same primary language spoken in the clip (keep technical terms as spoken). Keep transcript "t" faithful to the exact spoken language.'
      : `OUTPUT LANGUAGE: Keep transcript "t" faithful in the original spoken language, and write all extracted notes (p, a, d, q, topic, g) cleanly in ${getLanguageLabel(settings.outputLanguage)}.`;

  return `${inputRule}\n${outputRule}`;
}

function buildAntiHallucinationRules(strict: boolean): string {
  if (!strict) {
    return 'Only record facts actually mentioned. Omit empty arrays.';
  }
  return [
    'STRICT ANTI-HALLUCINATION GROUNDING:',
    '1. ONLY record facts, numbers, dates, names, code, and tasks EXPLICITLY spoken in the input. NEVER invent, guess, or assume unstated details.',
    '2. If the audio is silence, noise, music, typing, coughing, or unintelligible/muffled, you MUST return {"skip":true,"t":""}.',
    '3. Keep "t" strictly verbatim to audible speech. Never fabricate greetings, "thank you for watching", or filler commentary.',
    '4. Only put confirmed agreements in "d" (decisions). Put hypotheticals, ideas, or questions in "q".',
  ].join('\n');
}

function buildCompactDeltaSystemPrompt(
  mode: MeetingMode,
  settings: AppSettings,
  noteTemplate?: NoteTemplate
): string {
  const focus = MEETING_MODE_META[mode]?.focusPrompt ?? MEETING_MODE_META.general.focusPrompt;
  const maxDigestWords = settings.efficiency.maxRollingDigestWords;
  const templateHint =
    noteTemplate === 'interview-qa'
      ? 'Template: Interview Q&A — capture every interviewer question cleanly in "q" and concrete answers/requirements in "p".'
      : noteTemplate === 'cornell'
        ? 'Template: Cornell Study — capture clear concepts/definitions in "p" and review questions in "q".'
        : noteTemplate === 'tech-spec'
          ? 'Template: Tech Spec — capture exact numbers, endpoints, schemas, and tradeoffs in "p" and confirmed architecture choices in "d".'
          : '';

  return [
    `Accurate live meeting note extractor. Focus: ${focus}.`,
    templateHint,
    buildLanguageRules(settings),
    buildAntiHallucinationRules(settings.efficiency.antiHallucinationStrict !== false),
    `Return ONLY valid compact JSON.`,
    `If segment has only small talk, greetings, filler, or repeats [RECENT], return {"skip":true}.`,
    `Otherwise return: {"skip":false,"lang":"detected language name","topic":"2-4 word topic","p":[max 3 concrete grounded points],"a":[{"t":"action","o":"owner"}],"d":[confirmed decisions],"q":[questions/risks],"g":"updated grounded rolling context <=${maxDigestWords}w"}.`,
    `Preserve exact numbers, dates, names, and technical terms. Omit empty arrays.`,
  ]
    .filter(Boolean)
    .join('\n');
}

export async function processTextDeltaWithAi(params: {
  settings: AppSettings;
  text: string;
  speakerHint: 'Meeting' | 'You' | 'Mixed' | 'Imported';
  rollingDigest: string;
  recentPoints: string[];
  mode: MeetingMode;
  elapsedLabel: string;
  attendees?: string;
  glossary?: string;
  noteTemplate?: NoteTemplate;
  whisperSeconds?: number;
  whisperProvider?: 'groq-whisper' | 'openai-whisper';
}): Promise<DeltaExtractionResult> {
  const { compressed, savedTokensEst, detectedLang } = compressTranscriptDelta(
    params.text,
    params.settings.efficiency.stripFillers
  );

  const gate = evaluateMeaningfulness(
    compressed,
    params.settings.efficiency.minMeaningfulWords
  );

  if (!gate.pass) {
    const avoidedTokens =
      140 +
      estimateTokens(params.rollingDigest) +
      estimateTokens(compressed) +
      110 +
      savedTokensEst;

    return {
      skip: true,
      transcript: gate.hallucination ? '' : compressed,
      detectedLang: gate.hallucination ? undefined : detectedLang.name,
      points: [],
      actions: [],
      decisions: [],
      questions: [],
      digest: params.rollingDigest,
      inputTokens: 0,
      outputTokens: 0,
      savedTokensEstimate: avoidedTokens,
      estimatedCostUsd: estimateCostUsd({
        provider: params.settings.llmProvider,
        model: getEffectiveModel(params.settings, params.settings.llmProvider),
        inputTokens: 0,
        outputTokens: 0,
        whisperSeconds: params.whisperSeconds,
        sttProvider: params.whisperProvider,
      }),
      skippedReason: gate.hallucination
        ? 'Filtered STT silence hallucination (0 LLM tokens)'
        : `Low-signal speech (${gate.meaningfulWords} key words) — LLM call skipped`,
    };
  }

  const cappedCtx = capRollingDigest(
    params.rollingDigest,
    params.settings.efficiency.maxRollingDigestWords
  );
  const recentBlock = params.recentPoints.slice(-4).join(' | ');
  const attendeesHint = (params.attendees ?? params.settings.defaultAttendees ?? '').trim().slice(0, 140);
  const glossaryHint = (params.glossary ?? params.settings.customGlossary ?? '').trim().slice(0, 180);
  const userText = [
    attendeesHint ? `[PEOPLE] ${attendeesHint}` : '',
    glossaryHint ? `[TERMS] ${glossaryHint}` : '',
    cappedCtx ? `[CTX] ${cappedCtx}` : '',
    recentBlock ? `[RECENT] ${recentBlock}` : '',
    `[NEW ${params.elapsedLabel} ${params.speakerHint} (${detectedLang.name})] ${compressed}`,
  ]
    .filter(Boolean)
    .join('\n');

  const systemPrompt = buildCompactDeltaSystemPrompt(
    params.mode,
    params.settings,
    params.noteTemplate ?? params.settings.noteTemplate
  );

  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt,
    userText,
    maxOutputTokens: params.settings.efficiency.preset === 'ultra-lite' ? 300 : 440,
    jsonMode: true,
  });

  const parsed = safeParseJson<CompactDeltaJson>(res.text);
  const norm = normalizeDeltaJson(
    parsed,
    cappedCtx,
    params.settings.efficiency.maxRollingDigestWords
  );

  const cost = estimateCostUsd({
    provider: res.provider,
    model: res.model,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    whisperSeconds: params.whisperSeconds,
    sttProvider: params.whisperProvider,
  });

  return {
    ...norm,
    transcript: compressed,
    detectedLang: norm.detectedLang || detectedLang.name,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    savedTokensEstimate: savedTokensEst + (norm.skip ? 120 : 40),
    estimatedCostUsd: cost,
    skippedReason: norm.skip ? 'AI determined nothing new/important in segment' : undefined,
  };
}

export async function processAudioChunkWithAi(params: {
  settings: AppSettings;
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
}): Promise<DeltaExtractionResult> {
  const pipeline = resolveAudioPipeline(params.settings);
  const audioBuffer = Buffer.from(params.audioBase64, 'base64');
  const isRealtime = params.settings.efficiency.preset === 'high-realtime';

  // Path 1: Gemini Single-Pass Native Audio -> Grounded Transcript + Delta JSON
  if (pipeline === 'gemini-native') {
    const apiKey = getKeyOrThrow('gemini');
    const model =
      params.settings.llmProvider === 'gemini'
        ? getEffectiveModel(params.settings, 'gemini')
        : 'gemini-3.5-flash-lite';
    const maxDigest = params.settings.efficiency.maxRollingDigestWords;
    const cappedCtx = capRollingDigest(params.rollingDigest, maxDigest);
    const recentBlock = params.recentPoints.slice(-4).join(' | ');
    const focus = MEETING_MODE_META[params.mode]?.focusPrompt ?? MEETING_MODE_META.general.focusPrompt;
    const attendeesHint = (params.attendees ?? params.settings.defaultAttendees ?? '').trim().slice(0, 140);
    const glossaryHint = (params.glossary ?? params.settings.customGlossary ?? '').trim().slice(0, 180);
    const tpl = params.noteTemplate ?? params.settings.noteTemplate;

    const systemPrompt = [
      `Listen carefully to this meeting audio clip (${params.elapsedLabel}, source: ${params.speakerHint}). Focus: ${focus}.`,
      tpl === 'interview-qa'
        ? 'Interview Mode: Always capture exact questions asked in "q" and key factual answers in "p".'
        : '',
      buildLanguageRules(params.settings),
      buildAntiHallucinationRules(params.settings.efficiency.antiHallucinationStrict !== false),
      `Return ONLY valid compact JSON.`,
      isRealtime
        ? `Even for brief utterances or questions, ALWAYS return the exact audible speech in "t" and "lang" (set "skip":true ONLY for note bullets if nothing notable, or {"skip":true,"t":""} if silent/noise).`
        : `If silence, noise, filler, or nothing new beyond [RECENT], return {"skip":true,"t":""}.`,
      `JSON format: {"skip":false,"lang":"detected language","topic":"2-4 word topic","t":"faithful verbatim transcript of audible speech","p":[max 3 grounded points],"a":[{"t":"action","o":"owner"}],"d":[confirmed decisions],"q":[questions/risks],"g":"updated grounded rolling context <=${maxDigest}w"}.`,
    ]
      .filter(Boolean)
      .join('\n');

    const promptText = [
      attendeesHint ? `[PEOPLE] ${attendeesHint}` : '',
      glossaryHint ? `[TERMS] ${glossaryHint}` : '',
      cappedCtx ? `[CTX] ${cappedCtx}` : '',
      recentBlock ? `[RECENT] ${recentBlock}` : '',
      `Transcribe audible speech faithfully and extract only grounded meeting notes.`,
    ]
      .filter(Boolean)
      .join('\n');

    const cleanMime = (params.mimeType || 'audio/webm').split(';')[0];

    const res = await callGemini({
      apiKey,
      model,
      systemPrompt,
      parts: [
        { text: promptText },
        { inline_data: { mime_type: cleanMime, data: params.audioBase64 } },
      ],
      maxOutputTokens: isRealtime ? 480 : params.settings.efficiency.preset === 'ultra-lite' ? 340 : 460,
      jsonMode: true,
    });

    const parsed = safeParseJson<CompactDeltaJson>(res.text);
    const norm = normalizeDeltaJson(parsed, cappedCtx, maxDigest);
    const cost = estimateCostUsd({
      provider: 'gemini',
      model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    });

    return {
      ...norm,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      savedTokensEstimate: norm.skip ? 220 : 140,
      estimatedCostUsd: cost,
      skippedReason: norm.skip
        ? norm.transcript
          ? 'Real-time transcript captured (no new bullet needed)'
          : 'No clear speech in audio clip'
        : undefined,
    };
  }

  // Path 2: Whisper STT -> Hallucination Check -> Unicode Compression -> Importance Gate -> Delta LLM
  const ext = params.mimeType.includes('mp4')
    ? 'm4a'
    : params.mimeType.includes('wav')
      ? 'wav'
      : params.mimeType.includes('ogg')
        ? 'ogg'
        : 'webm';

  const rawTranscript = await transcribeWithWhisper({
    provider: pipeline,
    settings: params.settings,
    audioBuffer,
    mimeType: params.mimeType,
    fileName: `chunk.${ext}`,
  });

  if (!rawTranscript || rawTranscript.trim().length < 2 || isLikelySttHallucination(rawTranscript)) {
    return {
      skip: true,
      transcript: '',
      points: [],
      actions: [],
      decisions: [],
      questions: [],
      digest: params.rollingDigest,
      inputTokens: 0,
      outputTokens: 0,
      savedTokensEstimate: 240,
      estimatedCostUsd: estimateCostUsd({
        provider: params.settings.llmProvider,
        model: getEffectiveModel(params.settings, params.settings.llmProvider),
        inputTokens: 0,
        outputTokens: 0,
        whisperSeconds: params.durationSec,
        sttProvider: pipeline === 'custom-whisper' ? undefined : pipeline,
      }),
      skippedReason: 'Filtered noise / STT hallucination',
    };
  }

  return processTextDeltaWithAi({
    settings: params.settings,
    text: rawTranscript,
    speakerHint: params.speakerHint,
    rollingDigest: params.rollingDigest,
    recentPoints: params.recentPoints,
    mode: params.mode,
    elapsedLabel: params.elapsedLabel,
    attendees: params.attendees,
    glossary: params.glossary,
    noteTemplate: params.noteTemplate,
    whisperSeconds: params.durationSec,
    whisperProvider: pipeline === 'custom-whisper' ? undefined : pipeline,
  });
}

export async function catchUpRecentWithAi(params: {
  settings: AppSettings;
  rollingDigest: string;
  recentTranscript: string;
  lastScreenshotSummary?: string;
  mode: MeetingMode;
}): Promise<{
  bullets: string[];
  oneLiner: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}> {
  const systemPrompt = [
    `The user momentarily zoned out during a live ${MEETING_MODE_META[params.mode].label}.`,
    `Give an ultra-fast catch-up using ONLY compact JSON:`,
    `{"oneLiner":"1 crisp sentence of what is happening right now","bullets":["3 ultra-short bullets of what was just discussed/decided"]}`,
  ].join('\n');

  const userText = [
    params.rollingDigest ? `[DIGEST]\n${params.rollingDigest}` : '',
    params.recentTranscript ? `[LAST FEW MINUTES]\n${params.recentTranscript.slice(-1400)}` : '',
    params.lastScreenshotSummary ? `[LATEST SCREEN]\n${params.lastScreenshotSummary}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt,
    userText: userText || 'No recent speech captured yet.',
    maxOutputTokens: 260,
    jsonMode: true,
  });

  const parsed = safeParseJson<{ oneLiner?: string; bullets?: string[] }>(res.text);
  return {
    oneLiner: parsed?.oneLiner?.trim() || 'Caught up with latest discussion.',
    bullets: Array.isArray(parsed?.bullets)
      ? parsed.bullets.filter((b) => typeof b === 'string' && b.trim()).slice(0, 4)
      : [res.text.slice(0, 220)],
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    estimatedCostUsd: estimateCostUsd({
      provider: res.provider,
      model: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    }),
  };
}

export async function suggestSmartRepliesWithAi(params: {
  settings: AppSettings;
  rollingDigest: string;
  recentTranscript: string;
  lastScreenshotSummary?: string;
  uncheckedAgenda?: string[];
  mode: MeetingMode;
}): Promise<{
  suggestions: Array<{ label: string; text: string }>;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}> {
  const identityBlock = buildUserIdentityBlock(params.settings);
  const systemPrompt = [
    `Live meeting wingman (${MEETING_MODE_META[params.mode].label}). Suggest 3 concise, smart, natural things the user could say or ask right now.`,
    identityBlock ? `Tailor these specifically to the user:\n${identityBlock}` : '',
    params.uncheckedAgenda?.length
      ? `The user still wants to cover these agenda goals: ${params.uncheckedAgenda.slice(0, 5).join('; ')}. Weave one naturally if relevant.`
      : '',
    getToneInstruction(params.settings.copilotTone),
    `Return ONLY valid JSON: {"suggestions":[{"label":"Sharp Question","text":"..."},{"label":"Insight / Value Add","text":"..."},{"label":"Next Step","text":"..."}]}`,
    `Keep each suggestion 1-2 short natural sentences ready to speak out loud.`,
  ]
    .filter(Boolean)
    .join('\n');

  const userText = [
    params.rollingDigest ? `[DIGEST]\n${params.rollingDigest}` : '',
    params.recentTranscript ? `[RECENT]\n${params.recentTranscript.slice(-1200)}` : '',
    params.lastScreenshotSummary ? `[SCREEN]\n${params.lastScreenshotSummary}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt,
    userText: userText || 'General kick-off meeting.',
    maxOutputTokens: 320,
    jsonMode: true,
  });

  const parsed = safeParseJson<{ suggestions?: Array<{ label?: string; text?: string }> }>(res.text);
  const suggestions = Array.isArray(parsed?.suggestions)
    ? parsed.suggestions
        .filter((s) => s && typeof s.text === 'string' && s.text.trim())
        .slice(0, 3)
        .map((s) => ({ label: s.label?.trim() || 'Suggestion', text: s.text!.trim() }))
    : [{ label: 'Suggestion', text: res.text.slice(0, 240) }];

  return {
    suggestions,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    estimatedCostUsd: estimateCostUsd({
      provider: res.provider,
      model: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    }),
  };
}

export async function generateSmartTitleWithAi(params: {
  settings: AppSettings;
  markdown: string;
  rollingDigest: string;
}): Promise<{
  title: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}> {
  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt:
      'Generate a crisp, professional 4 to 7 word meeting title. Output ONLY the title text without quotes or punctuation.',
    userText: `${params.rollingDigest}\n\n${params.markdown.slice(0, 1200)}`,
    maxOutputTokens: 48,
    jsonMode: false,
  });

  return {
    title: res.text.replace(/^["'#\s]+|["'\s]+$/g, '').slice(0, 80) || 'Meeting Summary',
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    estimatedCostUsd: estimateCostUsd({
      provider: res.provider,
      model: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    }),
  };
}

export async function analyzeScreenshotWithAi(params: {
  settings: AppSettings;
  imageBase64: string;
  sourceName: string;
  rollingDigest: string;
  mode: MeetingMode;
  promptHint?: string;
}): Promise<{
  title: string;
  summary: string;
  bullets: string[];
  updatedDigest: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}> {
  const focus = MEETING_MODE_META[params.mode]?.focusPrompt ?? MEETING_MODE_META.general.focusPrompt;
  const maxDigest = params.settings.efficiency.maxRollingDigestWords;
  const cappedCtx = capRollingDigest(params.rollingDigest, maxDigest);

  const systemPrompt = [
    `Analyze this meeting screen capture for visual context (slides, charts, code, docs, diagrams). Focus: ${focus}.`,
    `Return ONLY compact JSON:`,
    `{"title":"3-6 word screen title","summary":"1-2 crisp sentences of what is shown","bullets":["up to 4 concrete takeaways/numbers/specs"],"digest_add":"1 short sentence to add to meeting context"}`,
    `Ignore browser chrome/toolbars. Extract high-signal facts only.`,
  ].join('\n');

  const userText = [
    cappedCtx ? `[MEETING CTX] ${cappedCtx}` : '',
    `[SOURCE] ${params.sourceName}`,
    params.promptHint ? `[USER NOTE] ${params.promptHint}` : '',
    `Extract the key visual context from this screenshot.`,
  ]
    .filter(Boolean)
    .join('\n');

  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt,
    userText,
    imageBase64: params.imageBase64,
    maxOutputTokens: 320,
    jsonMode: true,
  });

  const parsed = safeParseJson<{
    title?: string;
    summary?: string;
    bullets?: string[];
    digest_add?: string;
  }>(res.text);

  const title = parsed?.title?.trim() || `Screen Capture (${params.sourceName})`;
  const summary = parsed?.summary?.trim() || res.text.slice(0, 260) || 'Captured visual context.';
  const bullets = Array.isArray(parsed?.bullets)
    ? parsed.bullets.filter((b) => typeof b === 'string' && b.trim()).slice(0, 5)
    : [];

  const updatedDigest = capRollingDigest(
    [cappedCtx, parsed?.digest_add ? `[Screen: ${parsed.digest_add}]` : `[Screen: ${title}]`]
      .filter(Boolean)
      .join(' '),
    maxDigest
  );

  return {
    title,
    summary,
    bullets,
    updatedDigest,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    estimatedCostUsd: estimateCostUsd({
      provider: res.provider,
      model: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    }),
  };
}

function buildUserIdentityBlock(settings: AppSettings): string {
  const parts: string[] = [];
  if (settings.userName?.trim()) parts.push(`Name: ${settings.userName.trim()}`);
  if (settings.userRole?.trim()) parts.push(`Role/Team: ${settings.userRole.trim()}`);
  if (settings.userBio?.trim()) parts.push(`Personal Context & Goals: ${settings.userBio.trim().slice(0, 400)}`);
  if (parts.length === 0) return '';
  return `[ABOUT THE USER]\n${parts.join(' | ')}`;
}

function getToneInstruction(tone: AppSettings['copilotTone']): string {
  switch (tone) {
    case 'executive':
      return 'Respond in crisp executive style: bottom line first, strategic impact, zero fluff.';
    case 'technical':
      return 'Respond with technical precision: architecture, tradeoffs, exact terms, concrete specs.';
    case 'friendly':
      return 'Respond warmly, clearly, and naturally — approachable and easy to say aloud.';
    case 'direct':
      return 'Respond ultra-directly in the fewest words possible. Actionable bullets only.';
    default:
      return 'Respond concisely, directly, and accurately. Never pad responses.';
  }
}

export async function askCopilotWithAi(params: {
  settings: AppSettings;
  question: string;
  markdown: string;
  rollingDigest: string;
  recentTranscript: string;
  lastScreenshotBase64?: string;
  uncheckedAgenda?: string[];
  mode: MeetingMode;
}): Promise<{
  answer: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}> {
  // Keep prompt tiny: use rollingDigest + truncated notes (max ~3500 chars) + recent snippet
  const compactNotes =
    params.markdown.length > 3500 ? `...\n${params.markdown.slice(-3500)}` : params.markdown;
  const recentClip = params.recentTranscript.slice(-900);
  const identityBlock = buildUserIdentityBlock(params.settings);
  const toneGuide = getToneInstruction(params.settings.copilotTone);

  const systemPrompt = [
    `You are VeilNote, a stealth real-time meeting copilot (${MEETING_MODE_META[params.mode].label}).`,
    toneGuide,
    identityBlock ? `Personalize your answers knowing who the user is:\n${identityBlock}` : '',
    params.uncheckedAgenda?.length
      ? `[UNCOVERED MEETING GOALS]\n${params.uncheckedAgenda.slice(0, 6).map((g) => `- ${g}`).join('\n')}`
      : '',
    `Use crisp markdown bullets when helpful.`,
  ]
    .filter(Boolean)
    .join('\n');

  const userText = [
    params.rollingDigest ? `[DIGEST]\n${params.rollingDigest}` : '',
    compactNotes ? `[NOTES]\n${compactNotes}` : '',
    recentClip ? `[RECENT SPEECH]\n${recentClip}` : '',
    `[QUESTION]\n${params.question}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt,
    userText,
    imageBase64: params.lastScreenshotBase64,
    maxOutputTokens: 450,
    jsonMode: false,
  });

  return {
    answer: res.text || 'No response received.',
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    estimatedCostUsd: estimateCostUsd({
      provider: res.provider,
      model: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    }),
  };
}

export async function finalizeMeetingNotesWithAi(params: {
  settings: AppSettings;
  title: string;
  markdown: string;
  rollingDigest: string;
  mode: MeetingMode;
  durationSec: number;
  screenshots: Array<{ timestamp: string; title: string; summary: string }>;
}): Promise<{
  markdown: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}> {
  const modeLabel = MEETING_MODE_META[params.mode]?.label ?? 'General Meeting';
  const systemPrompt = [
    `Polish and synthesize raw live meeting notes into a clean, publication-ready Markdown report (${modeLabel}).`,
    `Structure with: # Title, blockquote metadata, ## Executive Summary (3-4 crisp sentences), ## Key Takeaways, ## Action Items (markdown checkboxes - [ ] with owners), ## Decisions Made, ## Open Questions & Risks, and ## Screen Context (if visual captures exist).`,
    `Deduplicate redundant bullets, tighten phrasing, preserve all dates/numbers/names/timestamps. Output ONLY clean Markdown.`,
  ].join('\n');

  const shotText =
    params.screenshots.length > 0
      ? `\n\n[SCREEN CAPTURES]\n${params.screenshots
          .map((s) => `- [${s.timestamp}] ${s.title}: ${s.summary}`)
          .join('\n')}`
      : '';

  const userText = `Title: ${params.title}\nDuration: ${Math.round(
    params.durationSec / 60
  )} min\nDigest: ${params.rollingDigest}\n\n[RAW NOTES]\n${params.markdown.slice(0, 12000)}${shotText}`;

  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt,
    userText,
    maxOutputTokens: 1600,
    jsonMode: false,
  });

  return {
    markdown: res.text.replace(/^```markdown\s*/i, '').replace(/```$/, '').trim() || params.markdown,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    estimatedCostUsd: estimateCostUsd({
      provider: res.provider,
      model: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    }),
  };
}

export async function generateFollowUpWithAi(params: {
  settings: AppSettings;
  format: 'email' | 'slack' | 'tasks';
  title: string;
  markdown: string;
}): Promise<{
  content: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}> {
  const formatGuide =
    params.format === 'email'
      ? 'Draft a crisp, professional follow-up email with Subject line, 2-sentence recap, bulleted key decisions, and assigned action items.'
      : params.format === 'slack'
        ? 'Draft a compact, scannable Slack/Teams recap message with bold headers, short bullets, and @owner placeholders.'
        : 'Extract ONLY a clean checklist of actionable tasks grouped by owner/priority in Markdown.';

  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt: `You convert meeting notes into crisp communication. ${formatGuide} Be concise.`,
    userText: `Meeting: ${params.title}\n\n${params.markdown.slice(0, 8000)}`,
    maxOutputTokens: 650,
    jsonMode: false,
  });

  return {
    content: res.text,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    estimatedCostUsd: estimateCostUsd({
      provider: res.provider,
      model: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    }),
  };
}

export async function summarizeImportedAudioFile(params: {
  settings: AppSettings;
  filePath: string;
  mode: MeetingMode;
}): Promise<{
  title: string;
  transcript: string;
  markdown: string;
  rollingDigest: string;
  inputTokens: number;
  outputTokens: number;
  savedTokensEstimate: number;
  estimatedCostUsd: number;
}> {
  const stat = fs.statSync(params.filePath);
  if (stat.size > 24 * 1024 * 1024) {
    throw new Error(
      'Audio file exceeds 24 MB. Please trim or compress to MP3/Opus (< 24 MB) for direct low-token summarization.'
    );
  }

  const ext = path.extname(params.filePath).toLowerCase().replace('.', '');
  const mimeMap: Record<string, string> = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    m4a: 'audio/mp4',
    mp4: 'audio/mp4',
    webm: 'audio/webm',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    aac: 'audio/aac',
  };
  const mimeType = mimeMap[ext] || 'audio/mpeg';
  const fileBuffer = fs.readFileSync(params.filePath);
  const title = path.basename(params.filePath, path.extname(params.filePath));
  const pipeline = resolveAudioPipeline(params.settings);
  const modeLabel = MEETING_MODE_META[params.mode]?.label ?? 'General Meeting';

  if (pipeline === 'gemini-native') {
    const apiKey = getKeyOrThrow('gemini');
    const model =
      params.settings.llmProvider === 'gemini'
        ? getEffectiveModel(params.settings, 'gemini')
        : 'gemini-3.5-flash-lite';

    const systemPrompt = [
      `Summarize this recorded meeting audio (${modeLabel}) into clean Markdown notes.`,
      `Return ONLY valid JSON: {"digest":"<=120w summary","transcript":"clean condensed transcript of key dialogue","markdown":"# ${title}\\n\\n## Executive Summary\\n...\\n## Key Points\\n...\\n## Action Items\\n- [ ] ...\\n## Decisions\\n...\\n## Open Questions & Risks\\n..."}`,
    ].join('\n');

    const res = await callGemini({
      apiKey,
      model,
      systemPrompt,
      parts: [
        { text: `Analyze the full recording "${title}" and extract structured Markdown notes.` },
        { inline_data: { mime_type: mimeType, data: fileBuffer.toString('base64') } },
      ],
      maxOutputTokens: 2000,
      jsonMode: true,
    });

    const parsed = safeParseJson<{ digest?: string; transcript?: string; markdown?: string }>(
      res.text
    );

    return {
      title,
      transcript: parsed?.transcript || '',
      markdown:
        parsed?.markdown ||
        `# ${title}\n\n## Summary\n${res.text}`,
      rollingDigest: capRollingDigest(parsed?.digest || '', 120),
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      savedTokensEstimate: 450,
      estimatedCostUsd: estimateCostUsd({
        provider: 'gemini',
        model,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
      }),
    };
  }

  // Whisper STT + Compressed Summary
  const rawTranscript = await transcribeWithWhisper({
    provider: pipeline,
    settings: params.settings,
    audioBuffer: fileBuffer,
    mimeType,
    fileName: path.basename(params.filePath),
  });

  const { compressed, savedTokensEst } = compressTranscriptDelta(rawTranscript, true);

  const systemPrompt = [
    `Convert this compressed meeting transcript into clean structured Markdown notes (${modeLabel}).`,
    `Include: # ${title}, ## Executive Summary, ## Key Points, ## Action Items (- [ ] checkboxes with owners), ## Decisions, ## Open Questions & Risks.`,
    `Output ONLY valid Markdown.`,
  ].join('\n');

  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt,
    userText: compressed.slice(0, 20000),
    maxOutputTokens: 1600,
    jsonMode: false,
  });

  return {
    title,
    transcript: compressed,
    markdown: res.text,
    rollingDigest: capRollingDigest(compressed.slice(0, 700), 110),
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    savedTokensEstimate: savedTokensEst,
    estimatedCostUsd: estimateCostUsd({
      provider: res.provider,
      model: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      whisperSeconds: Math.max(30, Math.round(stat.size / 12000)),
      sttProvider: pipeline === 'custom-whisper' ? undefined : pipeline,
    }),
  };
}

export async function instantInterviewAnswerWithAi(params: {
  settings: AppSettings;
  rollingDigest: string;
  recentTranscript: string;
  imageBase64?: string;
  mode: MeetingMode;
  customQuestion?: string;
}): Promise<{
  detectedQuestion: string;
  directAnswer: string;
  keyPoints: string[];
  codeOrExample?: string;
  followUp?: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}> {
  const identityBlock = buildUserIdentityBlock(params.settings);
  const toneGuide = getToneInstruction(params.settings.copilotTone);
  const outLang =
    params.settings.outputLanguage && params.settings.outputLanguage !== 'same'
      ? `Write your response in ${getLanguageLabel(params.settings.outputLanguage)}.`
      : 'Match the primary language used in the question/screen.';

  const systemPrompt = [
    `You are VeilNote Live Interview & Screen Copilot (${MEETING_MODE_META[params.mode].label}).`,
    `Analyze BOTH the attached live screen (if present) AND the real-time voice transcript to understand what is happening RIGHT NOW.`,
    identityBlock ? `${identityBlock}` : '',
    toneGuide,
    outLang,
    `Strictly ground your response in the actual question/problem visible on screen or spoken in transcript. Never invent unrelated facts.`,
    `Return ONLY valid JSON:`,
    `{"detectedQuestion":"exact question/problem being asked right now","directAnswer":"crisp, natural, spoken-ready answer (2-4 sentences)","keyPoints":["3-4 crisp supporting points, complexity/tradeoffs, or facts"],"codeOrExample":"clean code or concrete example if technical/coding/math, else empty string","followUp":"1 sharp clarifying question to ask back"}`,
  ]
    .filter(Boolean)
    .join('\n');

  const userText = [
    params.rollingDigest ? `[SESSION CONTEXT]\n${params.rollingDigest}` : '',
    params.recentTranscript ? `[LIVE VOICE TRANSCRIPT (LAST 60-90s)]\n${params.recentTranscript.slice(-2200)}` : '',
    params.customQuestion ? `[USER FOCUS]\n${params.customQuestion}` : '',
    params.imageBase64
      ? 'Analyze the attached live screenshot together with the recent spoken transcript and produce the best immediate answer.'
      : 'Analyze the recent spoken transcript and produce the best immediate answer.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt,
    userText,
    imageBase64: params.imageBase64,
    maxOutputTokens: 900,
    jsonMode: true,
  });

  const parsed = safeParseJson<{
    detectedQuestion?: string;
    directAnswer?: string;
    keyPoints?: string[];
    codeOrExample?: string;
    followUp?: string;
  }>(res.text);

  return {
    detectedQuestion: parsed?.detectedQuestion?.trim() || 'Live Meeting / Interview Context',
    directAnswer: parsed?.directAnswer?.trim() || res.text.slice(0, 600),
    keyPoints: Array.isArray(parsed?.keyPoints)
      ? parsed.keyPoints.filter((x) => typeof x === 'string' && x.trim()).slice(0, 5)
      : [],
    codeOrExample: parsed?.codeOrExample?.trim() || undefined,
    followUp: parsed?.followUp?.trim() || undefined,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    estimatedCostUsd: estimateCostUsd({
      provider: res.provider,
      model: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    }),
  };
}

export async function auditNotesAgainstTranscriptWithAi(params: {
  settings: AppSettings;
  markdown: string;
  transcripts: Array<{ elapsedSec: number; speaker: string; text: string }>;
  screenshots: Array<{ elapsedSec: number; title: string; summary: string }>;
}): Promise<{
  cleanedMarkdown: string;
  removedHallucinations: string[];
  verifiedCount: number;
  summary: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}> {
  const transcriptText = params.transcripts
    .map((t) => `[${Math.floor(t.elapsedSec / 60)}:${String(t.elapsedSec % 60).padStart(2, '0')} ${t.speaker}] ${t.text}`)
    .join('\n')
    .slice(-14000);

  const shotText = params.screenshots
    .map((s) => `[Screen ${Math.floor(s.elapsedSec / 60)}:${String(s.elapsedSec % 60).padStart(2, '0')}] ${s.title}: ${s.summary}`)
    .join('\n')
    .slice(-3000);

  const systemPrompt = [
    `You are a strict fact-checker auditing AI-generated meeting notes against the ground-truth transcript and screenshots.`,
    `1. Keep ONLY bullets, numbers, names, decisions, and action items supported by the transcript, screenshots, or user bookmarks.`,
    `2. Remove or correct any hallucinated, invented, or unsupported claims.`,
    `3. Preserve the Markdown structure, timestamps, and checkboxes (- [ ] / - [x]).`,
    `Return ONLY valid JSON:`,
    `{"cleanedMarkdown":"full verified Markdown","removedHallucinations":["short description of each removed/fixed hallucination"],"verifiedCount":12,"summary":"1-sentence audit report"}`,
  ].join('\n');

  const userText = [
    `[CURRENT MARKDOWN NOTES]\n${params.markdown.slice(0, 10000)}`,
    `[GROUND-TRUTH TRANSCRIPT]\n${transcriptText || '(No transcript recorded yet)'}`,
    shotText ? `[GROUND-TRUTH SCREENSHOTS]\n${shotText}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt,
    userText,
    maxOutputTokens: 1800,
    jsonMode: true,
  });

  const parsed = safeParseJson<{
    cleanedMarkdown?: string;
    removedHallucinations?: string[];
    verifiedCount?: number;
    summary?: string;
  }>(res.text);

  return {
    cleanedMarkdown: parsed?.cleanedMarkdown?.trim() || params.markdown,
    removedHallucinations: Array.isArray(parsed?.removedHallucinations)
      ? parsed.removedHallucinations.filter((x) => typeof x === 'string' && x.trim())
      : [],
    verifiedCount: typeof parsed?.verifiedCount === 'number' ? parsed.verifiedCount : 0,
    summary:
      parsed?.summary?.trim() || 'Completed fact-check audit against captured transcript.',
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    estimatedCostUsd: estimateCostUsd({
      provider: res.provider,
      model: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    }),
  };
}

export async function translateNotesWithAi(params: {
  settings: AppSettings;
  markdown: string;
  targetLanguage: string;
}): Promise<{
  markdown: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}> {
  const targetLabel = getLanguageLabel(params.targetLanguage);
  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt: [
      `Translate these Markdown meeting notes naturally and accurately into ${targetLabel}.`,
      `Preserve ALL Markdown headings, bullets, checkboxes (- [ ] / - [x]), timestamps (\`[mm:ss]\`), code blocks, URLs, product names, and exact numbers.`,
      `Output ONLY the translated Markdown.`,
    ].join('\n'),
    userText: params.markdown.slice(0, 14000),
    maxOutputTokens: 1800,
    jsonMode: false,
  });

  return {
    markdown: res.text.replace(/^```markdown\s*/i, '').replace(/```$/, '').trim() || params.markdown,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    estimatedCostUsd: estimateCostUsd({
      provider: res.provider,
      model: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    }),
  };
}

export async function refineNotesWithAi(params: {
  settings: AppSettings;
  action: 'expand' | 'condense' | 'flashcards' | 'glossary';
  markdown: string;
  recentTranscript: string;
  mode: MeetingMode;
}): Promise<{
  markdown: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}> {
  const guideMap = {
    expand:
      'Enrich terse bullets with concrete details ONLY from the provided transcript (zero invention). Keep exact Markdown sections, timestamps, and checkboxes.',
    condense:
      'Condense these notes into a razor-sharp 1-page executive brief. Merge duplicates while keeping all decisions, action items (- [ ]), numbers, and deadlines.',
    flashcards:
      'Keep the existing Markdown notes intact and append a `## Review Q&A / Flashcards` section at the bottom with 5-8 crisp Q&A pairs based strictly on the notes.',
    glossary:
      'Keep the existing Markdown notes intact and append a `## Key Terms & Glossary` Markdown table at the bottom defining key technical terms, acronyms, and entities mentioned.',
  };

  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt: `You refine meeting notes (${MEETING_MODE_META[params.mode].label}). ${guideMap[params.action]} Never hallucinate unsupported facts. Output ONLY clean Markdown.`,
    userText: `[NOTES]\n${params.markdown.slice(0, 11000)}\n\n[TRANSCRIPT EVIDENCE]\n${params.recentTranscript.slice(-5000)}`,
    maxOutputTokens: 1800,
    jsonMode: false,
  });

  return {
    markdown: res.text.replace(/^```markdown\s*/i, '').replace(/```$/, '').trim() || params.markdown,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    estimatedCostUsd: estimateCostUsd({
      provider: res.provider,
      model: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    }),
  };
}

export async function testProviderConnection(
  settings: AppSettings,
  provider: ProviderId,
  model?: string
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const start = Date.now();
  try {
    const res = await callUnifiedLlm({
      settings,
      providerOverride: provider,
      modelOverride: model || getEffectiveModel(settings, provider),
      systemPrompt: 'Reply with OK only.',
      userText: 'Ping',
      maxOutputTokens: 64,
      jsonMode: false,
    });
    const latencyMs = Date.now() - start;
    return {
      ok: true,
      latencyMs,
      message: `Connected to ${PROVIDER_CATALOG[provider].name} (${res.model}) in ${latencyMs}ms (${res.inputTokens + res.outputTokens} tokens).`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
