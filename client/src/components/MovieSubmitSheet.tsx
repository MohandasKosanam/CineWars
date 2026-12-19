import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { motion } from 'framer-motion';
import type { PublicGameSnapshot } from '../types';
import { TimerRing } from './TimerRing';

interface MovieSubmitSheetProps {
  snapshot: PublicGameSnapshot;
  serverTimeOffset: number;
  submitting: boolean;
  error: string | null;
  onSubmit: (title: string, year?: number | null) => void;
  onProceedUnconfirmed: () => void;
  onCancel: () => void;
}

/**
 * Compact, mobile-keyboard-friendly movie submission sheet.
 * Deliberately does NOT expose autocomplete suggestions during competitive play.
 */
export const MovieSubmitSheet: React.FC<MovieSubmitSheetProps> = ({
  snapshot,
  serverTimeOffset,
  submitting,
  error,
  onSubmit,
  onProceedUnconfirmed,
  onCancel,
}) => {
  const sub = snapshot.pendingSubmission;
  const [title, setTitle] = useState(sub?.submittedTitle ?? '');
  const [editing, setEditing] = useState(false);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTitle(sub?.submittedTitle ?? '');
    setEditing(false);
  }, [sub?.id, snapshot.phase]);

  // Keep bottom sheet cleanly above mobile virtual keyboard via visualViewport API
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const updateOffset = () => {
      const gap = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setKeyboardOffset(gap > 60 ? Math.round(gap) : 0);
    };
    updateOffset();
    vv.addEventListener('resize', updateOffset);
    vv.addEventListener('scroll', updateOffset);
    return () => {
      vv.removeEventListener('resize', updateOffset);
      vv.removeEventListener('scroll', updateOffset);
    };
  }, []);

  useEffect(() => {
    if (snapshot.phase === 'awaiting_movie' || editing) {
      inputRef.current?.focus();
    }
  }, [snapshot.phase, editing]);

  if (!sub) return null;
  const isConfirming = snapshot.phase === 'awaiting_title_confirm' && !editing;
  const suggestions = sub.validation.suggestions ?? [];
  const yearOptions = sub.validation.movies ?? [];

  const handleForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || submitting) return;
    onSubmit(title.trim());
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="movie-submit-title"
      style={keyboardOffset > 0 ? { paddingBottom: `${keyboardOffset}px` } : undefined}
    >
      <motion.div
        className="modal-panel"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 12 }}
        transition={{ duration: 0.2 }}
      >
        <div className="modal-head" style={{ marginBottom: 14 }}>
          <div>
            <h2 id="movie-submit-title" style={{ fontSize: 19 }}>
              {isConfirming ? 'Confirm Title' : 'Name the Movie'}
            </h2>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
              <strong style={{ color: 'var(--text-primary)' }}>{sub.centerCard.name}</strong>
              {' + '}
              <strong style={{ color: 'var(--text-primary)' }}>{sub.playedCard.name}</strong>
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <TimerRing
              deadlineAt={snapshot.deadlineAt}
              totalMs={snapshot.turnDurationMs}
              serverTimeOffset={serverTimeOffset}
              size={38}
            />
            <button className="btn-icon" onClick={onCancel} aria-label="Cancel card selection">
              <X size={16} />
            </button>
          </div>
        </div>

        {!isConfirming ? (
          <form onSubmit={handleForm} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="field">
              <label htmlFor="movie-title-input">Telugu / Approved Dubbed Movie (1997–2026)</label>
              <input
                ref={inputRef}
                id="movie-title-input"
                className="input"
                type="text"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Type the movie title..."
              />
            </div>

            {error && <div className="notice error">{error}</div>}

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginTop: 4 }}>
              <button type="button" className="btn btn-secondary" onClick={onCancel}>
                Change Card
              </button>
              <button type="submit" className="btn btn-primary" disabled={!title.trim() || submitting}>
                {submitting ? 'Checking...' : 'Submit'}
                <ArrowRight size={15} />
              </button>
            </div>
          </form>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="notice warn">{sub.validation.reason}</div>

            {suggestions.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {suggestions.map((s) => (
                  <button
                    key={`${s.movie_id}-${s.release_year}`}
                    className="btn btn-secondary"
                    style={{ justifyContent: 'space-between', width: '100%' }}
                    onClick={() => onSubmit(s.title, s.release_year)}
                  >
                    <span>{s.title}</span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-secondary)' }}>
                      {s.release_year}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {yearOptions.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {yearOptions.map((m) => (
                  <button
                    key={m.movie_id}
                    className="btn btn-secondary"
                    style={{ justifyContent: 'space-between', width: '100%' }}
                    onClick={() => onSubmit(m.display_title, m.release_year)}
                  >
                    <span>{m.display_title}</span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-secondary)' }}>
                      {m.release_year}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 6 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
                Edit Title
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={onProceedUnconfirmed}>
                Send for Manual Review
              </button>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
};
