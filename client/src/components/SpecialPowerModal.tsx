import React, { useState } from 'react';
import { motion } from 'framer-motion';
import type { PublicGameSnapshot } from '../types';
import { CineCard } from './CineCard';
import { TimerRing } from './TimerRing';

interface SpecialPowerModalProps {
  snapshot: PublicGameSnapshot;
  serverTimeOffset: number;
  onChooseDirectorsCut: (cardId: string) => void;
  onCompleteReboot: (cardIds: string[]) => void;
}

export const SpecialPowerModal: React.FC<SpecialPowerModalProps> = ({
  snapshot,
  serverTimeOffset,
  onChooseDirectorsCut,
  onCompleteReboot,
}) => {
  const [selectedReboot, setSelectedReboot] = useState<string[]>([]);
  const isMyTurn = snapshot.activePlayerId === snapshot.selfId;

  if (snapshot.phase === 'awaiting_directors_cut' && isMyTurn) {
    return (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="dc-title">
        <motion.div
          className="modal-panel wide"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <div className="modal-head">
            <div>
              <h2 id="dc-title">Director's Cut</h2>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Choose the new center celebrity
              </p>
            </div>
            <TimerRing
              deadlineAt={snapshot.deadlineAt}
              totalMs={snapshot.turnDurationMs}
              serverTimeOffset={serverTimeOffset}
              size={38}
            />
          </div>
          <div className="directors-cut-grid">
            {snapshot.directorsCutOptions.map((c) => (
              <button
                key={c.id}
                onClick={() => onChooseDirectorsCut(c.id)}
                aria-label={`Set center celebrity to ${c.name}`}
                style={{ padding: 0, borderRadius: 8, textAlign: 'left' }}
              >
                <CineCard card={c} />
              </button>
            ))}
          </div>
        </motion.div>
      </div>
    );
  }

  if (snapshot.phase === 'awaiting_reboot' && isMyTurn) {
    const celebs = snapshot.selfHand.filter((c) => c.type === 'celebrity');
    const toggle = (id: string) => {
      setSelectedReboot((prev) => {
        if (prev.includes(id)) return prev.filter((x) => x !== id);
        if (prev.length >= 3) return prev;
        return [...prev, id];
      });
    };

    return (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="rb-title">
        <motion.div
          className="modal-panel wide"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <div className="modal-head">
            <div>
              <h2 id="rb-title">Reboot</h2>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Select up to 3 celebrity cards to exchange ({selectedReboot.length}/3)
              </p>
            </div>
            <TimerRing
              deadlineAt={snapshot.deadlineAt}
              totalMs={snapshot.turnDurationMs}
              serverTimeOffset={serverTimeOffset}
              size={38}
            />
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))',
              gap: 12,
              marginBottom: 18,
            }}
          >
            {celebs.map((c) => {
              const sel = selectedReboot.includes(c.id);
              return (
                <button
                  key={c.id}
                  onClick={() => toggle(c.id)}
                  aria-label={`${sel ? 'Deselect' : 'Select'} ${c.name} for exchange`}
                  aria-pressed={sel}
                  style={{
                    padding: 0,
                    transform: sel ? 'translateY(-6px)' : 'none',
                    transition: 'transform 160ms',
                  }}
                >
                  <CineCard card={c} selected={sel} />
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button className="btn btn-secondary" onClick={() => onCompleteReboot([])}>
              Skip Exchange
            </button>
            <button
              className="btn btn-primary"
              disabled={selectedReboot.length === 0}
              onClick={() => onCompleteReboot(selectedReboot)}
            >
              Exchange {selectedReboot.length} Card{selectedReboot.length === 1 ? '' : 's'}
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  return null;
};
