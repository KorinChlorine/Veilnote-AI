import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type { AppSettings, EfficiencyPreset, ProviderId } from '../../shared/types';
import { EFFICIENCY_PRESETS, PROVIDER_CATALOG } from '../../shared/tokenOptimizer';
import { INPUT_LANGUAGES } from '../../shared/languageUtils';

interface OnboardingModalProps {
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onSaveApiKey: (provider: ProviderId, key: string) => Promise<void>;
  onTryDemo: () => void;
  onComplete: () => void;
}

const PROVIDERS: ProviderId[] = ['gemini', 'groq', 'openai', 'anthropic', 'custom'];

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  settings,
  onSaveSettings,
  onSaveApiKey,
  onTryDemo,
  onComplete,
}) => {
  const [step, setStep] = useState<1 | 2>(1);
  const [provider, setProvider] = useState<ProviderId>(settings.llmProvider || 'gemini');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [verifyState, setVerifyState] = useState<{ ok: boolean; msg: string } | null>(null);

  const [userName, setUserName] = useState(settings.userName || '');
  const [userRole, setUserRole] = useState(settings.userRole || '');
  const [language, setLanguage] = useState(settings.language || 'auto');
  const [preset, setPreset] = useState<EfficiencyPreset>(settings.efficiency.preset || 'balanced');

  const handleSaveAndVerify = async () => {
    const trimmed = apiKey.trim();
    if (!trimmed) return;
    setTesting(true);
    setVerifyState(null);
    try {
      const nextSettings: AppSettings = {
        ...settings,
        llmProvider: provider,
        llmModel: PROVIDER_CATALOG[provider].defaultModel,
      };
      await onSaveSettings(nextSettings);
      await onSaveApiKey(provider, trimmed);
      const res = await window.veilnote.testProviderConnection(
        provider,
        PROVIDER_CATALOG[provider].defaultModel
      );
      setVerifyState({ ok: res.ok, msg: res.message });
      if (res.ok) {
        window.setTimeout(() => setStep(2), 650);
      }
    } finally {
      setTesting(false);
    }
  };

  const handleFinish = async () => {
    await onSaveSettings({
      ...settings,
      llmProvider: provider,
      llmModel: PROVIDER_CATALOG[provider].defaultModel,
      userName: userName.trim(),
      userRole: userRole.trim(),
      language,
      efficiency: {
        ...EFFICIENCY_PRESETS[preset],
        tokenBudgetCap: 0,
      },
      onboardingCompleted: true,
    });
    onComplete();
  };

  const handleDismiss = async () => {
    await onSaveSettings({ ...settings, onboardingCompleted: true });
    onComplete();
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-glass" style={{ maxWidth: 620 }}>
        <div className="modal-header">
          <div className="row" style={{ gap: 9 }}>
            <div className="brand-orb">
              <Sparkles size={13} />
            </div>
            <div>
              <strong style={{ fontSize: 15 }}>Welcome to VeilNote</strong>
              <div className="muted" style={{ fontSize: 11 }}>
                Stealth AI Meeting &amp; Interview Assistant · Step {step} of 2
              </div>
            </div>
          </div>
          <button className="icon-btn" title="Skip setup" onClick={() => void handleDismiss()}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body col" style={{ gap: 14 }}>
          {step === 1 ? (
            <>
              <div
                className="glass-card row"
                style={{
                  borderColor: 'rgba(52,211,153,0.35)',
                  background: 'rgba(16,185,129,0.08)',
                  gap: 10,
                }}
              >
                <ShieldCheck size={20} color="#6ee7b7" style={{ flexShrink: 0 }} />
                <div style={{ fontSize: 12, lineHeight: 1.5, color: '#e4e4e7' }}>
                  <strong>Screen-Share Stealth is already ON.</strong> VeilNote uses native Windows
                  display exclusion so it stays invisible on Zoom, Teams, Meet, Discord, and OBS.
                  Your API keys are encrypted locally using Windows DPAPI.
                </div>
              </div>

              <div className="col" style={{ gap: 6 }}>
                <label style={{ fontSize: 12, fontWeight: 600 }}>
                  1. Choose Your AI Provider (Bring Your Own Key)
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 7 }}>
                  {PROVIDERS.map((p) => (
                    <button
                      key={p}
                      className={`glass-btn sm ${provider === p ? 'primary' : ''}`}
                      onClick={() => {
                        setProvider(p);
                        setVerifyState(null);
                      }}
                    >
                      {PROVIDER_CATALOG[p].name.replace('Google ', '').replace('Anthropic ', '')}
                    </button>
                  ))}
                </div>
                <p className="muted" style={{ fontSize: 11.5 }}>
                  {PROVIDER_CATALOG[provider].tagline}
                </p>
              </div>

              <div className="col" style={{ gap: 6 }}>
                <label style={{ fontSize: 12, fontWeight: 600 }}>
                  2. Paste {PROVIDER_CATALOG[provider].name} API Key
                </label>
                <div className="row" style={{ gap: 6 }}>
                  <input
                    className="glass-input mono"
                    style={{ flex: 1 }}
                    type={showKey ? 'text' : 'password'}
                    placeholder={PROVIDER_CATALOG[provider].keyPlaceholder}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && apiKey.trim()) void handleSaveAndVerify();
                    }}
                  />
                  <button className="icon-btn" onClick={() => setShowKey((v) => !v)}>
                    {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
                {verifyState && (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: verifyState.ok ? '#6ee7b7' : '#fda4af',
                      fontWeight: 500,
                    }}
                  >
                    {verifyState.msg}
                  </div>
                )}
              </div>

              <div className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    className="glass-btn sm"
                    onClick={() => {
                      void handleDismiss();
                      onTryDemo();
                    }}
                  >
                    <Sparkles size={12} /> Try Demo First
                  </button>
                  <button className="glass-btn sm" onClick={() => setStep(2)}>
                    Skip Key
                  </button>
                </div>

                <button
                  className="glass-btn primary"
                  disabled={!apiKey.trim() || testing}
                  onClick={() => void handleSaveAndVerify()}
                >
                  {testing ? <Loader2 size={14} className="spin" /> : <KeyRound size={14} />}
                  Save &amp; Verify <ArrowRight size={13} />
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="row" style={{ gap: 8 }}>
                <User size={16} color="#ffffff" />
                <strong style={{ fontSize: 13.5 }}>Personalize Your Stealth Copilot (Optional)</strong>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="col" style={{ gap: 4 }}>
                  <label className="muted" style={{ fontSize: 11 }}>Your Name</label>
                  <input
                    className="glass-input"
                    placeholder="e.g. Kharl"
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                  />
                </div>
                <div className="col" style={{ gap: 4 }}>
                  <label className="muted" style={{ fontSize: 11 }}>Your Role / Team</label>
                  <input
                    className="glass-input"
                    placeholder="e.g. Software Engineer / Founder"
                    value={userRole}
                    onChange={(e) => setUserRole(e.target.value)}
                  />
                </div>
              </div>

              <div className="col" style={{ gap: 4 }}>
                <label className="muted" style={{ fontSize: 11 }}>Spoken Meeting Language</label>
                <select
                  className="glass-select"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  {INPUT_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="col" style={{ gap: 6 }}>
                <label className="muted" style={{ fontSize: 11 }}>Default Capture Mode</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {(
                    [
                      { id: 'ultra-lite', label: 'Ultra-Lite', desc: 'Lowest token usage (40s batches)' },
                      { id: 'balanced', label: 'Balanced', desc: 'Crisp notes & low cost (22s batches)' },
                      { id: 'detailed', label: 'Detailed', desc: 'Richer detail (14s batches)' },
                      {
                        id: 'high-realtime',
                        label: 'High · Live Interview',
                        desc: '7s live transcript + Auto Screen Watch',
                      },
                    ] as Array<{ id: EfficiencyPreset; label: string; desc: string }>
                  ).map((p) => (
                    <button
                      key={p.id}
                      className="glass-card"
                      style={{
                        cursor: 'pointer',
                        textAlign: 'left',
                        padding: 10,
                        borderColor:
                          preset === p.id ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.12)',
                        background:
                          preset === p.id ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.04)',
                      }}
                      onClick={() => setPreset(p.id)}
                    >
                      <div className="row" style={{ justifyContent: 'space-between' }}>
                        <strong style={{ fontSize: 12.5, color: '#ffffff' }}>{p.label}</strong>
                        {preset === p.id && <CheckCircle2 size={13} color="#6ee7b7" />}
                      </div>
                      <div className="muted" style={{ fontSize: 10.5, marginTop: 3 }}>
                        {p.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
                <button className="glass-btn sm" onClick={() => setStep(1)}>
                  Back
                </button>
                <button className="glass-btn primary" onClick={() => void handleFinish()}>
                  <CheckCircle2 size={14} /> Launch VeilNote
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
