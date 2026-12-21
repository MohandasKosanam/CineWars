import React, { useEffect, useRef, useState } from 'react';
import { Plus, Sparkles, Trash2, X } from 'lucide-react';
import { motion } from 'framer-motion';
import type {
  CustomXClassPrompt,
  XClassChallengeKindSetting,
  XClassChallengeMode,
  XClassChallengeSource,
  XClassHintType,
  XClassIntensity,
  XClassMaxRestores,
  XClassSettings,
  XClassTone,
} from '../types';

interface XClassSettingsModalProps {
  settings: XClassSettings;
  revision: number;
  inMatch: boolean;
  isHost: boolean;
  selfId?: string;
  customPrompts?: CustomXClassPrompt[];
  onSave: (patch: Partial<XClassSettings>) => void;
  onAddCustomPrompt?: (payload: { kind: 'truth' | 'dare'; category: string; tone: XClassTone; prompt: string }) => void;
  onRemoveCustomPrompt?: (promptId: string) => void;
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
  selfId,
  customPrompts = [],
  onSave,
  onAddCustomPrompt,
  onRemoveCustomPrompt,
  onClose,
}) => {
  const [draft, setDraft] = useState<XClassSettings>(settings);
  const [newPromptText, setNewPromptText] = useState('');
  const [newPromptKind, setNewPromptKind] = useState<'truth' | 'dare'>('truth');
  const [newPromptTone, setNewPromptTone] = useState<XClassTone>('cinema');
  const closeRef = useRef<HTMLButtonElement>(null);
  const canAddCustom = Boolean(onAddCustomPrompt && (isHost || settings.allowPlayerCustomPrompts));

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
              <label htmlFor="xc-mode">Challenge Mode</label>
              <select
                id="xc-mode"
                className="select"
                disabled={!isHost}
                value={draft.challengeMode ?? 'mixed'}
                onChange={(e) =>
                  setDraft({ ...draft, challengeMode: e.target.value as XClassChallengeMode })
                }
              >
                <option value="mixed">Mixed (catalog + custom)</option>
                <option value="random">Random (950 catalog)</option>
                <option value="host_selected">Host selected</option>
                <option value="player_selected">Player selected</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="xc-intensity">Intensity Filter</label>
              <select
                id="xc-intensity"
                className="select"
                disabled={!isHost}
                value={draft.intensityFilter ?? 'all'}
                onChange={(e) =>
                  setDraft({ ...draft, intensityFilter: e.target.value as XClassIntensity })
                }
              >
                <option value="all">All tones</option>
                <option value="light">Light (cinema &amp; funny)</option>
                <option value="spicy">Spicy (raw &amp; deep)</option>
              </select>
            </div>

            <div className="field">
              <label>Truth or Dare Timer</label>
              <div className="notice" style={{ padding: '9px 10px', fontSize: 11.5 }}>
                Removed (no countdown timer). Normal turn timers are unaffected.
              </div>
            </div>

            <div className="field">
              <label>Key Restoration Vote</label>
              <div className="notice" style={{ padding: '9px 10px', fontSize: 11.5 }}>
                Unanimous explicit approval required. Any single reject denies restoration and queues a new prompt next turn.
              </div>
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
              <div style={{ fontSize: 13, fontWeight: 500 }}>Allow Player Custom Prompts</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Let non-host players add safe custom Truth or Dare cards to this room
              </div>
            </div>
            <button
              type="button"
              disabled={!isHost}
              className={`btn btn-sm ${draft.allowPlayerCustomPrompts ? 'btn-primary' : 'btn-secondary'}`}
              aria-pressed={draft.allowPlayerCustomPrompts}
              onClick={() => setDraft({ ...draft, allowPlayerCustomPrompts: !draft.allowPlayerCustomPrompts })}
            >
              {draft.allowPlayerCustomPrompts ? 'On' : 'Off'}
            </button>
          </div>

          {/* Custom Truth or Dare Deck */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
              Custom Truth or Dare ({customPrompts.length})
            </div>
            {canAddCustom && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  <select className="select" value={newPromptKind} onChange={(e) => setNewPromptKind(e.target.value as 'truth' | 'dare')} aria-label="Custom prompt kind">
                    <option value="truth">Truth</option>
                    <option value="dare">Dare</option>
                  </select>
                  <select className="select" value={newPromptTone} onChange={(e) => setNewPromptTone(e.target.value as XClassTone)} aria-label="Custom prompt tone">
                    <option value="cinema">Cinema</option>
                    <option value="funny">Funny</option>
                    <option value="raw">Raw</option>
                    <option value="deep">Deep</option>
                  </select>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    maxLength={180}
                    placeholder="Add a safe Telugu/Tamil cinema truth or dare…"
                    value={newPromptText}
                    onChange={(e) => setNewPromptText(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={newPromptText.trim().length < 6}
                    onClick={() => {
                      onAddCustomPrompt?.({
                        kind: newPromptKind,
                        category: newPromptKind === 'truth' ? 'personal_truth' : 'telugu_dare',
                        tone: newPromptTone,
                        prompt: newPromptText.trim(),
                      });
                      setNewPromptText('');
                    }}
                  >
                    <Plus size={14} />
                    Add
                  </button>
                </div>
              </div>
            )}
            {customPrompts.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 130, overflowY: 'auto' }}>
                {customPrompts.map((cp) => (
                  <div key={cp.id} className="xc-history-row" style={{ gap: 8 }}>
                    <div style={{ minWidth: 0, fontSize: 12 }}>
                      <span className="xc-badge" style={{ marginRight: 6 }}>{cp.kind}</span>
                      <span>{cp.prompt}</span>
                    </div>
                    {(isHost || cp.createdById === selfId) && onRemoveCustomPrompt && (
                      <button
                        type="button"
                        className="btn-icon"
                        aria-label="Remove custom prompt"
                        onClick={() => onRemoveCustomPrompt(cp.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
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
