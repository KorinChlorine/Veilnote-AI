import React from 'react';
import {
  Bookmark,
  Camera,
  ChevronDown,
  ChevronUp,
  History,
  Loader2,
  Maximize2,
  Mic,
  Pause,
  Play,
  ShieldAlert,
  ShieldCheck,
  Square,
  Zap,
} from 'lucide-react';
import type { StealthStatus, TokenStats } from '../../shared/types';
import { formatDuration } from '../../shared/tokenOptimizer';

interface CompactHudProps {
  stealth: StealthStatus;
  isRecording: boolean;
  isPaused: boolean;
  isSpeaking: boolean;
  isCapturingScreen: boolean;
  isCatchingUp: boolean;
  isInstantAnswering: boolean;
  liveScreenWatch: boolean;
  elapsedSec: number;
  waveform: number[];
  tokenStats: TokenStats;
  recentBullets: string[];
  latestTranscript?: string;
  onStart: () => void;
  onPauseToggle: () => void;
  onStop: () => void;
  onCaptureScreen: () => void;
  onInstantAnswer: () => void;
  onCatchUp: () => void;
  onBookmark: () => void;
  onTogglePeek: () => void;
  onExpand: () => void;
}

export const CompactHud: React.FC<CompactHudProps> = ({
  stealth,
  isRecording,
  isPaused,
  isSpeaking,
  isCapturingScreen,
  isCatchingUp,
  isInstantAnswering,
  liveScreenWatch,
  elapsedSec,
  waveform,
  tokenStats,
  recentBullets,
  latestTranscript,
  onStart,
  onPauseToggle,
  onStop,
  onCaptureScreen,
  onInstantAnswer,
  onCatchUp,
  onBookmark,
  onTogglePeek,
  onExpand,
}) => {
  const totalTok = tokenStats.inputTokens + tokenStats.outputTokens;

  return (
    <div className="compact-hud-wrap">
      <div className="compact-hud-shell">
        <div className="row" style={{ gap: 8 }}>
          <div
            title={
              stealth.contentProtection
                ? 'Stealth Active: Hidden from Screen Share'
                : 'Stealth OFF'
            }
            style={{
              color: stealth.contentProtection ? '#059669' : '#d97706',
              display: 'flex',
              alignItems: 'center',
            }}
          >
            {stealth.contentProtection ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />}
          </div>

          <div className="row" style={{ gap: 6 }}>
            {isRecording && !isPaused && <span className="rec-dot" />}
            <span className="mono" style={{ fontSize: 12.5, fontWeight: 700, color: '#ffffff' }}>
              {formatDuration(elapsedSec)}
            </span>
          </div>

          {/* Mini live monochrome waveform */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              height: 22,
              width: 52,
            }}
          >
            {waveform.slice(0, 9).map((v, i) => (
              <div
                key={i}
                className={`wave-bar ${!isRecording || !isSpeaking ? 'idle' : ''}`}
                style={{ height: `${Math.max(18, Math.round(v * 100))}%` }}
              />
            ))}
          </div>

          <span
            className="glass-pill mono"
            style={{ fontSize: 10.5, padding: '3px 7px', color: '#e4e4e7' }}
            title={`Tokens used: ${totalTok.toLocaleString()} | Saved: ~${tokenStats.savedTokensEstimate.toLocaleString()}`}
          >
            <Zap size={10} /> {totalTok > 999 ? `${(totalTok / 1000).toFixed(1)}k` : totalTok}
          </span>
        </div>

        <div className="row no-drag" style={{ gap: 5 }}>
          {!isRecording ? (
            <button className="glass-btn primary sm" onClick={onStart} title="Start Live Listening">
              <Mic size={13} /> Listen
            </button>
          ) : (
            <>
              <button
                className="icon-btn"
                onClick={onPauseToggle}
                title={isPaused ? 'Resume (Ctrl+Shift+P)' : 'Pause (Ctrl+Shift+P)'}
              >
                {isPaused ? <Play size={14} /> : <Pause size={14} />}
              </button>
              <button className="icon-btn close" onClick={onStop} title="Stop & Save">
                <Square size={13} />
              </button>
            </>
          )}

          <button
            className="glass-btn primary sm"
            onClick={onInstantAnswer}
            disabled={isInstantAnswering}
            title="Instant Interview Answer from Live Screen + Voice (Ctrl+Shift+A)"
          >
            {isInstantAnswering ? <Loader2 size={13} className="spin" /> : <Zap size={13} />}
            <span>Answer</span>
          </button>

          <button
            className="glass-btn sm"
            onClick={onCaptureScreen}
            disabled={isCapturingScreen}
            title={
              liveScreenWatch
                ? 'Live Screen Watch is ON — click to snap immediately (Ctrl+Shift+S)'
                : 'Capture Screen Context (Ctrl+Shift+S)'
            }
          >
            {isCapturingScreen ? <Loader2 size={13} className="spin" /> : <Camera size={13} />}
            <span>{liveScreenWatch ? 'Live' : 'Snap'}</span>
          </button>

          <button
            className="icon-btn"
            onClick={onCatchUp}
            disabled={isCatchingUp}
            title="Catch Me Up — Summarize last 2 mins (Ctrl+Shift+C)"
          >
            {isCatchingUp ? <Loader2 size={14} className="spin" /> : <History size={14} />}
          </button>

          <button
            className="icon-btn"
            onClick={onBookmark}
            title="Bookmark Important Moment (Ctrl+Shift+M)"
          >
            <Bookmark size={14} />
          </button>

          <button
            className={`icon-btn ${stealth.hudPeekNotes ? 'active' : ''}`}
            onClick={onTogglePeek}
            title={stealth.hudPeekNotes ? 'Hide Mini Notes' : 'Peek Live Notes'}
          >
            {stealth.hudPeekNotes ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          <button
            className="icon-btn active"
            onClick={onExpand}
            title="Expand to Full Glass Workspace"
          >
            <Maximize2 size={14} />
          </button>
        </div>
      </div>

      {stealth.hudPeekNotes && (
        <div className="compact-hud-peek no-drag">
          {latestTranscript && (
            <div
              style={{
                padding: '6px 9px',
                marginBottom: 8,
                borderRadius: 8,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.1)',
                fontSize: 11.5,
                color: '#d4d4d8',
              }}
            >
              <strong style={{ color: '#6ee7b7', marginRight: 6 }}>LIVE:</strong>
              {latestTranscript}
            </div>
          )}
          <div className="glass-card-title" style={{ marginBottom: 6 }}>
            <span>Live Notes Peek</span>
            <span className="mono">{recentBullets.length} latest</span>
          </div>
          {recentBullets.length === 0 ? (
            <p className="muted" style={{ fontSize: 12 }}>
              Waiting for key meeting points... Click Snap or start listening.
            </p>
          ) : (
            <ul style={{ paddingLeft: 16, fontSize: 12, lineHeight: 1.55, color: '#f4f4f5' }}>
              {recentBullets.map((b, i) => (
                <li key={i} style={{ marginBottom: 4 }}>
                  {b}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
