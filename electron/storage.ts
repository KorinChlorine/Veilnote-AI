import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ApiKeyStatusMap,
  AppSettings,
  MeetingSession,
  MeetingSummaryCard,
  ProviderId,
} from '../shared/types';
import { DEFAULT_SETTINGS, EFFICIENCY_PRESETS } from '../shared/tokenOptimizer';

const PROVIDERS: ProviderId[] = ['gemini', 'openai', 'groq', 'anthropic', 'custom'];

export function getDataRoot(): string {
  const dir = path.join(app.getPath('userData'), 'veilnote-data');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getMeetingsDir(): string {
  const dir = path.join(getDataRoot(), 'meetings');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getRecordingsDir(): string {
  const dir = path.join(getDataRoot(), 'recordings');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getScreenshotsDir(meetingId: string): string {
  const safeId = meetingId.replace(/[^a-zA-Z0-9_-]/g, '');
  const dir = path.join(getDataRoot(), 'screenshots', safeId || 'default');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getSettingsPath(): string {
  return path.join(getDataRoot(), 'settings.json');
}

function getVaultPath(): string {
  return path.join(getDataRoot(), 'keys.vault.json');
}

export function loadSettings(): AppSettings {
  const filePath = getSettingsPath();
  try {
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<AppSettings>;
      const preset = raw.efficiency?.preset ?? DEFAULT_SETTINGS.efficiency.preset;
      const presetDefaults = EFFICIENCY_PRESETS[preset] ?? DEFAULT_SETTINGS.efficiency;

      // Auto-migrate retired Gemini 2.0 / 2.5 Flash-Lite model IDs to active Gemini 3.5 Flash-Lite
      const retiredGeminiModels = new Set(['gemini-2.5-flash-lite', 'gemini-2.0-flash']);
      let migratedModel = raw.llmModel;
      let needsSave = false;
      if (
        (raw.llmProvider ?? 'gemini') === 'gemini' &&
        migratedModel &&
        retiredGeminiModels.has(migratedModel)
      ) {
        migratedModel = 'gemini-3.5-flash-lite';
        needsSave = true;
      }

      // Auto-migrate legacy 35k / 80k hard caps to Unlimited (0) so meetings never stop at ~20 mins
      const mergedEfficiency = {
        ...presetDefaults,
        ...(raw.efficiency ?? {}),
      };
      if (mergedEfficiency.tokenBudgetCap === 35000 || mergedEfficiency.tokenBudgetCap === 80000) {
        mergedEfficiency.tokenBudgetCap = 0;
        needsSave = true;
      }

      // Upgrade legacy hardcoded 'en' input language to 'auto' (multilingual) and 16kbps to crisp 32kbps
      let migratedLanguage = raw.language;
      if (raw.language === 'en' && !raw.outputLanguage) {
        migratedLanguage = 'auto';
        needsSave = true;
      }
      let migratedBitrate = raw.audioBitrateKbps;
      if (raw.audioBitrateKbps === 16) {
        migratedBitrate = 32;
        needsSave = true;
      }

      const loaded: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...raw,
        ...(migratedModel ? { llmModel: migratedModel } : {}),
        ...(migratedLanguage ? { language: migratedLanguage } : {}),
        ...(migratedBitrate ? { audioBitrateKbps: migratedBitrate } : {}),
        stealth: {
          ...DEFAULT_SETTINGS.stealth,
          ...(raw.stealth ?? {}),
        },
        efficiency: mergedEfficiency,
      };
      if (needsSave) {
        saveSettings(loaded);
      }
      return loaded;
    }
  } catch (err) {
    console.error('[VeilNote] Failed to load settings, using defaults:', err);
  }
  return structuredClone(DEFAULT_SETTINGS);
}

export function saveSettings(settings: AppSettings): AppSettings {
  const filePath = getSettingsPath();
  fs.writeFileSync(filePath, JSON.stringify(settings, null, 2), 'utf-8');
  return settings;
}

interface StoredVault {
  encrypted: boolean;
  entries: Partial<Record<ProviderId, string>>;
}

function readVaultRaw(): StoredVault {
  const filePath = getVaultPath();
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as StoredVault;
    }
  } catch (err) {
    console.error('[VeilNote] Failed to read key vault:', err);
  }
  return { encrypted: true, entries: {} };
}

