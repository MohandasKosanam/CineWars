import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { motion } from 'framer-motion';
import type {
  XClassChallengeKindSetting,
  XClassChallengeSource,
  XClassConfirmationPolicy,
  XClassHintType,
  XClassMaxRestores,
  XClassSettings,
  XClassTone,
} from '../types';

interface XClassSettingsModalProps {
  settings: XClassSettings;
  revision: number;
  inMatch: boolean;
  isHost: boolean;
  onSave: (patch: Partial<XClassSettings>) => void;
  onClose: () => void;
}

const ALL_HINT_TYPES: Array<{ id: XClassHintType; label: string }> = [
  { id: 'year', label: 'Year' },
  { id: 'genre', label: 'Genre (N/A free)' },
  { id: 'masked_title', label: 'Masked Title' },
  { id: 'connection', label: 'Valid Connection' },
];

const ALL_TONES: Array<{ id: XClassTone; label: string }> = [
  { id: 'cinema', label: 'Cinema' },
  { id: 'funny', label: 'Funny' },
  { id: 'raw', label: 'Raw / Savage' },
  { id: 'deep', label: 'Deep' },
];

const ALL_CATEGORIES = [
  { id: 'cinema', label: 'Cinema' },
  { id: 'game', label: 'Game' },
  { id: 'friendship', label: 'Friendship' },
  { id: 'relationships', label: 'Relationships' },
  { id: 'confession', label: 'Confessions' },
  { id: 'real_life', label: 'Real life' },
  { id: 'savage', label: 'Savage / Raw' },
  { id: 'hero_acting', label: 'Hero acting' },
  { id: 'comedy_acting', label: 'Comedy acting' },
  { id: 'villain_acting', label: 'Villain acting' },
  { id: 'dialogue_emotion', label: 'Dialogue & emotion' },
  { id: 'dance_recreation', label: 'Dance' },
  { id: 'group_comedy', label: 'Group comedy' },
];

