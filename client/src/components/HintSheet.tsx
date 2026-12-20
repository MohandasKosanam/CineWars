import React, { useEffect, useRef, useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import { motion } from 'framer-motion';
import type { PrivateHintResult, PublicGameSnapshot, XClassHintType } from '../types';

interface HintSheetProps {
  snapshot: PublicGameSnapshot;
  onRequestHint: (payload: {
    requestId: string;
    hintType: XClassHintType;
    cardId?: string;
    centerCardId?: string;
  }) => Promise<{ ok: boolean; hint?: PrivateHintResult; charged?: boolean; error?: string }>;
  onClose: () => void;
}

const HINT_META: Record<XClassHintType, { label: string; desc: string; needsCard: boolean }> = {
  year: { label: 'Year', desc: 'Verified release year', needsCard: true },
  genre: { label: 'Genre', desc: 'No verified genre (free)', needsCard: true },
  masked_title: { label: 'Masked Title', desc: 'First letters & blanks', needsCard: true },
  connection: { label: 'Connection', desc: 'Highlight 1 owned card', needsCard: false },
};

export const HintSheet: React.FC<HintSheetProps> = ({ snapshot, onRequestHint, onClose }) => {
  const xc = snapshot.xclass;
  const celebCards = snapshot.selfHand.filter((c) => c.type === 'celebrity');
  const pendingCardId =
    snapshot.phase === 'awaiting_movie' ? snapshot.pendingSubmission?.playedCard.id : undefined;

  const [selectedCardId, setSelectedCardId] = useState<string>(
    pendingCardId ?? celebCards[0]?.id ?? ''
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [freeNote, setFreeNote] = useState<PrivateHintResult | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      prev?.focus?.();
    };
  }, [onClose]);

  if (!xc) return null;
  const isMyTurn =
    snapshot.activePlayerId === snapshot.selfId &&
    (snapshot.phase === 'awaiting_move' || snapshot.phase === 'awaiting_movie');

  const request = async (hintType: XClassHintType) => {
    setError(null);
    setFreeNote(null);
    setBusy(true);
    const reqId = `hr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const res = await onRequestHint({
      requestId: reqId,
      hintType,
      cardId: HINT_META[hintType].needsCard ? selectedCardId : undefined,
      centerCardId: snapshot.centerCard?.id,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? 'Could not retrieve hint.');
      return;
    }
    if (res.hint && !res.charged) {
      setFreeNote(res.hint);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="xc-hint-title"
      onClick={onClose}
    >
      <motion.div
        className="modal-panel"
        style={{ width: 'min(94vw, 560px)' }}
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 12 }}
        transition={{ duration: 0.2 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <KeyRound size={18} color="#E7C77D" />
            <div>
              <h2 id="xc-hint-title" style={{ margin: 0 }}>Private Smart Hints</h2>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                {xc.self.keysRemaining} key{xc.self.keysRemaining === 1 ? '' : 's'} left · Only visible to you
                {xc.self.cooldownTurnsLeft > 0 ? ` · Cooldown: ${xc.self.cooldownTurnsLeft} turn` : ''}
              </div>
            </div>
          </div>
          <button ref={closeRef} className="btn-icon" onClick={onClose} aria-label="Close hints">
            <X size={16} />
          </button>
        </div>

        <div className="xc-sheet-scroll">
          {xc.self.partyChallengeQueued && (
            <div className="notice">
              Last key used — a Cinema Party challenge will start after your turn finishes.
            </div>
          )}

          {!isMyTurn && (
            <div className="notice">Hints can only be spent during your active turn.</div>
          )}

          {celebCards.length > 0 && !pendingCardId && (
            <div className="field">
              <label>1. Choose your celebrity card (for Year / Masked Title)</label>
              <div className="xc-card-picker">
                {celebCards.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`xc-card-pick-btn ${selectedCardId === c.id ? 'is-active' : ''}`}
                    aria-pressed={selectedCardId === c.id}
                    onClick={() => setSelectedCardId(c.id)}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {c.name}
                    </span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-tertiary)' }}>
                      {c.id}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="field">
            <label>2. Request a verified clue (1 key if new data is found)</label>
            <div className="xc-hint-grid">
              {snapshot.settings.xclass.allowedHintTypes.map((ht) => {
                const meta = HINT_META[ht];
                const disabled =
                  busy ||
                  !isMyTurn ||
                  xc.self.keysRemaining <= 0 ||
                  (meta.needsCard && !selectedCardId);
                return (
                  <button
                    key={ht}
                    type="button"
                    className="btn btn-secondary"
                    style={{
                      flexDirection: 'column',
                      alignItems: 'flex-start',
                      gap: 2,
                      padding: '10px 12px',
                      height: 'auto',
                    }}
                    disabled={disabled}
                    onClick={() => request(ht)}
                  >
                    <strong style={{ fontSize: 13 }}>{meta.label}</strong>
                    <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 400 }}>
                      {meta.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {error && <div className="notice error">{error}</div>}
          {freeNote && (
            <div className="xc-clue-card is-free" role="status">
              <div className="xc-clue-type">
                {freeNote.hintType.replace('_', ' ')} · {freeNote.targetCardName} · free
              </div>
              <div style={{ fontSize: 13, color: '#F8F7F4' }}>{freeNote.message}</div>
              {freeNote.maskedTitle && <div className="xc-masked-title">{freeNote.maskedTitle}</div>}
            </div>
          )}

          <div className="xc-privacy-note">
            No full movie titles or opponent cards are ever revealed. Turn timer keeps running. Unverified dubs and missing genre fields never charge a key.
          </div>

          {xc.privateHints.length > 0 && (
            <div className="field">
              <label>Your Private Clues</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {xc.privateHints.map((h) => (
                  <div key={h.id} className={`xc-clue-card ${h.charged ? '' : 'is-free'}`}>
                    <div className="xc-clue-type">
                      {h.hintType.replace('_', ' ')} · {h.targetCardName}
                      {h.charged ? ' · 1 key' : ' · free'}
                    </div>
                    <div style={{ fontSize: 13, color: '#F8F7F4' }}>{h.message}</div>
                    {h.maskedTitle && <div className="xc-masked-title">{h.maskedTitle}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
};
