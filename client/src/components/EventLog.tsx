import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { motion } from 'framer-motion';
import type { GameEvent } from '../types';

interface EventLogProps {
  events: GameEvent[];
  onClose: () => void;
}

export const EventLog: React.FC<EventLogProps> = ({ events, onClose }) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const reversed = [...events].reverse();
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="log-title" onClick={onClose}>
      <motion.div
        className="modal-panel"
        initial={{ opacity: 0, x: 24 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 24 }}
        transition={{ duration: 0.2 }}
        onClick={(e) => e.stopPropagation()}
        style={{ marginLeft: 'auto', height: '100%', maxHeight: '92dvh', display: 'flex', flexDirection: 'column' }}
      >
        <div className="modal-head">
          <h2 id="log-title">Match History</h2>
          <button className="btn-icon" onClick={onClose} aria-label="Close match history">
            <X size={16} />
          </button>
        </div>

        <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
          {reversed.length === 0 && (
            <p style={{ color: 'var(--text-secondary)', fontSize: 14 }}>No events yet.</p>
          )}
          {reversed.map((ev) => (
            <div
              key={ev.id}
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-primary)',
                fontSize: 13.5,
                lineHeight: 1.5,
                color: ev.power || ev.type === 'challenge_resolved' ? 'var(--text-primary)' : '#D6D7DE',
              }}
            >
              <div>{ev.message}</div>
              <div style={{ fontSize: 11.5, fontFamily: 'var(--font-mono)', color: '#A7A8B3', marginTop: 4 }}>
                #{ev.seq} · {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </div>
            </div>
          ))}
        </div>
      </motion.div>
    </div>
  );
};
