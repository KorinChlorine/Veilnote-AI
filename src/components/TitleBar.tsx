import React from 'react';
import {
  EyeOff,
  Ghost,
  HelpCircle,
  Maximize2,
  Minimize2,
  Minus,
  Pin,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { FrostStyle, StealthSettings, StealthStatus } from '../../shared/types';
import { formatDuration } from '../../shared/tokenOptimizer';

interface TitleBarProps {
  stealth: StealthStatus;
  isRecording: boolean;
  isPaused: boolean;
  isSpeaking: boolean;
  elapsedSec: number;
  bufferedSpeechSec: number;
  onUpdateStealth: (patch: Partial<StealthSettings>) => void;
  onVerifyStealth: () => void;
  onOpenShortcuts: () => void;
}

const FROST_CYCLE: FrostStyle[] = ['crystal', 'alabaster', 'pearl'];
const FROST_LABEL: Record<FrostStyle, string> = {
  crystal: 'Smoke',
  alabaster: 'Obsidian',
  pearl: 'Matte',
};

export const TitleBar: React.FC<TitleBarProps> = ({
  stealth,
  isRecording,
  isPaused,
  isSpeaking,
  elapsedSec,
  bufferedSpeechSec,
  onUpdateStealth,
  onVerifyStealth,
  onOpenShortcuts,
}) => {
  const currentFrost: FrostStyle = stealth.frostStyle || 'alabaster';

  const cycleFrost = () => {
    const idx = FROST_CYCLE.indexOf(currentFrost);
    const next = FROST_CYCLE[(idx + 1) % FROST_CYCLE.length];
    onUpdateStealth({ frostStyle: next });
  };

  return (
    <header className="titlebar">
      <div className="titlebar-left no-drag">
        <div className="brand-chip">
          <div className="brand-orb">
            <Sparkles size={13} />
          </div>
          <span>VeilNote</span>
        </div>

        <button
          className={`glass-pill clickable ${
            stealth.contentProtection ? 'stealth-on' : 'stealth-off'
          }`}
          onClick={onVerifyStealth}
          title={
            stealth.contentProtection
              ? 'Invisible to screen sharing (WDA_EXCLUDEFROMCAPTURE). Click to verify.'
              : 'WARNING: Window is currently visible in screen shares.'
          }
        >
          {stealth.contentProtection ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
          <span>{stealth.contentProtection ? 'Hidden from Share' : 'Visible!'}</span>
        </button>

        {stealth.clickThrough && (
          <span
            className="glass-pill stealth-on"
            title="Press Ctrl+Shift+G to exit Ghost Click-Through mode"
          >
            <Ghost size={12} /> Ghost (Ctrl+Shift+G)
          </span>
        )}
      </div>

      <div className="titlebar-center">
        {isRecording && (
          <div className="glass-pill no-drag" style={{ borderColor: 'rgba(255,255,255,0.2)' }}>
            {!isPaused && <span className="rec-dot" />}
            <span className="mono" style={{ fontSize: 12 }}>
              {formatDuration(elapsedSec)}
            </span>
            <span
              style={{
                width: 1,
                height: 11,
                background: 'rgba(255,255,255,0.2)',
                margin: '0 2px',
              }}
            />
            <span
              style={{
                fontSize: 11,
                color: isPaused ? '#fcd34d' : isSpeaking ? '#ffffff' : '#6ee7b7',
              }}
            >
              {isPaused
                ? 'Paused'
                : isSpeaking
                  ? `Speech (${bufferedSpeechSec.toFixed(0)}s)`
                  : 'Silence · 0 tok'}
            </span>
          </div>
        )}
      </div>

      <div className="titlebar-right no-drag">
        <button
          className="glass-pill clickable"
          style={{ padding: '3px 8px', fontSize: 10.5 }}
          onClick={cycleFrost}
          title="Switch White Glass Transparency Style (Crystal / Frosted / Pearl)"
        >
          {FROST_LABEL[currentFrost]}
        </button>

        <div
          className="row"
          title={`Window Opacity: ${Math.round(stealth.opacity * 100)}%`}
          style={{ gap: 5, marginRight: 2 }}
        >
          <input
            type="range"
            min={35}
            max={100}
            value={Math.round(stealth.opacity * 100)}
            onChange={(e) => onUpdateStealth({ opacity: Number(e.target.value) / 100 })}
            className="glass-range"
            style={{ width: 56 }}
          />
        </div>

        <button
          className={`icon-btn ${stealth.contentProtection ? 'active' : ''}`}
          title="Toggle Screen-Share Invisibility (WDA_EXCLUDEFROMCAPTURE)"
          onClick={() => onUpdateStealth({ contentProtection: !stealth.contentProtection })}
        >
          {stealth.contentProtection ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
        </button>

        <button
          className={`icon-btn ${stealth.skipTaskbar ? 'active' : ''}`}
          title="Hide from Windows Taskbar & Alt+Tab"
          onClick={() => onUpdateStealth({ skipTaskbar: !stealth.skipTaskbar })}
        >
          <EyeOff size={14} />
        </button>

        <button
          className={`icon-btn ${stealth.alwaysOnTop ? 'active' : ''}`}
          title="Keep Floating Always on Top"
          onClick={() => onUpdateStealth({ alwaysOnTop: !stealth.alwaysOnTop })}
        >
          <Pin size={14} />
        </button>

        <button
          className="icon-btn"
          title="Keyboard Shortcuts & System Readiness Check (Ctrl+/)"
          onClick={onOpenShortcuts}
        >
          <HelpCircle size={14} />
        </button>

        <button
          className="icon-btn"
          title="Switch to Compact Floating Meeting HUD"
          onClick={() => onUpdateStealth({ compactHud: true })}
        >
          <Minimize2 size={14} />
        </button>

        <span
          style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.14)', margin: '0 2px' }}
        />

        <button className="icon-btn" title="Minimize" onClick={() => window.veilnote.windowMinimize()}>
          <Minus size={14} />
        </button>
        <button
          className="icon-btn"
          title="Maximize / Restore"
          onClick={() => window.veilnote.windowMaximizeToggle()}
        >
          <Maximize2 size={13} />
        </button>
        <button
          className="icon-btn close"
          title="Close VeilNote"
          onClick={() => window.veilnote.windowClose()}
        >
          <X size={15} />
        </button>
      </div>
    </header>
  );
};
