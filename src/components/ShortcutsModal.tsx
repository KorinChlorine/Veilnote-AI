import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FolderOpen,
  Keyboard,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type { SystemDiagnostics } from '../../shared/types';

interface ShortcutsModalProps {
  onClose: () => void;
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ onClose }) => {
  const [diag, setDiag] = useState<SystemDiagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [togglingStartup, setTogglingStartup] = useState(false);

  const runCheck = async () => {
    setLoading(true);
    try {
      const res = await window.veilnote.getSystemDiagnostics();
      setDiag(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runCheck();
  }, []);

  const handleToggleLogin = async () => {
    if (!diag) return;
    setTogglingStartup(true);
    try {
      const next = await window.veilnote.setLaunchAtLogin(!diag.launchAtLogin);
      setDiag((prev) => (prev ? { ...prev, launchAtLogin: next } : prev));
    } finally {
      setTogglingStartup(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-glass" style={{ maxWidth: 660 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="row" style={{ gap: 9 }}>
            <Sparkles size={16} color="#ffffff" />
            <div>
              <strong style={{ fontSize: 15 }}>
                VeilNote {diag ? `v${diag.appVersion}` : 'v1.0.0'} · Shortcuts &amp; System Readiness
              </strong>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body col" style={{ gap: 14 }}>
          {/* System Health Check Card */}
          <div className="glass-card col" style={{ gap: 10 }}>
            <div className="glass-card-title" style={{ marginBottom: 0 }}>
              <span className="row" style={{ gap: 6 }}>
                <ShieldCheck size={13} color="#6ee7b7" /> Meeting-Ready System Check
              </span>
              <button className="glass-btn sm" onClick={() => void runCheck()} disabled={loading}>
                {loading ? <Loader2 size={11} className="spin" /> : <RefreshCw size={11} />}
                Re-check
              </button>
            </div>

            {loading || !diag ? (
              <div className="row muted" style={{ fontSize: 12, padding: 8 }}>
                <Loader2 size={14} className="spin" /> Running Windows stealth &amp; capture checks...
              </div>
            ) : (
              <div className="col" style={{ gap: 7, fontSize: 12 }}>
                {[
                  {
                    ok: diag.wdaProtected,
                    label: 'Screen-Share Invisibility (WDA_EXCLUDEFROMCAPTURE)',
                    detail: `Affinity 0x${diag.wdaAffinity.toString(16)} · Windows Build ${diag.osBuild}`,
                  },
                  {
                    ok: diag.vaultEncrypted,
                    label: 'Encrypted API Key Vault (Windows DPAPI)',
                    detail: diag.vaultEncrypted ? 'Hardware/OS protected' : 'Fallback encoding',
                  },
                  {
                    ok: diag.displayCount > 0,
                    label: 'Stealth Screen Capture Access',
                    detail: `${diag.displayCount} display${diag.displayCount === 1 ? '' : 's'} ready`,
                  },
                ].map((row) => (
                  <div
                    key={row.label}
                    className="row"
                    style={{
                      justifyContent: 'space-between',
                      padding: '7px 10px',
                      borderRadius: 9,
                      background: 'rgba(255,255,255,0.04)',
                    }}
                  >
                    <div className="row" style={{ gap: 8 }}>
                      {row.ok ? (
                        <CheckCircle2 size={14} color="#6ee7b7" />
                      ) : (
                        <XCircle size={14} color="#fb7185" />
                      )}
                      <span>{row.label}</span>
                    </div>
                    <span className="mono muted" style={{ fontSize: 11 }}>
                      {row.detail}
                    </span>
                  </div>
                ))}

                <div
                  className="row"
                  style={{
                    justifyContent: 'space-between',
                    paddingTop: 6,
                    borderTop: '1px solid rgba(255,255,255,0.08)',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>Launch VeilNote at Windows Startup</div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      Ready in your system tray before every meeting
                    </div>
                  </div>
                  <div
                    className={`toggle-switch ${diag.launchAtLogin ? 'on' : ''}`}
                    style={{ opacity: togglingStartup ? 0.5 : 1 }}
                    onClick={() => void handleToggleLogin()}
                  />
                </div>

                <div className="row" style={{ justifyContent: 'space-between', paddingTop: 4 }}>
                  <span className="muted mono" style={{ fontSize: 10.5, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    Data: {diag.dataDir}
                  </span>
                  <button
                    className="glass-btn sm"
                    onClick={() => void window.veilnote.openDataFolder()}
                  >
                    <FolderOpen size={12} /> Open Data Folder
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Complete Global & App Hotkeys */}
          <div className="glass-card col" style={{ gap: 9 }}>
            <div className="glass-card-title" style={{ marginBottom: 0 }}>
              <span className="row" style={{ gap: 6 }}>
                <Keyboard size={13} /> Keyboard Shortcuts
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7, fontSize: 12 }}>
              {[
                ['Ctrl + Shift + H', 'Panic Hide / Show Window'],
                ['Ctrl + Shift + A', 'Instant Answer (Screen + Voice)'],
                ['Ctrl + Shift + S', 'Stealth Screenshot Context'],
                ['Ctrl + Shift + C', 'Catch Me Up (Last 2 Mins)'],
                ['Ctrl + Shift + P', 'Pause / Resume Listening'],
                ['Ctrl + Shift + G', 'Ghost Click-Through Mode'],
                ['Ctrl + Shift + M', 'Bookmark Moment'],
                ['Ctrl + F', 'Search Notes & Transcript'],
                ['Ctrl + /', 'Open Shortcuts & System Check'],
              ].map(([keys, desc]) => (
                <div
                  key={keys}
                  className="row"
                  style={{
                    justifyContent: 'space-between',
                    padding: '6px 9px',
                    borderRadius: 8,
                    background: 'rgba(255,255,255,0.05)',
                  }}
                >
                  <span className="muted" style={{ fontSize: 11.5 }}>{desc}</span>
                  <code className="mono" style={{ fontSize: 10.5, color: '#ffffff', fontWeight: 600 }}>
                    {keys}
                  </code>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
