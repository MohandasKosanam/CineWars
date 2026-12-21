import React, { useEffect, useState } from 'react';
import { BookmarkPlus, Layers, RotateCcw, Trash2, X } from 'lucide-react';
import { motion } from 'framer-motion';
import type {
  CardCategory,
  DeckPreview,
  DifficultyPreset,
  IndustryMode,
  RoomPresetRecord,
  RoomSettings,
  SpecialFrequency,
  SpecialPower,
} from '../types';
import { deleteRoomPreset, fetchDeckPreview, fetchRoomPresets, saveRoomPreset } from '../lib/cw009Api';

interface DeckConfigModalProps {
  settings: RoomSettings;
  playerCount: number;
  isHost: boolean;
  locked: boolean;
  onApply: (patch: Partial<RoomSettings>) => void;
  onResetDefaults: () => void;
  onClose: () => void;
}

const DIFFICULTIES: Array<{ id: DifficultyPreset; label: string; count: string; desc: string }> = [
  { id: 'easy', label: 'Easy', count: '75', desc: 'Top iconic stars · fast matches' },
  { id: 'moderate', label: 'Moderate', count: '130', desc: 'Popular mix + deeper picks' },
  { id: 'normal', label: 'Normal', count: '175', desc: 'Balanced default deck' },
  { id: 'difficult', label: 'Difficult', count: '200', desc: 'Complete Master Deck V2' },
  { id: 'custom', label: 'Custom', count: 'Flex', desc: 'Choose categories & powers' },
];

const CELEBRITY_CATS: Array<{ id: CardCategory; label: string }> = [
  { id: 'actor', label: 'Actors' },
  { id: 'heroine', label: 'Actresses' },
  { id: 'director', label: 'Directors' },
  { id: 'music', label: 'Music' },
  { id: 'comedian', label: 'Comedians' },
  { id: 'support', label: 'Support' },
];

const SPECIAL_POWERS: Array<{ id: SpecialPower; label: string }> = [
  { id: 'cut', label: "Director's Cut" },
  { id: 'interval', label: 'Interval' },
  { id: 'flashback', label: 'Flashback' },
  { id: 'crossover', label: 'Crossover' },
  { id: 'reboot', label: 'Reboot' },
  { id: 'double', label: 'Double Take' },
  { id: 'climax', label: 'Climax' },
  { id: 'twist', label: 'Plot Twist' },
];

