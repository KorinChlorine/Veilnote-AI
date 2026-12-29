import React, { useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Keyboard,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sliders,
  User,
  X,
  Zap,
} from 'lucide-react';
import type {
  ApiKeyStatusMap,
  AppSettings,
  EfficiencyPreset,
  FrostStyle,
  ProviderId,
  StealthSettings,
  StealthStatus,
  SttProviderId,
} from '../../shared/types';
import {
  EFFICIENCY_PRESETS,
  NOTE_TEMPLATE_META,
  PROVIDER_CATALOG,
} from '../../shared/tokenOptimizer';
import { INPUT_LANGUAGES, OUTPUT_LANGUAGES } from '../../shared/languageUtils';
import type { NoteTemplate } from '../../shared/types';

interface SettingsModalProps {
  settings: AppSettings;
  keyStatus: ApiKeyStatusMap;
  stealth: StealthStatus;
  onClose: () => void;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onSaveApiKey: (provider: ProviderId, key: string) => Promise<void>;
  onUpdateStealth: (patch: Partial<StealthSettings>) => Promise<void>;
  onVerifyStealth: () => Promise<void>;
}

const PROVIDER_ORDER: ProviderId[] = ['gemini', 'groq', 'openai', 'anthropic', 'custom'];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  keyStatus,
  stealth,
  onClose,
  onSaveSettings,
  onSaveApiKey,
  onUpdateStealth,
  onVerifyStealth,
}) => {
  const [tab, setTab] = useState<'keys' | 'profile' | 'efficiency' | 'context' | 'stealth'>('keys');
  const [draft, setDraft] = useState<AppSettings>(() => structuredClone(settings));
  const [keyInputs, setKeyInputs] = useState<Record<ProviderId, string>>({
    gemini: '',
    openai: '',
    groq: '',
    anthropic: '',
    custom: '',
  });
  const [showKey, setShowKey] = useState<Record<ProviderId, boolean>>({
    gemini: false,
    openai: false,
    groq: false,
    anthropic: false,
    custom: false,
  });
  const [testingProvider, setTestingProvider] = useState<ProviderId | null>(null);
  const [testMessages, setTestMessages] = useState<
    Partial<Record<ProviderId, { ok: boolean; msg: string }>>
  >({});
  const [liveGeminiModels, setLiveGeminiModels] = useState<Array<{ id: string; label: string }>>(
    []
  );
  const [loadingGeminiModels, setLoadingGeminiModels] = useState(false);

  const applySettings = async (next: AppSettings) => {
    setDraft(next);
    await onSaveSettings(next);
  };

  const handleRefreshGeminiModels = async () => {
    setLoadingGeminiModels(true);
    try {
      const models = await window.veilnote.listGeminiModels();
      setLiveGeminiModels(models);
      if (models.length > 0 && !models.some((m) => m.id === draft.llmModel)) {
        void applySettings({ ...draft, llmModel: models[0].id });
      }
      setTestMessages((prev) => ({
        ...prev,
        gemini: {
          ok: models.length > 0,
          msg:
            models.length > 0
              ? `Loaded ${models.length} active Gemini models from your API key.`
              : 'Save a Gemini API key first to fetch available models.',
        },
      }));
    } catch (err) {
      setTestMessages((prev) => ({
        ...prev,
        gemini: { ok: false, msg: err instanceof Error ? err.message : String(err) },
      }));
    } finally {
      setLoadingGeminiModels(false);
    }
  };

  const handlePreset = (preset: EfficiencyPreset) => {
    const next: AppSettings = {
      ...draft,
      efficiency: {
        ...EFFICIENCY_PRESETS[preset],
        tokenBudgetCap: draft.efficiency.tokenBudgetCap, // keep user's chosen checkpoint (default 0 = unlimited)
      },
    };
    void applySettings(next);
  };

  const handleSaveKey = async (provider: ProviderId) => {
    const val = keyInputs[provider].trim();
    await onSaveApiKey(provider, val);
    setKeyInputs((prev) => ({ ...prev, [provider]: '' }));
  };

  const handleClearKey = async (provider: ProviderId) => {
    await onSaveApiKey(provider, '');
  };

  const handleTest = async (provider: ProviderId) => {
    setTestingProvider(provider);
    try {
      const model =
        provider === draft.llmProvider
          ? draft.llmModel
          : PROVIDER_CATALOG[provider].defaultModel;
      const res = await window.veilnote.testProviderConnection(provider, model);
      setTestMessages((prev) => ({
        ...prev,
        [provider]: { ok: res.ok, msg: res.message },
      }));
    } finally {
      setTestingProvider(null);
    }
  };

  const activeCatalog = PROVIDER_CATALOG[draft.llmProvider];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-glass" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="row" style={{ gap: 10 }}>
            <Sliders size={16} color="#ffffff" />
            <strong style={{ fontSize: 15 }}>Settings, API Keys & Stealth Engine</strong>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '10px 18px 0' }}>
          <div className="tab-pills" style={{ display: 'inline-flex' }}>
            <button
              className={`tab-pill ${tab === 'keys' ? 'active' : ''}`}
              onClick={() => setTab('keys')}
            >
              <KeyRound size={13} /> API Keys
            </button>
            <button
              className={`tab-pill ${tab === 'profile' ? 'active' : ''}`}
              onClick={() => setTab('profile')}
            >
              <User size={13} /> About Me
            </button>
            <button
              className={`tab-pill ${tab === 'efficiency' ? 'active' : ''}`}
              onClick={() => setTab('efficiency')}
            >
              <Zap size={13} /> Token Efficiency
            </button>
            <button
              className={`tab-pill ${tab === 'context' ? 'active' : ''}`}
              onClick={() => setTab('context')}
            >
              <BookOpen size={13} /> Glossary & People
            </button>
            <button
              className={`tab-pill ${tab === 'stealth' ? 'active' : ''}`}
              onClick={() => setTab('stealth')}
            >
              <ShieldCheck size={13} /> Stealth & Glass
            </button>
          </div>
        </div>

        <div className="modal-body">
          {tab === 'keys' && (
            <div className="col" style={{ gap: 14 }}>
              <div className="glass-card">
                <div className="glass-card-title">
                  <span>Active AI Pipeline</span>
                  <span
                    className="row"
                    style={{ color: '#6ee7b7', fontSize: 11, textTransform: 'none' }}
                  >
                    <Lock size={11} /> Keys encrypted via Windows DPAPI
                  </span>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.35fr) minmax(0, 1fr)',
                    gap: 10,
                    alignItems: 'end',
                  }}
                >
                  <div className="col" style={{ gap: 4, minWidth: 0 }}>
                    <label className="muted" style={{ fontSize: 11 }}>
                      Summarization &amp; Vision Provider
                    </label>
                    <select
                      className="glass-select"
                      value={draft.llmProvider}
                      onChange={(e) => {
                        const p = e.target.value as ProviderId;
                        void applySettings({
                          ...draft,
                          llmProvider: p,
                          llmModel: PROVIDER_CATALOG[p].defaultModel,
                        });
                      }}
                    >
                      {PROVIDER_ORDER.map((p) => (
                        <option key={p} value={p}>
                          {PROVIDER_CATALOG[p].name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="col" style={{ gap: 4, minWidth: 0 }}>
                    <div className="row" style={{ justifyContent: 'space-between', gap: 4 }}>
                      <label
                        className="muted"
                        style={{
                          fontSize: 11,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        Model
                      </label>
                      {draft.llmProvider === 'gemini' && keyStatus.gemini.configured && (
                        <button
                          className="glass-btn sm"
                          style={{ padding: '1px 6px', fontSize: 10, flexShrink: 0 }}
                          onClick={() => void handleRefreshGeminiModels()}
                          disabled={loadingGeminiModels}
                          title="Fetch live Gemini models available on your API key"
                        >
                          <RefreshCw size={10} className={loadingGeminiModels ? 'spin' : ''} />
                          Fetch Live
                        </button>
                      )}
                    </div>
                    {draft.llmProvider === 'custom' ? (
                      <input
                        className="glass-input"
                        value={draft.customModel}
                        onChange={(e) =>
                          void applySettings({ ...draft, customModel: e.target.value })
                        }
                        placeholder="e.g. google/gemini-3.5-flash-lite"
                      />
                    ) : (
                      <select
                        className="glass-select"
                        value={draft.llmModel}
                        onChange={(e) =>
                          void applySettings({ ...draft, llmModel: e.target.value })
                        }
                      >
                        {(draft.llmProvider === 'gemini' && liveGeminiModels.length > 0
                          ? liveGeminiModels
                          : activeCatalog.models
                        ).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="col" style={{ gap: 4, minWidth: 0 }}>
                    <label className="muted" style={{ fontSize: 11 }}>
                      Speech-to-Text Engine
                    </label>
                    <select
                      className="glass-select"
                      value={draft.sttProvider}
                      onChange={(e) =>
                        void applySettings({
                          ...draft,
                          sttProvider: e.target.value as SttProviderId,
                        })
                      }
                    >
                      <option value="auto">Auto (Best Low-Token)</option>
                      <option value="gemini-native">Gemini Single-Pass Audio</option>
                      <option value="groq-whisper">Groq Whisper Turbo ($0.04/hr)</option>
                      <option value="openai-whisper">OpenAI Transcribe / Whisper</option>
                      <option value="custom-whisper">Custom Whisper Endpoint</option>
                    </select>
                  </div>
                </div>

                {draft.llmProvider === 'custom' && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: 10,
                      marginTop: 10,
                    }}
                  >
                    <div className="col" style={{ gap: 4 }}>
                      <label className="muted" style={{ fontSize: 11 }}>
                        Custom Chat Base URL
                      </label>
                      <input
                        className="glass-input"
                        value={draft.customBaseUrl}
                        onChange={(e) =>
                          void applySettings({ ...draft, customBaseUrl: e.target.value })
                        }
                        placeholder="https://openrouter.ai/api/v1"
                      />
                    </div>
                    <div className="col" style={{ gap: 4 }}>
                      <label className="muted" style={{ fontSize: 11 }}>
                        Custom Whisper Endpoint (Optional)
                      </label>
                      <input
                        className="glass-input"
                        value={draft.customSttUrl}
                        onChange={(e) =>
                          void applySettings({ ...draft, customSttUrl: e.target.value })
                        }
                        placeholder="http://localhost:8000/v1/audio/transcriptions"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="col" style={{ gap: 10 }}>
                {PROVIDER_ORDER.map((pid) => {
                  const info = PROVIDER_CATALOG[pid];
                  const status = keyStatus[pid];
                  const testRes = testMessages[pid];

                  return (
                    <div key={pid} className="glass-card" style={{ padding: 12 }}>
                      <div
                        className="row"
                        style={{ justifyContent: 'space-between', marginBottom: 4 }}
                      >
                        <div className="row" style={{ gap: 8 }}>
                          <strong style={{ fontSize: 13 }}>{info.name}</strong>
                          {status?.configured ? (
                            <span
                              className="glass-pill stealth-on"
                              style={{ fontSize: 10.5, padding: '2px 8px' }}
                            >
                              <CheckCircle2 size={11} /> Saved ({status.masked})
                            </span>
                          ) : (
                            <span
                              className="glass-pill"
                              style={{ fontSize: 10.5, padding: '2px 8px', color: '#a1a1aa' }}
                            >
                              Not configured
                            </span>
                          )}
                        </div>
                        <div className="row" style={{ gap: 6 }}>
                          {status?.configured && (
                            <>
                              <button
                                className="glass-btn sm"
                                onClick={() => void handleTest(pid)}
                                disabled={testingProvider === pid}
                              >
                                {testingProvider === pid ? (
                                  <Loader2 size={12} className="spin" />
                                ) : (
                                  'Test'
                                )}
                              </button>
                              <button
                                className="glass-btn danger sm"
                                onClick={() => void handleClearKey(pid)}
                              >
                                Clear
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <p className="muted" style={{ fontSize: 11.5, marginBottom: 8 }}>
                        {info.tagline}
                      </p>
                      <div className="row" style={{ gap: 6 }}>
                        <input
                          className="glass-input mono"
                          style={{ flex: 1 }}
                          type={showKey[pid] ? 'text' : 'password'}
                          placeholder={
                            status?.configured
                              ? 'Enter new key to replace saved key...'
                              : info.keyPlaceholder
                          }
                          value={keyInputs[pid]}
                          onChange={(e) =>
                            setKeyInputs((prev) => ({ ...prev, [pid]: e.target.value }))
                          }
                        />
                        <button
                          className="icon-btn"
                          onClick={() =>
                            setShowKey((prev) => ({ ...prev, [pid]: !prev[pid] }))
                          }
                        >
                          {showKey[pid] ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                        <button
                          className="glass-btn primary sm"
                          disabled={!keyInputs[pid].trim()}
                          onClick={() => void handleSaveKey(pid)}
                        >
                          Save Key
                        </button>
                      </div>
                      {testRes && (
                        <div
                          style={{
                            marginTop: 7,
                            fontSize: 11.5,
                            color: testRes.ok ? '#6ee7b7' : '#fda4af',
                            fontWeight: 500,
                          }}
                        >
                          {testRes.msg}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'profile' && (
            <div className="col" style={{ gap: 14 }}>
              <div className="glass-card col" style={{ gap: 11 }}>
                <div className="glass-card-title">
                  <span>About Me (AI Copilot Identity)</span>
                </div>
                <p className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                  Tell VeilNote who you are so Copilot, Smart Replies (&quot;What to Say&quot;), and
                  follow-ups are tailored specifically to your role, goals, and perspective.
                </p>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="col" style={{ gap: 4 }}>
                    <label style={{ fontSize: 12, fontWeight: 600 }}>Your Name</label>
                    <input
                      className="glass-input"
                      placeholder="e.g. Kharl"
                      value={draft.userName || ''}
                      onChange={(e) =>
                        void applySettings({ ...draft, userName: e.target.value })
                      }
                    />
                  </div>
                  <div className="col" style={{ gap: 4 }}>
                    <label style={{ fontSize: 12, fontWeight: 600 }}>Role / Company / Team</label>
                    <input
                      className="glass-input"
                      placeholder="e.g. Senior Frontend Engineer @ Acme"
                      value={draft.userRole || ''}
                      onChange={(e) =>
                        void applySettings({ ...draft, userRole: e.target.value })
                      }
                    />
                  </div>
                </div>

                <div className="col" style={{ gap: 4 }}>
                  <label style={{ fontSize: 12, fontWeight: 600 }}>
                    Personal Context, Priorities &amp; Extra Instructions for AI
                  </label>
                  <textarea
                    className="glass-textarea"
                    rows={4}
                    placeholder="e.g. I'm leading the Q3 mobile launch. Always highlight blockers affecting frontend/API timelines, remind me to confirm deadlines, and keep answers easy to read aloud."
                    value={draft.userBio || ''}
                    onChange={(e) =>
                      void applySettings({ ...draft, userBio: e.target.value })
                    }
                  />
                </div>

                <div className="col" style={{ gap: 6 }}>
                  <label style={{ fontSize: 12, fontWeight: 600 }}>Copilot Response Tone</label>
                  <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    {(
                      [
                        { id: 'concise', label: 'Concise' },
                        { id: 'executive', label: 'Executive' },
                        { id: 'technical', label: 'Technical' },
                        { id: 'friendly', label: 'Friendly' },
                        { id: 'direct', label: 'Ultra-Direct' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        className={`glass-btn sm ${draft.copilotTone === t.id ? 'primary' : ''}`}
                        onClick={() => void applySettings({ ...draft, copilotTone: t.id })}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'efficiency' && (
            <div className="col" style={{ gap: 14 }}>
              <div className="glass-card">
                <div className="glass-card-title">
                  <span>Performance &amp; Real-Time Preset</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  {(
                    [
                      {
                        id: 'ultra-lite',
                        title: 'Ultra-Lite',
                        desc: '40s speech batches · 110w digest · 960px low-tok vision · max token savings',
                      },
                      {
                        id: 'balanced',
                        title: 'Balanced',
                        desc: '22s speech batches · 160w digest · 1280px vision · crisp grounded notes',
                      },
                      {
                        id: 'detailed',
                        title: 'Detailed',
                        desc: '14s speech batches · 220w digest · 1440px vision · richer detail',
                      },
                      {
                        id: 'high-realtime',
                        title: 'High · Live Interview (Instant)',
                        desc: '7s real-time voice transcript · auto live screen watch (6s) · 1440px high-detail vision · instant context',
                      },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      onClick={() => handlePreset(p.id)}
                      className="glass-card"
                      style={{
                        cursor: 'pointer',
                        textAlign: 'left',
                        borderColor:
                          draft.efficiency.preset === p.id
                            ? 'rgba(255,255,255,0.55)'
                            : 'rgba(255,255,255,0.12)',
                        background:
                          draft.efficiency.preset === p.id
                            ? 'rgba(255,255,255,0.12)'
                            : 'rgba(255,255,255,0.04)',
                        color: '#f4f4f5',
                      }}
                    >
                      <div
                        className="row"
                        style={{ justifyContent: 'space-between', marginBottom: 4 }}
                      >
                        <strong style={{ fontSize: 13, color: '#ffffff' }}>{p.title}</strong>
                        {draft.efficiency.preset === p.id && (
                          <CheckCircle2 size={14} color="#ffffff" />
                        )}
                      </div>
                      <p className="muted" style={{ fontSize: 11, lineHeight: 1.45 }}>
                        {p.desc}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Live Screen Watch & Anti-Hallucination Controls */}
              <div className="glass-card col" style={{ gap: 11 }}>
                <div className="glass-card-title">
                  <span>Accuracy, Live Screen Watch &amp; Languages</span>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)',
                    gap: 10,
                  }}
                >
                  <div className="col" style={{ gap: 4, minWidth: 0 }}>
                    <label className="muted" style={{ fontSize: 11 }}>
                      Spoken Input Language
                    </label>
                    <select
                      className="glass-select"
                      value={draft.language || 'auto'}
                      onChange={(e) => void applySettings({ ...draft, language: e.target.value })}
                    >
                      {INPUT_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="col" style={{ gap: 4, minWidth: 0 }}>
                    <label className="muted" style={{ fontSize: 11 }}>
                      Output Notes Language
                    </label>
                    <select
                      className="glass-select"
                      value={draft.outputLanguage || 'same'}
                      onChange={(e) =>
                        void applySettings({ ...draft, outputLanguage: e.target.value })
                      }
                    >
                      {OUTPUT_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="col" style={{ gap: 4, minWidth: 0 }}>
                    <label className="muted" style={{ fontSize: 11 }}>
                      Default Note Template
                    </label>
                    <select
                      className="glass-select"
                      value={draft.noteTemplate || 'structured'}
                      onChange={(e) =>
                        void applySettings({
                          ...draft,
                          noteTemplate: e.target.value as NoteTemplate,
                        })
                      }
                    >
                      {(Object.keys(NOTE_TEMPLATE_META) as NoteTemplate[]).map((tpl) => (
                        <option key={tpl} value={tpl}>
                          {NOTE_TEMPLATE_META[tpl].label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="row" style={{ justifyContent: 'space-between', paddingTop: 4 }}>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                      Strict Anti-Hallucination Grounding
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      Enforces verbatim-only extraction, drops silence/noise hallucinations, and
                      prevents invented facts
                    </div>
                  </div>
                  <div
                    className={`toggle-switch ${draft.efficiency.antiHallucinationStrict !== false ? 'on' : ''}`}
                    onClick={() =>
                      void applySettings({
                        ...draft,
                        efficiency: {
                          ...draft.efficiency,
                          antiHallucinationStrict:
                            draft.efficiency.antiHallucinationStrict === false,
                        },
                      })
                    }
                  />
                </div>

                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                      Auto Live Screen Watch (Stealth Vision Sync)
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      Checks screen every {draft.efficiency.liveScreenIntervalSec || 6}s while
                      listening — 0 tokens when screen is unchanged, instant AI update on slide/code
                      changes
                    </div>
                  </div>
                  <div
                    className={`toggle-switch ${draft.efficiency.liveScreenWatch ? 'on' : ''}`}
                    onClick={() =>
                      void applySettings({
                        ...draft,
                        efficiency: {
                          ...draft.efficiency,
                          liveScreenWatch: !draft.efficiency.liveScreenWatch,
                        },
                      })
                    }
                  />
                </div>

                {draft.efficiency.liveScreenWatch && (
                  <div className="col" style={{ gap: 4 }}>
                    <div className="row" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                      <span>Screen Watch Check Interval</span>
                      <span className="mono">{draft.efficiency.liveScreenIntervalSec || 6}s</span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={20}
                      value={draft.efficiency.liveScreenIntervalSec || 6}
                      onChange={(e) =>
                        void applySettings({
                          ...draft,
                          efficiency: {
                            ...draft.efficiency,
                            liveScreenIntervalSec: Number(e.target.value),
                          },
                        })
                      }
                      className="glass-range"
                    />
                  </div>
                )}
              </div>

              <div className="glass-card col" style={{ gap: 12 }}>
                <div className="glass-card-title">
                  <span>Soft Token Checkpoint & Fine-Tuning</span>
                </div>

                <div
                  style={{
                    padding: '9px 11px',
                    borderRadius: 10,
                    background: 'rgba(255,255,255,0.05)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    fontSize: 11.5,
                    color: '#d4d4d8',
                  }}
                >
                  <strong>User-Controlled Stop:</strong> VeilNote never stops summarizing on its
                  own. Set to <strong>Unlimited (0)</strong> to keep going until you hit Stop, or
                  pick a large soft checkpoint (up to 2M tokens) to get a reminder banner where you
                  choose whether to keep going or end the session.
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                  <div className="col" style={{ gap: 4 }}>
                    <div className="row" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                      <span>Speech Batch Interval</span>
                      <span className="mono">{draft.efficiency.chunkDurationSec}s</span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={60}
                      value={draft.efficiency.chunkDurationSec}
                      onChange={(e) =>
                        void applySettings({
                          ...draft,
                          efficiency: {
                            ...draft.efficiency,
                            chunkDurationSec: Number(e.target.value),
                          },
                        })
                      }
                      className="glass-range"
                    />
                  </div>

                  <div className="col" style={{ gap: 4 }}>
                    <div className="row" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                      <span>Rolling Context Cap</span>
                      <span className="mono">{draft.efficiency.maxRollingDigestWords} words</span>
                    </div>
                    <input
                      type="range"
                      min={60}
                      max={260}
                      step={10}
                      value={draft.efficiency.maxRollingDigestWords}
                      onChange={(e) =>
                        void applySettings({
                          ...draft,
                          efficiency: {
                            ...draft.efficiency,
                            maxRollingDigestWords: Number(e.target.value),
                          },
                        })
                      }
                      className="glass-range"
                    />
                  </div>

                  <div className="col" style={{ gap: 4 }}>
                    <div className="row" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                      <span>Screenshot Max Width (Vision Cost)</span>
                      <span className="mono">{draft.efficiency.screenshotMaxWidth}px</span>
                    </div>
                    <input
                      type="range"
                      min={720}
                      max={1600}
                      step={80}
                      value={draft.efficiency.screenshotMaxWidth}
                      onChange={(e) =>
                        void applySettings({
                          ...draft,
                          efficiency: {
                            ...draft.efficiency,
                            screenshotMaxWidth: Number(e.target.value),
                          },
                        })
                      }
                      className="glass-range"
                    />
                  </div>

                  <div className="col" style={{ gap: 4 }}>
                    <div className="row" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                      <span>Soft Token Checkpoint (0 = Unlimited)</span>
                      <span className="mono" style={{ fontWeight: 700 }}>
                        {draft.efficiency.tokenBudgetCap === 0
                          ? 'Unlimited'
                          : `${(draft.efficiency.tokenBudgetCap / 1000).toLocaleString()}k`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2000000}
                      step={50000}
                      value={draft.efficiency.tokenBudgetCap}
                      onChange={(e) =>
                        void applySettings({
                          ...draft,
                          efficiency: {
                            ...draft.efficiency,
                            tokenBudgetCap: Number(e.target.value),
                          },
                        })
                      }
                      className="glass-range"
                    />
                  </div>
                </div>

                <div className="row" style={{ justifyContent: 'space-between', paddingTop: 4 }}>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                      Strip Verbal Fillers Locally
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      Removes &quot;um, uh, like, you know&quot; and repeated phrases before calling
                      AI
                    </div>
                  </div>
                  <div
                    className={`toggle-switch ${draft.efficiency.stripFillers ? 'on' : ''}`}
                    onClick={() =>
                      void applySettings({
                        ...draft,
                        efficiency: {
                          ...draft.efficiency,
                          stripFillers: !draft.efficiency.stripFillers,
                        },
                      })
                    }
                  />
                </div>

                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                      Perceptual Screenshot Deduplication
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      Skips re-analyzing the exact same slide if nothing on screen changed
                    </div>
                  </div>
                  <div
                    className={`toggle-switch ${draft.efficiency.dedupeScreenshots ? 'on' : ''}`}
                    onClick={() =>
                      void applySettings({
                        ...draft,
                        efficiency: {
                          ...draft.efficiency,
                          dedupeScreenshots: !draft.efficiency.dedupeScreenshots,
                        },
                      })
                    }
                  />
                </div>
              </div>
            </div>
          )}

          {tab === 'context' && (
            <div className="col" style={{ gap: 14 }}>
              <div className="glass-card col" style={{ gap: 10 }}>
                <div className="glass-card-title">
                  <span>Default Attendee Roster & Domain Dictionary</span>
                </div>
                <p className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                  Adding team names and project acronyms costs only ~15 tokens per batch and
                  dramatically improves spelling accuracy for action item owners and technical terms.
                </p>

                <div className="col" style={{ gap: 4 }}>
                  <label style={{ fontSize: 12, fontWeight: 600 }}>
                    Frequent Attendees / Speakers
                  </label>
                  <input
                    className="glass-input"
                    placeholder="e.g. Kharl, Maya (PM), Alex (Backend), Client: Acme Corp"
                    value={draft.defaultAttendees}
                    onChange={(e) =>
                      void applySettings({ ...draft, defaultAttendees: e.target.value })
                    }
                  />
                </div>

                <div className="col" style={{ gap: 4 }}>
                  <label style={{ fontSize: 12, fontWeight: 600 }}>
                    Custom Glossary, Acronyms & Focus Rules
                  </label>
                  <textarea
                    className="glass-textarea"
                    rows={4}
                    placeholder="e.g. Acronyms: ARR, SOC2, PKCE, K8s. Always flag pricing quotes, exact dates, and blockers."
                    value={draft.customGlossary}
                    onChange={(e) =>
                      void applySettings({ ...draft, customGlossary: e.target.value })
                    }
                  />
                </div>
              </div>
            </div>
          )}

          {tab === 'stealth' && (
            <div className="col" style={{ gap: 14 }}>
              <div
                className="glass-card"
                style={{
                  borderColor: stealth.contentProtection
                    ? 'rgba(5,150,105,0.4)'
                    : 'rgba(217,119,6,0.45)',
                }}
              >
                <div
                  className="row"
                  style={{ justifyContent: 'space-between', marginBottom: 10 }}
                >
                  <div>
                    <strong style={{ fontSize: 14 }}>
                      Invisible During Screen Sharing (WDA_EXCLUDEFROMCAPTURE)
                    </strong>
                    <p className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                      Uses native Windows display affinity (Build {stealth.osBuild || '19041+'}) so
                      VeilNote is completely invisible in Zoom, Teams, Google Meet, Discord, OBS,
                      and screen captures.
                    </p>
                  </div>
                  <div
                    className={`toggle-switch ${stealth.contentProtection ? 'on' : ''}`}
                    onClick={() =>
                      void onUpdateStealth({ contentProtection: !stealth.contentProtection })
                    }
                  />
                </div>

                <button className="glass-btn emerald sm" onClick={() => void onVerifyStealth()}>
                  <ShieldCheck size={13} /> Run Live Windows Protection Verification
                </button>
              </div>

              {/* White Glass Frost Appearance */}
              <div className="glass-card col" style={{ gap: 10 }}>
                <div className="glass-card-title">
                  <span>Black Glass Transparency Style</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                  {(
                    [
                      { id: 'crystal', label: 'Smoke', desc: 'Ultra see-through black glass' },
                      { id: 'alabaster', label: 'Obsidian', desc: 'Balanced dark frosted glass' },
                      { id: 'pearl', label: 'Matte', desc: 'High-contrast deep black glass' },
                    ] as Array<{ id: FrostStyle; label: string; desc: string }>
                  ).map((f) => (
                    <button
                      key={f.id}
                      className="glass-card"
                      style={{
                        cursor: 'pointer',
                        textAlign: 'left',
                        borderColor:
                          stealth.frostStyle === f.id
                            ? 'rgba(255,255,255,0.45)'
                            : 'rgba(255,255,255,0.1)',
                        background:
                          stealth.frostStyle === f.id
                            ? 'rgba(255,255,255,0.1)'
                            : 'rgba(255,255,255,0.03)',
                      }}
                      onClick={() => void onUpdateStealth({ frostStyle: f.id })}
                    >
                      <div className="row" style={{ justifyContent: 'space-between' }}>
                        <strong style={{ fontSize: 12.5, color: '#ffffff' }}>{f.label}</strong>
                        {stealth.frostStyle === f.id && <CheckCircle2 size={13} color="#ffffff" />}
                      </div>
                      <p className="muted" style={{ fontSize: 11, marginTop: 3 }}>
                        {f.desc}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="glass-card col" style={{ gap: 12 }}>
                <div className="glass-card-title">
                  <span>Meeting-Ready Window Controls</span>
                </div>

                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                      Hide from Taskbar & Alt+Tab
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      Keeps VeilNote accessible only via System Tray or Ctrl+Shift+H
                    </div>
                  </div>
                  <div
                    className={`toggle-switch ${stealth.skipTaskbar ? 'on' : ''}`}
                    onClick={() => void onUpdateStealth({ skipTaskbar: !stealth.skipTaskbar })}
                  />
                </div>

                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>Always on Top</div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      Floats cleanly above full-screen slides and meeting windows
                    </div>
                  </div>
                  <div
                    className={`toggle-switch ${stealth.alwaysOnTop ? 'on' : ''}`}
                    onClick={() => void onUpdateStealth({ alwaysOnTop: !stealth.alwaysOnTop })}
                  />
                </div>

                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>Ghost Click-Through Mode</div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      Clicks pass straight through VeilNote to your meeting beneath (toggle anytime
                      with Ctrl+Shift+G)
                    </div>
                  </div>
                  <div
                    className={`toggle-switch ${stealth.clickThrough ? 'on' : ''}`}
                    onClick={() => void onUpdateStealth({ clickThrough: !stealth.clickThrough })}
                  />
                </div>
              </div>

              <div className="glass-card">
                <div className="glass-card-title">
                  <span>Global Meeting Hotkeys</span>
                  <Keyboard size={13} />
                </div>
                <div
                  style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12 }}
                >
                  {[
                    ['Ctrl + Shift + H', 'Panic Hide / Show VeilNote'],
                    ['Ctrl + Shift + A', 'Instant Answer (Screen + Voice)'],
                    ['Ctrl + Shift + S', 'Stealth Screenshot Context'],
                    ['Ctrl + Shift + C', 'Catch Me Up (Last 2 Mins)'],
                    ['Ctrl + Shift + P', 'Pause / Resume Listening'],
                    ['Ctrl + Shift + G', 'Toggle Ghost Click-Through'],
                    ['Ctrl + Shift + M', 'Bookmark Current Moment'],
                  ].map(([keys, desc]) => (
                    <div
                      key={keys}
                      className="row"
                      style={{
                        justifyContent: 'space-between',
                        padding: '7px 10px',
                        borderRadius: 8,
                        background: 'rgba(255,255,255,0.05)',
                      }}
                    >
                      <span className="muted">{desc}</span>
                      <code className="mono" style={{ fontSize: 11, color: '#ffffff', fontWeight: 600 }}>
                        {keys}
                      </code>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