export const XClassSettingsModal: React.FC<XClassSettingsModalProps> = ({
  settings,
  revision,
  inMatch,
  isHost,
  onSave,
  onClose,
}) => {
  const [draft, setDraft] = useState<XClassSettings>(settings);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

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

  const toggleHint = (id: XClassHintType) => {
    setDraft((prev) => {
      const exists = prev.allowedHintTypes.includes(id);
      if (exists && prev.allowedHintTypes.length <= 1) return prev;
      return {
        ...prev,
        allowedHintTypes: exists
          ? prev.allowedHintTypes.filter((t) => t !== id)
          : [...prev.allowedHintTypes, id],
      };
    });
  };

  const toggleTone = (id: XClassTone) => {
    setDraft((prev) => ({
      ...prev,
      tones: prev.tones.includes(id) ? prev.tones.filter((t) => t !== id) : [...prev.tones, id],
    }));
  };

  const toggleCat = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      categories: prev.categories.includes(id)
        ? prev.categories.filter((c) => c !== id)
        : [...prev.categories, id],
    }));
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="xc-settings-title"
      onClick={onClose}
    >
      <motion.div
        className="modal-panel"
        style={{ width: 'min(94vw, 560px)' }}
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 10 }}
        transition={{ duration: 0.2 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Sparkles size={18} color="#E7C77D" />
            <div>
              <h2 id="xc-settings-title" style={{ margin: 0 }}>XClass Controls</h2>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Revision {revision} · Proposed defaults · {isHost ? 'Host editable' : 'Read-only view'}
              </div>
            </div>
          </div>
          <button ref={closeRef} className="btn-icon" onClick={onClose} aria-label="Close XClass settings">
            <X size={16} />
          </button>
        </div>

        <div className="xc-sheet-scroll">
          {inMatch && (
            <div className="notice">
              Changes apply prospectively to future hints and challenges. They never alter active/queued offers, mint keys, or reset restore counts mid-match.
            </div>
          )}

          <div className="xc-grid-2">
            <div className="field">
              <label htmlFor="xc-keys">Hint Keys / Player</label>
              <select
                id="xc-keys"
                className="select"
                disabled={!isHost}
                value={draft.hintKeysPerPlayer}
                onChange={(e) =>
                  setDraft({ ...draft, hintKeysPerPlayer: Number(e.target.value) as 1 | 3 | 5 })
                }
              >
                <option value={1}>1 key</option>
                <option value={3}>3 keys (default)</option>
                <option value={5}>5 keys</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="xc-kind">Challenge Kind</label>
              <select
                id="xc-kind"
                className="select"
                disabled={!isHost}
                value={draft.challengeKind}
                onChange={(e) =>
                  setDraft({ ...draft, challengeKind: e.target.value as XClassChallengeKindSetting })
                }
              >
                <option value="both">Both Truth & Dare</option>
                <option value="truth">Truth only</option>
                <option value="dare">Dare only</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="xc-source">Challenge Source</label>
              <select
                id="xc-source"
                className="select"
                disabled={!isHost}
                value={draft.challengeSource}
                onChange={(e) =>
                  setDraft({ ...draft, challengeSource: e.target.value as XClassChallengeSource })
                }
              >
                <option value="mixed">Mixed (default)</option>
                <option value="generated">Game generated (950)</option>
                <option value="manual">Friends choose</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="xc-timer">Dare Countdown</label>
              <select
                id="xc-timer"
                className="select"
                disabled={!isHost}
                value={draft.dareCountdownSeconds}
                onChange={(e) =>
                  setDraft({ ...draft, dareCountdownSeconds: Number(e.target.value) as 0 | 15 | 30 | 60 })
                }
              >
                <option value={15}>15 seconds</option>
                <option value={30}>30 seconds (default)</option>
                <option value={60}>60 seconds</option>
                <option value={0}>Off</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="xc-policy">Completion Confirmation</label>
              <select
                id="xc-policy"
                className="select"
                disabled={!isHost}
                value={draft.confirmationPolicy}
                onChange={(e) =>
                  setDraft({ ...draft, confirmationPolicy: e.target.value as XClassConfirmationPolicy })
                }
              >
                <option value="majority">Majority of others (default)</option>
                <option value="host">Host confirms</option>
                <option value="self">Self-confirm</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="xc-regen">Regenerate Limit</label>
              <select
                id="xc-regen"
                className="select"
                disabled={!isHost}
                value={draft.regenerateLimit}
                onChange={(e) => setDraft({ ...draft, regenerateLimit: Number(e.target.value) })}
              >
                <option value={0}>0 (none)</option>
                <option value={1}>1 (default)</option>
                <option value={2}>2</option>
                <option value={3}>3</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="xc-restores">Max Key Restorations</label>
              <select
                id="xc-restores"
                className="select"
                disabled={!isHost || !draft.keyRestorationEnabled}
                value={String(draft.maxRestores)}
                onChange={(e) => {
                  const v = e.target.value === 'unlimited' ? 'unlimited' : Number(e.target.value);
                  setDraft({ ...draft, maxRestores: v as XClassMaxRestores });
                }}
              >
                <option value="0">0 (no restores)</option>
                <option value="1">1 restore (default)</option>
                <option value="2">2 restores</option>
                <option value="3">3 restores</option>
                <option value="unlimited">Unlimited</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="xc-cooldown">Restore Cooldown</label>
              <select
                id="xc-cooldown"
                className="select"
                disabled={!isHost || !draft.keyRestorationEnabled}
                value={draft.restoreCooldownTurns}
                onChange={(e) =>
                  setDraft({ ...draft, restoreCooldownTurns: Number(e.target.value) as 0 | 1 | 2 })
                }
              >
                <option value={0}>0 own turns</option>
                <option value={1}>1 own turn (default)</option>
                <option value={2}>2 own turns</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 500 }}>Key Restoration</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Restore full key capacity once a party challenge is confirmed
              </div>
            </div>
            <button
              type="button"
              disabled={!isHost}
              className={`btn btn-sm ${draft.keyRestorationEnabled ? 'btn-primary' : 'btn-secondary'}`}
              aria-pressed={draft.keyRestorationEnabled}
              onClick={() => setDraft({ ...draft, keyRestorationEnabled: !draft.keyRestorationEnabled })}
            >
              {draft.keyRestorationEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 500 }}>Restore on Skip</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Comfort option (Off by default). Always allows skipping without explanation.
              </div>
            </div>
            <button
              type="button"
              disabled={!isHost}
              className={`btn btn-sm ${draft.restoreOnSkip ? 'btn-primary' : 'btn-secondary'}`}
              aria-pressed={draft.restoreOnSkip}
              onClick={() => setDraft({ ...draft, restoreOnSkip: !draft.restoreOnSkip })}
            >
              {draft.restoreOnSkip ? 'On' : 'Off'}
            </button>
          </div>

          <div className="field">
            <label>Allowed Hint Types</label>
            <div className="xc-chip-row">
              {ALL_HINT_TYPES.map((ht) => (
                <button
                  key={ht.id}
                  type="button"
                  disabled={!isHost}
                  className={`xc-chip ${draft.allowedHintTypes.includes(ht.id) ? 'is-active' : ''}`}
                  aria-pressed={draft.allowedHintTypes.includes(ht.id)}
                  onClick={() => toggleHint(ht.id)}
                >
                  {ht.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>Tone Filter (empty = mixed)</label>
            <div className="xc-chip-row">
              {ALL_TONES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  disabled={!isHost}
                  className={`xc-chip ${draft.tones.includes(t.id) ? 'is-active' : ''}`}
                  aria-pressed={draft.tones.includes(t.id)}
                  onClick={() => toggleTone(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>Category Filter (empty = all 13)</label>
            <div className="xc-chip-row">
              {ALL_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={!isHost}
                  className={`xc-chip ${draft.categories.includes(c.id) ? 'is-active' : ''}`}
                  aria-pressed={draft.categories.includes(c.id)}
                  onClick={() => toggleCat(c.id)}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 14 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            {isHost ? 'Cancel' : 'Close'}
          </button>
          {isHost && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                onSave(draft);
                onClose();
              }}
            >
              Save Settings
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
};
