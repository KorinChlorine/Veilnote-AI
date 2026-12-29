import React from 'react';
import { AlertTriangle, Copy, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  errorMsg: string;
  stack: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMsg: '', stack: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMsg: error?.message || 'Unexpected rendering error',
      stack: error?.stack || '',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[VeilNote ErrorBoundary]', error, info);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        className="glass-app-shell frost-pearl"
        style={{
          alignItems: 'center',
          justifyContent: 'center',
          padding: 28,
        }}
      >
        <div
          className="glass-card col"
          style={{ maxWidth: 520, width: '100%', padding: 22, gap: 14 }}
        >
          <div className="row" style={{ gap: 10 }}>
            <AlertTriangle size={22} color="#fb7185" />
            <div>
              <strong style={{ fontSize: 16, color: '#ffffff' }}>VeilNote Recovery Mode</strong>
              <div className="muted" style={{ fontSize: 12 }}>
                Your meetings and notes are auto-saved locally. Nothing was lost.
              </div>
            </div>
          </div>

          <pre
            className="mono"
            style={{
              padding: 10,
              borderRadius: 10,
              background: 'rgba(0,0,0,0.55)',
              border: '1px solid rgba(255,255,255,0.1)',
              color: '#fda4af',
              fontSize: 11,
              maxHeight: 140,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
            }}
          >
            {this.state.errorMsg}
          </pre>

          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button
              className="glass-btn sm"
              onClick={() => {
                void navigator.clipboard.writeText(
                  `VeilNote Error:\n${this.state.errorMsg}\n\n${this.state.stack}`
                );
              }}
            >
              <Copy size={13} /> Copy Diagnostics
            </button>
            <button
              className="glass-btn primary sm"
              onClick={() => {
                this.setState({ hasError: false, errorMsg: '', stack: '' });
                window.location.reload();
              }}
            >
              <RotateCcw size={13} /> Reload VeilNote
            </button>
          </div>
        </div>
      </div>
    );
  }
}