function writeVaultRaw(vault: StoredVault): void {
  const filePath = getVaultPath();
  fs.writeFileSync(filePath, JSON.stringify(vault, null, 2), 'utf-8');
}

export function getApiKey(provider: ProviderId): string {
  const vault = readVaultRaw();
  const encoded = vault.entries[provider];
  if (!encoded) return '';
  try {
    if (vault.encrypted && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(encoded, 'base64')).trim();
    }
    return Buffer.from(encoded, 'base64').toString('utf-8').trim();
  } catch (err) {
    console.error(`[VeilNote] Failed to decrypt key for ${provider}:`, err);
    return '';
  }
}

export function setApiKey(provider: ProviderId, plainKey: string): ApiKeyStatusMap {
  const vault = readVaultRaw();
  const trimmed = plainKey.trim();

  if (!trimmed) {
    delete vault.entries[provider];
  } else if (safeStorage.isEncryptionAvailable()) {
    vault.encrypted = true;
    vault.entries[provider] = safeStorage.encryptString(trimmed).toString('base64');
  } else {
    vault.encrypted = false;
    vault.entries[provider] = Buffer.from(trimmed, 'utf-8').toString('base64');
  }

  writeVaultRaw(vault);
  return getApiKeyStatusMap();
}

function maskKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 5)}••••••${key.slice(-4)}`;
}

export function getApiKeyStatusMap(): ApiKeyStatusMap {
  const result = {} as ApiKeyStatusMap;
  for (const p of PROVIDERS) {
    const key = getApiKey(p);
    result[p] = {
      configured: key.length > 0,
      masked: maskKey(key),
    };
  }
  return result;
}

export function saveMeetingSession(meeting: MeetingSession): void {
  const safeId = meeting.id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return;
  const filePath = path.join(getMeetingsDir(), `${safeId}.json`);
  const payload = {
    ...meeting,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf-8');
}

export function loadMeetingSession(id: string): MeetingSession | null {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return null;
  const filePath = path.join(getMeetingsDir(), `${safeId}.json`);
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as MeetingSession;
  } catch (err) {
    console.error('[VeilNote] Failed to load meeting:', err);
    return null;
  }
}

export function listMeetingSummaries(): MeetingSummaryCard[] {
  const dir = getMeetingsDir();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  const summaries: MeetingSummaryCard[] = [];

  for (const file of files) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf-8')) as MeetingSession;
      summaries.push({
        id: m.id,
        title: m.title,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
        durationSec: m.durationSec || 0,
        mode: m.mode || 'general',
        status: m.status || 'completed',
        screenshotCount: m.screenshots?.length ?? 0,
        transcriptCount: m.transcripts?.length ?? 0,
        totalTokens: (m.tokenStats?.inputTokens ?? 0) + (m.tokenStats?.outputTokens ?? 0),
        estimatedCostUsd: m.tokenStats?.estimatedCostUsd ?? 0,
        hasAudio: Boolean(m.audioFilePath && fs.existsSync(m.audioFilePath)),
      });
    } catch {
      // skip corrupted file
    }
  }

  return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function deleteMeetingSession(id: string): void {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return;
  const session = loadMeetingSession(safeId);
  const filePath = path.join(getMeetingsDir(), `${safeId}.json`);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
  if (session?.audioFilePath && fs.existsSync(session.audioFilePath)) {
    try {
      fs.unlinkSync(session.audioFilePath);
    } catch {
      // ignore
    }
  }
  const shotsDir = path.join(getDataRoot(), 'screenshots', safeId);
  if (fs.existsSync(shotsDir)) {
    try {
      fs.rmSync(shotsDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export function saveMeetingAudioFile(
  meetingId: string,
  audioBase64: string,
  ext = 'webm'
): string {
  const safeId = meetingId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'webm';
  const filePath = path.join(getRecordingsDir(), `${safeId}.${safeExt}`);
  const buffer = Buffer.from(audioBase64, 'base64');
  fs.writeFileSync(filePath, buffer);
  return filePath;
}
