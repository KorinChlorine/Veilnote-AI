import fs from 'node:fs';
import path from 'node:path';
import type {
  AppSettings,
  DeltaExtractionResult,
  MeetingMode,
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
    temperature: 0.15,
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
  imageDetail?: 'low' | 'auto';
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
    imageDetail: params.settings.efficiency.preset === 'ultra-lite' ? 'low' : 'auto',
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

  const points = Array.isArray(parsed.p) ? parsed.p.filter((x) => typeof x === 'string' && x.trim()) : [];
  const decisions = Array.isArray(parsed.d) ? parsed.d.filter((x) => typeof x === 'string' && x.trim()) : [];
  const questions = Array.isArray(parsed.q) ? parsed.q.filter((x) => typeof x === 'string' && x.trim()) : [];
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

  return {
    skip,
    transcript: typeof parsed.t === 'string' ? parsed.t.trim() : undefined,
    points,
    actions,
    decisions,
    questions,
    digest: nextDigest,
  };
}

function buildCompactDeltaSystemPrompt(mode: MeetingMode, maxDigestWords: number): string {
  const focus = MEETING_MODE_META[mode]?.focusPrompt ?? MEETING_MODE_META.general.focusPrompt;
  return [
    `Ultra-concise live meeting note extractor. Focus: ${focus}.`,
    `Return ONLY valid compact JSON.`,
    `If segment has only small talk, greetings, filler, or repeats [RECENT], return {"skip":true}.`,
    `Otherwise return: {"skip":false,"p":[max 3 crisp points],"a":[{"t":"action","o":"owner"}],"d":[decisions],"q":[open questions/risks],"g":"updated rolling context <=${maxDigestWords}w"}.`,
    `Be concrete: keep numbers, dates, names, specs. Omit empty arrays.`,
  ].join('\n');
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
  whisperSeconds?: number;
  whisperProvider?: 'groq-whisper' | 'openai-whisper';
}): Promise<DeltaExtractionResult> {
  const { compressed, savedTokensEst } = compressTranscriptDelta(
    params.text,
    params.settings.efficiency.stripFillers
  );

  const gate = evaluateMeaningfulness(
    compressed,
    params.settings.efficiency.minMeaningfulWords
  );

  if (!gate.pass) {
    // We skipped an entire LLM call! Estimate tokens saved (~system + context + delta + output)
    const avoidedTokens =
      140 +
      estimateTokens(params.rollingDigest) +
      estimateTokens(compressed) +
      110 +
      savedTokensEst;

    return {
      skip: true,
      transcript: compressed,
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
      skippedReason: `Low-signal speech (${gate.meaningfulWords} key words) — LLM call skipped`,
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
    `[NEW ${params.elapsedLabel} ${params.speakerHint}] ${compressed}`,
  ]
    .filter(Boolean)
    .join('\n');

  const systemPrompt = buildCompactDeltaSystemPrompt(
    params.mode,
    params.settings.efficiency.maxRollingDigestWords
  );

  const res = await callUnifiedLlm({
    settings: params.settings,
    systemPrompt,
    userText,
    maxOutputTokens: params.settings.efficiency.preset === 'ultra-lite' ? 260 : 380,
    jsonMode: true,
  });

  const parsed = safeParseJson<CompactDeltaJson>(res.text);
  const norm = normalizeDeltaJson(
    parsed,
    cappedCtx,
    params.settings.efficiency.maxRollingDigestWords
  );

  // Rolling-delta vs naive full-history savings estimate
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
}): Promise<DeltaExtractionResult> {
  const pipeline = resolveAudioPipeline(params.settings);
  const audioBuffer = Buffer.from(params.audioBase64, 'base64');

  // Path 1: Gemini Single-Pass Native Audio -> Delta JSON (1 API call total!)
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

    const systemPrompt = [
      `Listen to this meeting audio clip (${params.elapsedLabel}, source: ${params.speakerHint}). Focus: ${focus}.`,
      `Return ONLY compact JSON.`,
      `If silence, noise, filler, or nothing new beyond [RECENT], return {"skip":true,"t":""}.`,
      `Otherwise return: {"skip":false,"t":"clean 1-2 sentence verbatim/concise transcript","p":[max 3 important points],"a":[{"t":"action","o":"owner"}],"d":[decisions],"q":[questions/risks],"g":"updated <=${maxDigest}w rolling context"}.`,
    ].join('\n');

    const promptText = [
      attendeesHint ? `[PEOPLE] ${attendeesHint}` : '',
      glossaryHint ? `[TERMS] ${glossaryHint}` : '',
      cappedCtx ? `[CTX] ${cappedCtx}` : '',
      recentBlock ? `[RECENT] ${recentBlock}` : '',
      `Analyze the attached audio clip.`,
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
      maxOutputTokens: params.settings.efficiency.preset === 'ultra-lite' ? 320 : 450,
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
      // Single-pass avoids a separate STT + LLM prompt overhead (~180 tokens saved per chunk)
      savedTokensEstimate: norm.skip ? 220 : 140,
      estimatedCostUsd: cost,
      skippedReason: norm.skip ? 'No notable speech in audio clip' : undefined,
    };
  }

  // Path 2: Whisper STT -> Local Compression -> Importance Gate -> Delta LLM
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

  if (!rawTranscript || rawTranscript.trim().length < 4) {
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
      savedTokensEstimate: 220,
      estimatedCostUsd: estimateCostUsd({
        provider: params.settings.llmProvider,
        model: getEffectiveModel(params.settings, params.settings.llmProvider),
        inputTokens: 0,
        outputTokens: 0,
        whisperSeconds: params.durationSec,
        sttProvider: pipeline === 'custom-whisper' ? undefined : pipeline,
      }),
      skippedReason: 'No intelligible speech transcribed',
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
