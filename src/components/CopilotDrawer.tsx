import React, { useState } from 'react';
import {
  Activity,
  Bot,
  Camera,
  History,
  Loader2,
  MessageSquareQuote,
  Send,
  Sparkles,
  TrendingDown,
  Zap,
} from 'lucide-react';
import type {
  ChunkActivityLog,
  CopilotMessage,
  TokenStats,
} from '../../shared/types';
import { MarkdownViewer } from './MarkdownViewer';

interface CopilotDrawerProps {
  messages: CopilotMessage[];
  tokenStats: TokenStats;
  tokenBudgetCap: number;
  activityLog: ChunkActivityLog[];
  hasScreenshots: boolean;
  isAsking: boolean;
  isCatchingUp: boolean;
  isSuggestingReply: boolean;
  onAsk: (question: string, includeLastScreenshot: boolean) => void;
  onCatchUp: () => void;
  onSuggestReplies: () => void;
}

const QUICK_PROMPTS = [
  'Summarize the last 2 minutes',
  'List all action items & owners',
  'What did the latest screenshot show?',
  'Spot any risks or contradictions',
];

export const CopilotDrawer: React.FC<CopilotDrawerProps> = ({
  messages,
  tokenStats,
  tokenBudgetCap,
  activityLog,
  hasScreenshots,
  isAsking,
  isCatchingUp,
  isSuggestingReply,
  onAsk,
  onCatchUp,
  onSuggestReplies,
}) => {
  const [tab, setTab] = useState<'copilot' | 'efficiency'>('copilot');
  const [input, setInput] = useState('');
  const [includeShot, setIncludeShot] = useState(false);

  const totalUsed = tokenStats.inputTokens + tokenStats.outputTokens;
  const totalPotential = totalUsed + tokenStats.savedTokensEstimate;
  const savedPct =
    totalPotential > 0
      ? Math.min(98, Math.round((tokenStats.savedTokensEstimate / totalPotential) * 100))
      : 0;
  const budgetPct =
    tokenBudgetCap > 0 ? Math.min(100, Math.round((totalUsed / tokenBudgetCap) * 100)) : 0;

  const submit = (q?: string) => {
    const query = (q ?? input).trim();
    if (!query || isAsking) return;
    onAsk(query, includeShot);
    if (!q) setInput('');
  };

  return (
    <aside className="right-drawer">
      <div
        style={{
          padding: '10px 12px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div className="tab-pills" style={{ width: '100%' }}>
          <button
            className={`tab-pill ${tab === 'copilot' ? 'active' : ''}`}
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => setTab('copilot')}
          >
            <Bot size={13} /> Copilot
          </button>
          <button
            className={`tab-pill ${tab === 'efficiency' ? 'active' : ''}`}
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => setTab('efficiency')}
          >
            <Zap size={13} /> Tokens
          </button>
        </div>
      </div>

      {tab === 'copilot' ? (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          {/* 1-Click Live Meeting Helpers */}
          <div
            style={{
              padding: '9px 12px 0',
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 6,
            }}
          >
            <button
              className="glass-btn sm"
              onClick={onCatchUp}
              disabled={isCatchingUp}
              title="3-bullet recap of what you just missed (Ctrl+Shift+C)"
            >
              {isCatchingUp ? <Loader2 size={12} className="spin" /> : <History size={12} />}
              Catch Me Up
            </button>
            <button
              className="glass-btn sm"
              onClick={onSuggestReplies}
              disabled={isSuggestingReply}
              title="Suggest smart things you can say or ask right now"
            >
              {isSuggestingReply ? (
                <Loader2 size={12} className="spin" />
              ) : (
                <MessageSquareQuote size={12} />
              )}
              What to Say
            </button>
          </div>

          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              userSelect: 'text',
            }}
          >
            {messages.length === 0 ? (
              <div className="col" style={{ gap: 10 }}>
                <div className="glass-card" style={{ padding: 12 }}>
                  <div className="row" style={{ marginBottom: 6 }}>
                    <Sparkles size={14} color="#ffffff" />
                    <strong style={{ fontSize: 12.5 }}>Stealth Meeting Copilot</strong>
                  </div>
                  <p className="muted" style={{ fontSize: 11.5, lineHeight: 1.5 }}>
                    Ask anything about the live meeting or latest screenshot. Uses your compact
                    rolling digest so every query stays fast and feather-light on tokens.
                  </p>
                </div>

                <div className="col" style={{ gap: 6 }}>
                  <span
                    className="muted"
                    style={{
                      fontSize: 10.5,
                      textTransform: 'uppercase',
                      letterSpacing: '0.07em',
                      fontWeight: 600,
                    }}
                  >
                    Quick Prompts
                  </span>
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      className="glass-btn sm"
                      style={{
                        justifyContent: 'flex-start',
                        textAlign: 'left',
                        whiteSpace: 'normal',
                        padding: '7px 10px',
                      }}
                      onClick={() => submit(q)}
                      disabled={isAsking}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  style={{
                    alignSelf: m.role === 'user' ? 'flex-end' : 'stretch',
                    maxWidth: m.role === 'user' ? '88%' : '100%',
                    padding: '9px 11px',
                    borderRadius: 12,
                    fontSize: 12,
                    lineHeight: 1.5,
                    background:
                      m.role === 'user'
                        ? 'rgba(255, 255, 255, 0.92)'
                        : 'rgba(255, 255, 255, 0.06)',
                    color: m.role === 'user' ? '#09090b' : '#f4f4f5',
                    border:
                      m.role === 'user'
                        ? '1px solid rgba(255, 255, 255, 0.95)'
                        : '1px solid rgba(255, 255, 255, 0.1)',
                  }}
                >
                  {m.role === 'assistant' ? (
                    <div className="copilot-md">
                      <MarkdownViewer markdown={m.text} />
                    </div>
                  ) : (
                    <div>{m.text}</div>
                  )}
                  <div
                    className="row mono"
                    style={{
                      justifyContent: 'space-between',
                      fontSize: 10,
                      marginTop: 5,
                      opacity: 0.65,
                    }}
                  >
                    <span>
                      {new Date(m.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {m.tokensUsed ? <span>{m.tokensUsed} tok</span> : null}
                  </div>
                </div>
              ))
            )}
            {isAsking && (
              <div className="row muted" style={{ fontSize: 12, padding: 6 }}>
                <Loader2 size={14} className="spin" /> Thinking with compact context...
              </div>
            )}
          </div>

          <div
            style={{
              padding: 10,
              borderTop: '1px solid rgba(255,255,255,0.08)',
              display: 'flex',
              flexDirection: 'column',
              gap: 7,
            }}
          >
            {hasScreenshots && (
              <label
                className="row"
                style={{ fontSize: 11.5, color: '#d4d4d8', cursor: 'pointer' }}
              >
                <input
                  type="checkbox"
                  checked={includeShot}
                  onChange={(e) => setIncludeShot(e.target.checked)}
                  style={{ accentColor: '#ffffff' }}
                />
                <Camera size={12} color="#f4f4f5" />
                <span>Attach latest screenshot to question</span>
              </label>
            )}
            <div className="row" style={{ gap: 6 }}>
              <input
                className="glass-input"
                style={{ flex: 1 }}
                placeholder="Ask AI about this meeting..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submit();
                  }
                }}
              />
              <button
                className="glass-btn primary sm"
                style={{ height: 32, padding: '0 10px' }}
                onClick={() => submit()}
                disabled={!input.trim() || isAsking}
              >
                <Send size={13} />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {/* Monochrome White-Glass Efficiency Card */}
          <div className="glass-card">
            <div className="glass-card-title">
              <span>Token Efficiency</span>
              <TrendingDown size={13} color="#059669" />
            </div>
            <div
              className="row"
              style={{ alignItems: 'baseline', justifyContent: 'space-between' }}
            >
              <div style={{ fontSize: 24, fontWeight: 800, color: '#ffffff' }}>
                {savedPct}%{' '}
                <span style={{ fontSize: 12, fontWeight: 500, color: '#a1a1aa' }}>saved</span>
              </div>
              <div className="mono" style={{ fontSize: 12, color: '#6ee7b7', fontWeight: 700 }}>
                ~${tokenStats.estimatedCostUsd.toFixed(4)}
              </div>
            </div>
            <div
              style={{
                height: 6,
                borderRadius: 999,
                background: 'rgba(255,255,255,0.12)',
                marginTop: 8,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${savedPct}%`,
                  height: '100%',
                  background: '#ffffff',
                  borderRadius: 999,
                }}
              />
            </div>
            <div
              className="row muted mono"
              style={{ justifyContent: 'space-between', fontSize: 10.5, marginTop: 7 }}
            >
              <span>Used: {totalUsed.toLocaleString()}</span>
              <span>Saved: ~{tokenStats.savedTokensEstimate.toLocaleString()}</span>
            </div>
          </div>

          {/* Breakdown */}
          <div className="glass-card">
            <div className="glass-card-title">
              <span>Breakdown</span>
              <span className="mono">{tokenStats.apiCalls} calls</span>
            </div>
            <div className="col" style={{ gap: 6, fontSize: 11.5 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="muted">Input / Output</span>
                <span className="mono">
                  {tokenStats.inputTokens.toLocaleString()} /{' '}
                  {tokenStats.outputTokens.toLocaleString()}
                </span>
              </div>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="muted">Silence dropped (0 tok)</span>
                <span className="mono" style={{ color: '#6ee7b7', fontWeight: 600 }}>
                  {tokenStats.skippedSilentChunks} ({tokenStats.audioSecondsSkippedSilence}s)
                </span>
              </div>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="muted">Low-info turns skipped</span>
                <span className="mono">{tokenStats.skippedLowInfoChunks}</span>
              </div>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="muted">Duplicate slides skipped</span>
                <span className="mono">{tokenStats.skippedDuplicateScreenshots}</span>
              </div>
              <div className="row" style={{ justifyContent: 'space-between', paddingTop: 2 }}>
                <span className="muted">Session Checkpoint</span>
                <span className="mono" style={{ fontWeight: 600 }}>
                  {tokenBudgetCap > 0
                    ? `${budgetPct}% of ${(tokenBudgetCap / 1000).toFixed(0)}k (soft)`
                    : 'Unlimited (Manual Stop)'}
                </span>
              </div>
              {tokenBudgetCap > 0 && (
                <div
                  style={{
                    height: 5,
                    borderRadius: 999,
                    background: 'rgba(255,255,255,0.12)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${budgetPct}%`,
                      height: '100%',
                      background: budgetPct >= 95 ? '#fbbf24' : '#ffffff',
                    }}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Activity Feed */}
          <div className="glass-card" style={{ flex: 1 }}>
            <div className="glass-card-title">
              <span>Live Engine Log</span>
              <Activity size={12} />
            </div>
            {activityLog.length === 0 ? (
              <p className="muted" style={{ fontSize: 11.5 }}>
                Start listening or run the Demo Meeting to see real-time VAD & token savings events.
              </p>
            ) : (
              <div className="col" style={{ gap: 6 }}>
                {activityLog.slice(0, 24).map((ev) => (
                  <div
                    key={ev.id}
                    style={{
                      fontSize: 11,
                      padding: '6px 8px',
                      borderRadius: 8,
                      background: 'rgba(255,255,255,0.04)',
                      border: '1px solid rgba(255,255,255,0.08)',
                      borderLeft: `2.5px solid ${
                        ev.type === 'error'
                          ? '#fb7185'
                          : ev.type.startsWith('skip')
                            ? '#34d399'
                            : ev.type === 'bookmark'
                              ? '#fbbf24'
                              : '#ffffff'
                      }`,
                    }}
                  >
                    <div style={{ color: '#f4f4f5' }}>{ev.message}</div>
                    <div
                      className="row muted mono"
                      style={{ justifyContent: 'space-between', fontSize: 9.5, marginTop: 3 }}
                    >
                      <span>
                        {new Date(ev.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                      <span>
                        {ev.tokensUsed ? `${ev.tokensUsed} tok` : ''}
                        {ev.tokensSaved ? ` · -${ev.tokensSaved} saved` : ''}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
