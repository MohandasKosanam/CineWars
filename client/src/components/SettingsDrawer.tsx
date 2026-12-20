import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, Smartphone, Volume2, VolumeX, X } from 'lucide-react';
import { motion } from 'framer-motion';
import { cineAudio } from '../lib/audio';
import { cineHaptics } from '../lib/haptics';
import { AVATAR_LIST, type HandSizePreset, type PlayerPreferences } from '../types';
import { HAND_PRESET_LABELS, HAND_PRESET_ORDER } from '../lib/handSize';
import { AvatarBadge } from './AvatarBadge';

interface SettingsDrawerProps {
  prefs: PlayerPreferences;
  onChange: (next: PlayerPreferences) => void;
  onUpdateProfile?: (name: string, avatar: string) => void;
  onClose: () => void;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  prefs,
  onChange,
  onUpdateProfile,
  onClose,
}) => {
  const [isFs, setIsFs] = useState(Boolean(document.fullscreenElement));
  const [draftName, setDraftName] = useState(prefs.name);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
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
      prevFocus?.focus?.();
    };
  }, [onClose]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFs(true);
      } else {
        await document.exitFullscreen();
        setIsFs(false);
      }
    } catch {
      // Ignore unsupported environments
    }
  };

  const applyProfile = () => {
    const clean = draftName.trim().slice(0, 20);
    if (clean.length < 2) return;
    const next = { ...prefs, name: clean };
    onChange(next);
    onUpdateProfile?.(clean, next.avatar);
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="settings-title" onClick={onClose}>
      <motion.div
        className="modal-panel"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 10 }}
        transition={{ duration: 0.2 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="settings-title">Settings</h2>
          <button ref={closeBtnRef} className="btn-icon" onClick={onClose} aria-label="Close settings">
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="field">
            <label htmlFor="settings-name">Display Name</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                id="settings-name"
                className="input"
                value={draftName}
                maxLength={20}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="Your name"
              />
              <button className="btn btn-secondary btn-sm" onClick={applyProfile}>
                Save
              </button>
            </div>
          </div>

          <div className="field">
            <label>Avatar</label>
            <div className="avatar-grid">
              {AVATAR_LIST.map((av) => (
                <button
                  key={av}
                  type="button"
                  onClick={() => {
                    const next = { ...prefs, avatar: av };
                    onChange(next);
                    if (next.name.length >= 2) onUpdateProfile?.(next.name, av);
                  }}
                  aria-label={`Select ${av} avatar`}
                  aria-pressed={prefs.avatar === av}
                  style={{ borderRadius: '50%', padding: 2 }}
                >
                  <AvatarBadge avatar={av} size={34} active={prefs.avatar === av} />
                </button>
              ))}
            </div>
          </div>

          <div style={{ height: 1, background: 'var(--border-subtle)' }} />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {prefs.soundEnabled ? <Volume2 size={18} /> : <VolumeX size={18} color="#9B9CA5" />}
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 500 }}>Sound Effects</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Original synthesized audio</div>
              </div>
            </div>
            <button
              className={`btn btn-sm ${prefs.soundEnabled ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => onChange({ ...prefs, soundEnabled: !prefs.soundEnabled })}
              aria-pressed={prefs.soundEnabled}
            >
              {prefs.soundEnabled ? 'On' : 'Muted'}
            </button>
          </div>

          <div className="field">
            <label htmlFor="settings-volume">Volume — {Math.round(prefs.volume * 100)}%</label>
            <input
              id="settings-volume"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={prefs.volume}
              disabled={!prefs.soundEnabled}
              onChange={(e) => onChange({ ...prefs, volume: Number(e.target.value) })}
              style={{ accentColor: '#F8F7F4' }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Smartphone size={18} color={prefs.hapticsEnabled && cineHaptics.isSupported() ? '#F8F7F4' : '#9B9CA5'} />
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 500 }}>Haptic Feedback</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {cineHaptics.isSupported()
                    ? 'Subtle vibration cues on card & power actions'
                    : 'Not supported on this browser or device'}
                </div>
              </div>
            </div>
            <button
              className={`btn btn-sm ${prefs.hapticsEnabled && cineHaptics.isSupported() ? 'btn-primary' : 'btn-secondary'}`}
              disabled={!cineHaptics.isSupported()}
              onClick={() => {
                const nextEnabled = !prefs.hapticsEnabled;
                onChange({ ...prefs, hapticsEnabled: nextEnabled });
                cineHaptics.configure(nextEnabled);
                if (nextEnabled) cineHaptics.cardSelect();
              }}
              aria-pressed={prefs.hapticsEnabled}
            >
              {!cineHaptics.isSupported() ? 'N/A' : prefs.hapticsEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 500 }}>Reduced Motion</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Minimize card and star animations</div>
            </div>
            <button
              className={`btn btn-sm ${prefs.reducedMotion ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => onChange({ ...prefs, reducedMotion: !prefs.reducedMotion })}
              aria-pressed={prefs.reducedMotion}
            >
              {prefs.reducedMotion ? 'On' : 'Off'}
            </button>
          </div>

          <div className="field">
            <label id="settings-hand-size-label">Hand Size</label>
            <div className="hand-preset-grid" role="group" aria-labelledby="settings-hand-size-label">
              {HAND_PRESET_ORDER.map((preset) => {
                const active = prefs.handPreset === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    className={`btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}`}
                    aria-pressed={active}
                    onClick={() => {
                      cineHaptics.handSizeTick();
                      cineAudio.handResizeTick();
                      onChange({ ...prefs, handPreset: preset as HandSizePreset, handWidth: null });
                    }}
                  >
                    {HAND_PRESET_LABELS[preset]}
                  </button>
                );
              })}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              {prefs.handPreset === 'custom' ? 'Custom size saved. ' : ''}
              In a match, drag the handle above your hand. Double-tap it to reset.
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 500 }}>Fullscreen</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Distraction-free table view</div>
            </div>
            <button className="btn btn-secondary btn-sm" onClick={toggleFullscreen}>
              {isFs ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              {isFs ? 'Exit' : 'Enter'}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
