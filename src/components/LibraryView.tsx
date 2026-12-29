import React, { useMemo, useState } from 'react';
import {
  Camera,
  Clock,
  FileText,
  FolderOpen,
  Mic,
  Plus,
  Search,
  Trash2,
  Zap,
} from 'lucide-react';
import type { MeetingSummaryCard } from '../../shared/types';
import { formatDuration, MEETING_MODE_META } from '../../shared/tokenOptimizer';

interface LibraryViewProps {
  meetings: MeetingSummaryCard[];
  activeMeetingId: string;
  onSelectMeeting: (id: string) => void;
  onDeleteMeeting: (id: string) => void;
  onNewMeeting: () => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  meetings,
  activeMeetingId,
  onSelectMeeting,
  onDeleteMeeting,
  onNewMeeting,
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return meetings;
    return meetings.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        (MEETING_MODE_META[m.mode]?.label || '').toLowerCase().includes(q)
    );
  }, [meetings, query]);

  return (
    <div className="notes-canvas">
      <div style={{ maxWidth: 880, margin: '0 auto' }} className="col">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
          <div>
            <h2 style={{ fontSize: 18, fontWeight: 700, color: '#ffffff' }}>Meeting Library</h2>
            <p className="muted" style={{ fontSize: 12.5 }}>
              All live summaries, recordings, and visual context snapshots saved locally on your PC.
            </p>
          </div>
          <button className="glass-btn primary" onClick={onNewMeeting}>
            <Plus size={14} /> New Meeting
          </button>
        </div>

        <div className="row" style={{ position: 'relative', marginBottom: 8 }}>
          <Search
            size={14}
            style={{ position: 'absolute', left: 11, color: '#71717a', pointerEvents: 'none' }}
          />
          <input
            className="glass-input"
            style={{ width: '100%', paddingLeft: 34, paddingTop: 9, paddingBottom: 9 }}
            placeholder="Search saved meetings by title or mode..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {filtered.length === 0 ? (
          <div className="glass-card" style={{ textAlign: 'center', padding: 36 }}>
            <FileText size={28} color="#71717a" style={{ marginBottom: 10 }} />
            <div style={{ fontWeight: 600, marginBottom: 4 }}>No saved meetings yet</div>
            <p className="muted" style={{ fontSize: 12.5 }}>
              Start a live meeting, run the Demo Meeting, or import an audio recording to see it here.
            </p>
          </div>
        ) : (
          <div className="col" style={{ gap: 10 }}>
            {filtered.map((m) => (
              <div
                key={m.id}
                className="glass-card"
                style={{
                  borderColor:
                    m.id === activeMeetingId
                      ? 'rgba(255,255,255,0.45)'
                      : undefined,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ gap: 8, marginBottom: 4 }}>
                    <strong
                      style={{
                        fontSize: 14,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        color: '#ffffff',
                      }}
                    >
                      {m.title}
                    </strong>
                    <span className="glass-pill" style={{ fontSize: 10.5, padding: '2px 8px' }}>
                      {MEETING_MODE_META[m.mode]?.short ?? m.mode}
                    </span>
                    {m.id === activeMeetingId && (
                      <span
                        className="glass-pill stealth-on"
                        style={{ fontSize: 10, padding: '2px 7px' }}
                      >
                        Open
                      </span>
                    )}
                  </div>
                  <div className="row muted" style={{ fontSize: 11.5, gap: 12, flexWrap: 'wrap' }}>
                    <span>{new Date(m.updatedAt).toLocaleString()}</span>
                    <span className="row" style={{ gap: 4 }}>
                      <Clock size={12} /> {formatDuration(m.durationSec)}
                    </span>
                    <span className="row" style={{ gap: 4 }}>
                      <Camera size={12} /> {m.screenshotCount} snaps
                    </span>
                    {m.hasAudio && (
                      <span className="row" style={{ gap: 4, color: '#f4f4f5', fontWeight: 600 }}>
                        <Mic size={12} /> Audio saved
                      </span>
                    )}
                    <span className="row mono" style={{ gap: 4, color: '#6ee7b7', fontWeight: 600 }}>
                      <Zap size={12} /> {m.totalTokens.toLocaleString()} tok (~$
                      {m.estimatedCostUsd.toFixed(4)})
                    </span>
                  </div>
                </div>

                <div className="row">
                  <button className="glass-btn sm" onClick={() => onSelectMeeting(m.id)}>
                    <FolderOpen size={13} /> Open
                  </button>
                  <button
                    className="icon-btn close"
                    title="Delete Meeting"
                    onClick={() => onDeleteMeeting(m.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