export const DeckConfigModal: React.FC<DeckConfigModalProps> = ({
  settings,
  playerCount,
  isHost,
  locked,
  onApply,
  onResetDefaults,
  onClose,
}) => {
  const [draft, setDraft] = useState<RoomSettings>(settings);
  const [preview, setPreview] = useState<DeckPreview | null>(null);
  const [presets, setPresets] = useState<RoomPresetRecord[]>([]);
  const [presetName, setPresetName] = useState('');
  const [presetMsg, setPresetMsg] = useState<string | null>(null);

  const editable = isHost && !locked;

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    let active = true;
    void fetchDeckPreview(draft, playerCount).then((p) => {
      if (active) setPreview(p);
    });
    return () => {
      active = false;
    };
  }, [
    draft.difficulty,
    draft.industryMode,
    draft.specialFrequency,
    draft.customDeck,
    draft.startingHandSize,
    draft.maxPlayers,
    draft.gameMode,
    playerCount,
  ]);

  useEffect(() => {
    let active = true;
    void fetchRoomPresets().then((list) => {
      if (active) setPresets(list);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const toggleCategory = (cat: CardCategory) => {
    const cur = draft.customDeck?.categories ?? CELEBRITY_CATS.map((c) => c.id);
    const next = cur.includes(cat) ? cur.filter((c) => c !== cat) : [...cur, cat];
    if (next.length === 0) return;
    setDraft({
      ...draft,
      difficulty: 'custom',
      customDeck: { ...(draft.customDeck ?? {}), categories: next },
    });
  };

  const togglePower = (pwr: SpecialPower) => {
    const cur = draft.customDeck?.specialPowers ?? SPECIAL_POWERS.map((p) => p.id);
    const next = cur.includes(pwr) ? cur.filter((p) => p !== pwr) : [...cur, pwr];
    setDraft({
      ...draft,
      customDeck: { ...(draft.customDeck ?? {}), specialPowers: next },
    });
  };

  const handleSavePreset = async () => {
    const clean = presetName.trim();
    if (!clean) return;
    const saved = await saveRoomPreset({
      name: clean,
      description: `${draft.difficulty} · ${draft.industryMode === 'telugu_only' ? 'Telugu' : 'Te+Ta'} · ${draft.turnTimerSeconds}s`,
      settings: {
        difficulty: draft.difficulty,
        industryMode: draft.industryMode,
        specialFrequency: draft.specialFrequency,
        customDeck: draft.customDeck,
        startingHandSize: draft.startingHandSize,
        turnTimerSeconds: draft.turnTimerSeconds,
        challengeWindowSeconds: draft.challengeWindowSeconds,
        shuffleCooldownSeconds: draft.shuffleCooldownSeconds,
        gameMode: draft.gameMode,
      },
    });
    if (saved) {
      setPresets((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
      setPresetName('');
      setPresetMsg(`Saved "${saved.name}".`);
      setTimeout(() => setPresetMsg(null), 2200);
    } else {
      setPresetMsg('Could not save preset right now.');
    }
  };

  const handleDeletePreset = async (id: string) => {
    if (await deleteRoomPreset(id)) {
      setPresets((prev) => prev.filter((p) => p.id !== id));
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="deck-cfg-title" onClick={onClose}>
      <motion.div
        className="modal-panel"
        style={{ width: 'min(95vw, 620px)' }}
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 10 }}
        transition={{ duration: 0.2 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Layers size={18} color="#E7C77D" />
            <div>
              <h2 id="deck-cfg-title" style={{ margin: 0 }}>Deck & Room Setup</h2>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                {locked ? 'Locked during active match' : editable ? 'Host configurable · CW-009 adaptive tiers' : 'Read-only preview'}
              </div>
            </div>
          </div>
          <button className="btn-icon" onClick={onClose} aria-label="Close deck configuration">
            <X size={16} />
          </button>
        </div>

        <div className="xc-sheet-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Difficulty Tiers */}
          <div className="field">
            <label>Deck Difficulty</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 8 }}>
              {DIFFICULTIES.map((d) => {
                const active = draft.difficulty === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    disabled={!editable}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        difficulty: d.id,
                        ...(d.id !== 'custom' ? { customDeck: undefined } : {}),
                      })
                    }
                    style={{
                      padding: '10px 8px',
                      borderRadius: 10,
                      border: `1px solid ${active ? '#E7C77D' : 'var(--border-subtle)'}`,
                      background: active ? 'rgba(231,199,125,0.1)' : 'var(--bg-secondary)',
                      color: '#F8F7F4',
                      textAlign: 'left',
                      cursor: editable ? 'pointer' : 'default',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 600, fontSize: 12.5 }}>
                      <span>{d.label}</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: active ? '#E7C77D' : 'var(--text-tertiary)' }}>
                        {d.count}
                      </span>
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', marginTop: 3 }}>{d.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Core Options Grid */}
          <div className="xc-grid-2">
            <div className="field">
              <label htmlFor="cfg-industry">Industry Pool</label>
              <select
                id="cfg-industry"
                className="select"
                disabled={!editable}
                value={draft.industryMode}
                onChange={(e) => setDraft({ ...draft, industryMode: e.target.value as IndustryMode })}
              >
                <option value="telugu_tamil">Telugu + Tamil (default)</option>
                <option value="telugu_only">Telugu Only</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="cfg-special-freq">Special Card Frequency</label>
              <select
                id="cfg-special-freq"
                className="select"
                disabled={!editable}
                value={draft.specialFrequency}
                onChange={(e) => setDraft({ ...draft, specialFrequency: e.target.value as SpecialFrequency })}
              >
                <option value="off">Off (0 specials)</option>
                <option value="low">Low</option>
                <option value="standard">Standard (tier default)</option>
                <option value="high">High (all eligible)</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="cfg-turn-timer">Turn Timer (independent)</label>
              <select
                id="cfg-turn-timer"
                className="select"
                disabled={!editable}
                value={draft.turnTimerSeconds}
                onChange={(e) => setDraft({ ...draft, turnTimerSeconds: Number(e.target.value) })}
              >
                {[30, 45, 60, 90].map((s) => (
                  <option key={s} value={s}>{s} seconds</option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="cfg-shuffle-cd">Shuffle Cooldown</label>
              <select
                id="cfg-shuffle-cd"
                className="select"
                disabled={!editable}
                value={draft.shuffleCooldownSeconds ?? 30}
                onChange={(e) => setDraft({ ...draft, shuffleCooldownSeconds: Number(e.target.value) })}
              >
                <option value={15}>15 seconds</option>
                <option value={30}>30 seconds (default)</option>
                <option value={60}>60 seconds</option>
              </select>
            </div>
          </div>

          {/* Custom Deck Toggles */}
          {draft.difficulty === 'custom' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12, borderRadius: 10, border: '1px solid var(--border-subtle)', background: 'var(--bg-secondary)' }}>
              <div className="field">
                <label>Celebrity Categories</label>
                <div className="xc-chip-row">
                  {CELEBRITY_CATS.map((c) => {
                    const active = !draft.customDeck?.categories || draft.customDeck.categories.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        disabled={!editable}
                        className={`xc-chip ${active ? 'is-active' : ''}`}
                        onClick={() => toggleCategory(c.id)}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="field">
                <label>Special Powers</label>
                <div className="xc-chip-row">
                  {SPECIAL_POWERS.map((p) => {
                    const active = !draft.customDeck?.specialPowers || draft.customDeck.specialPowers.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={!editable}
                        className={`xc-chip ${active ? 'is-active' : ''}`}
                        onClick={() => togglePower(p.id)}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Live Deck Composition Preview */}
          {preview && (
            <div style={{ padding: 12, borderRadius: 10, border: `1px solid ${preview.valid ? 'var(--border-subtle)' : 'rgba(246,162,169,0.6)'}`, background: 'rgba(24,25,30,0.72)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <strong style={{ fontSize: 13 }}>Deck Preview · {preview.totalCards} cards</strong>
                <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: preview.valid ? '#8CE0B0' : '#F6A2A9' }}>
                  {preview.valid ? `${preview.verifiedPairs} verified pairs · ${preview.densityPercent}% density` : 'INVALID DECK'}
                </span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                <span>Actors {preview.byCategory.actor}</span>
                <span>Actresses {preview.byCategory.heroine}</span>
                <span>Directors {preview.byCategory.director}</span>
                <span>Music {preview.byCategory.music}</span>
                <span>Comedians {preview.byCategory.comedian}</span>
                <span>Support {preview.byCategory.support}</span>
                <span>Specials {preview.specialCount}</span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 6 }}>
                Telugu: {preview.byRoster.Telugu} · Tamil: {preview.byRoster.Tamil} · Min required: {preview.minRequiredCards}
              </div>
              {preview.errors.map((err, i) => (
                <div key={i} className="notice error" style={{ marginTop: 8 }}>{err}</div>
              ))}
              {preview.warnings.map((w, i) => (
                <div key={i} className="notice" style={{ marginTop: 6, fontSize: 11.5 }}>{w}</div>
              ))}
            </div>
          )}

          {/* Saved Reusable Presets */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
              Saved Room Presets
            </div>
            {editable && (
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input"
                  maxLength={60}
                  placeholder="Preset name (e.g. Friday Telugu Fast)"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!presetName.trim()}
                  onClick={() => void handleSavePreset()}
                >
                  <BookmarkPlus size={14} />
                  Save
                </button>
              </div>
            )}
            {presetMsg && <div style={{ fontSize: 11.5, color: '#E7C77D' }}>{presetMsg}</div>}
            {presets.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>No saved presets yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {presets.map((pr) => (
                  <div
                    key={pr.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-secondary)',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>{pr.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{pr.description}</div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {editable && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setDraft((prev) => ({ ...prev, ...pr.settings }))}
                        >
                          Load
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-icon"
                        aria-label={`Delete preset ${pr.name}`}
                        onClick={() => void handleDeletePreset(pr.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
          {editable ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                onResetDefaults();
                onClose();
              }}
            >
              <RotateCcw size={13} />
              Reset Defaults
            </button>
          ) : (
            <span />
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
              {editable ? 'Cancel' : 'Close'}
            </button>
            {editable && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={Boolean(preview && !preview.valid)}
                onClick={() => {
                  onApply({
                    difficulty: draft.difficulty,
                    industryMode: draft.industryMode,
                    specialFrequency: draft.specialFrequency,
                    customDeck: draft.customDeck,
                    turnTimerSeconds: draft.turnTimerSeconds,
                    shuffleCooldownSeconds: draft.shuffleCooldownSeconds,
                  });
                  onClose();
                }}
              >
                Apply Deck
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
};
