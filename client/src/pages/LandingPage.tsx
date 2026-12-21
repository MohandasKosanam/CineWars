import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Layers, SlidersHorizontal, X } from 'lucide-react';
import { motion } from 'framer-motion';
import {
  AVATAR_LIST,
  DIFFICULTY_LABELS,
  type ActiveSession,
  type CardDefinition,
  type DifficultyPreset,
  type IndustryMode,
  type PlayerPreferences,
  type RoomSettings,
} from '../types';
import { AvatarBadge } from '../components/AvatarBadge';
import { CineCard } from '../components/CineCard';
import { Starfield } from '../components/Starfield';
import { Wordmark } from '../components/Wordmark';

interface LandingPageProps {
  cards: CardDefinition[];
  prefs: PlayerPreferences;
  initialJoinCode?: string | null;
  recoverableSession?: ActiveSession | null;
  onResumeSession?: () => Promise<string | null>;
  onDismissSession?: () => void;
  onSavePrefs: (prefs: PlayerPreferences) => void;
  onCreateRoom: (name: string, avatar: string, settings: Partial<RoomSettings>) => Promise<string | null>;
  onJoinRoom: (
    code: string,
    name: string,
    avatar: string,
    recoveryCode?: string
  ) => Promise<{ error: string | null; code?: string }>;
  onOpenRules: () => void;
  onOpenCatalogue: () => void;
  onOpenStudio: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  cards,
  prefs,
  initialJoinCode,
  recoverableSession,
  onResumeSession,
  onDismissSession,
  onSavePrefs,
  onCreateRoom,
  onJoinRoom,
  onOpenRules,
  onOpenCatalogue,
  onOpenStudio,
}) => {
  const [modal, setModal] = useState<'create' | 'join' | null>(initialJoinCode ? 'join' : null);
  const [name, setName] = useState(prefs.name);
  const [avatar, setAvatar] = useState(prefs.avatar);
  const [maxPlayers, setMaxPlayers] = useState(6);
  const [difficulty, setDifficulty] = useState<DifficultyPreset>('normal');
  const [industryMode, setIndustryMode] = useState<IndustryMode>('telugu_tamil');
  const [turnTimer, setTurnTimer] = useState(45);
  const [handSize, setHandSize] = useState(7);
  const [gameMode, setGameMode] = useState<'classic' | 'quick'>('classic');
  const [gameLevel, setGameLevel] = useState<'classic' | 'xclass'>('classic');
  const [otp, setOtp] = useState<string[]>(() => {
    const clean = (initialJoinCode ?? '').replace(/\D/g, '').slice(0, 6);
    return Array.from({ length: 6 }, (_, i) => clean[i] ?? '');
  });
  const [busy, setBusy] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsRecoveryCode, setNeedsRecoveryCode] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (initialJoinCode) {
      const clean = initialJoinCode.replace(/\D/g, '').slice(0, 6);
      setOtp(Array.from({ length: 6 }, (_, i) => clean[i] ?? ''));
      setModal('join');
    }
  }, [initialJoinCode]);

  const byId = new Map(cards.map((c) => [c.id, c]));
  const showcaseLeft = byId.get('009');   // Allu Arjun
  const showcaseRight = byId.get('078');  // Nayanthara
  const showcaseFarLeft = byId.get('091'); // S.S. Rajamouli
  const showcaseFarRight = byId.get('133'); // A.R. Rahman

  const handleOtpChange = (index: number, raw: string) => {
    const digits = raw.replace(/\D/g, '');
    if (digits.length > 1) {
      // Full-code paste
      const next = Array.from({ length: 6 }, (_, i) => digits[i] ?? '');
      setOtp(next);
      const focusIdx = Math.min(5, digits.length - 1);
      otpRefs.current[focusIdx]?.focus();
      return;
    }
    const next = [...otp];
    next[index] = digits;
    setOtp(next);
    if (digits && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKey = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const clean = name.trim();
    if (clean.length < 2) {
      setError('Enter a name (at least 2 characters).');
      return;
    }
    setBusy(true);
    onSavePrefs({ ...prefs, name: clean, avatar });
    const err = await onCreateRoom(clean, avatar, {
      maxPlayers,
      difficulty,
      turnTimerSeconds: turnTimer,
      startingHandSize: handSize,
      industryMode,
      gameMode,
      gameLevel,
    });
    setBusy(false);
    if (err) setError(err);
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const code = otp.join('');
    const clean = name.trim();
    if (code.length !== 6) {
      setError('Enter all 6 digits of the room code.');
      return;
    }
    if (clean.length < 2) {
      setError('Enter a name (at least 2 characters).');
      return;
    }
    setBusy(true);
    onSavePrefs({ ...prefs, name: clean, avatar });
    const res = await onJoinRoom(code, clean, avatar, recoveryCode.trim() || undefined);
    setBusy(false);
    if (res.error) {
      setError(res.error);
      if (res.code === 'MATCH_STARTED' || res.code === 'UNAUTHORIZED') {
        setNeedsRecoveryCode(true);
      }
    }
  };

  return (
    <div style={{ position: 'relative', minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <Starfield />

      {/* Minimal Top Navigation */}
      <header
        style={{
          position: 'relative',
          zIndex: 5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '22px max(22px, calc((100vw - 1220px) / 2))',
        }}
      >
        <Wordmark size={22} />
        <nav style={{ display: 'flex', alignItems: 'center', gap: 6 }} aria-label="Main navigation">
          <button className="btn btn-ghost btn-sm" onClick={onOpenCatalogue} aria-label="Card collection">
            <Layers size={15} />
            <span className="hide-mobile">Collection</span>
          </button>
          <button className="btn btn-ghost btn-sm" onClick={onOpenRules} aria-label="How to play">
            <BookOpen size={15} />
            <span className="hide-mobile">Rules</span>
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={onOpenStudio}
            title="Developer Portrait Studio"
            aria-label="Developer Portrait Studio"
          >
            <SlidersHorizontal size={15} />
            <span className="hide-mobile">Studio</span>
          </button>
        </nav>
      </header>

      {/* Hero Centerpiece */}
      <main
        style={{
          position: 'relative',
          zIndex: 5,
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '20px 24px 56px',
          textAlign: 'center',
          gap: 36,
        }}
      >
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
          style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}
        >
          <Wordmark size="clamp(48px, 9.5vw, 96px)" />
          <p
            style={{
              color: 'var(--text-secondary)',
              fontSize: 'clamp(14px, 2vw, 16px)',
              maxWidth: 460,
              letterSpacing: '0.01em',
            }}
          >
            Real-time Telugu & Tamil cinema card game. Two hundred cards. Eight powers. One table.
          </p>
        </motion.div>

        {/* Floating Minimalist Card Fan — Real Approved Cards + Universal Back */}
        <motion.div
          className="landing-fan-stage"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
          aria-hidden="true"
        >
          {showcaseFarLeft && (
            <div className="landing-fan-slot landing-fan-far-left">
              <motion.div
                style={{ width: '100%' }}
                animate={{ y: [0, -5, 0] }}
                transition={{ duration: 6.2, repeat: Infinity, ease: 'easeInOut' }}
              >
                <CineCard card={showcaseFarLeft} />
              </motion.div>
            </div>
          )}
          {showcaseLeft && (
            <div className="landing-fan-slot landing-fan-left">
              <motion.div
                style={{ width: '100%' }}
                animate={{ y: [0, -7, 0] }}
                transition={{ duration: 5.4, repeat: Infinity, ease: 'easeInOut', delay: 0.4 }}
              >
                <CineCard card={showcaseLeft} />
              </motion.div>
            </div>
          )}
          {/* Exact Universal Minimalist CineWars Card Back in Center */}
          <div className="landing-fan-center">
            <motion.div
              animate={{ y: [0, -9, 0] }}
              transition={{ duration: 4.8, repeat: Infinity, ease: 'easeInOut', delay: 0.2 }}
              style={{
                width: '100%',
                boxShadow: '0 30px 70px rgba(0,0,0,0.85)',
                borderRadius: '5.5%',
              }}
            >
              <CineCard back />
            </motion.div>
          </div>
          {showcaseRight && (
            <div className="landing-fan-slot landing-fan-right">
              <motion.div
                style={{ width: '100%' }}
                animate={{ y: [0, -6, 0] }}
                transition={{ duration: 5.7, repeat: Infinity, ease: 'easeInOut', delay: 0.7 }}
              >
                <CineCard card={showcaseRight} />
              </motion.div>
            </div>
          )}
          {showcaseFarRight && (
            <div className="landing-fan-slot landing-fan-far-right">
              <motion.div
                style={{ width: '100%' }}
                animate={{ y: [0, -4, 0] }}
                transition={{ duration: 6.5, repeat: Infinity, ease: 'easeInOut', delay: 1.0 }}
              >
                <CineCard card={showcaseFarRight} />
              </motion.div>
            </div>
          )}
        </motion.div>

        {/* Recoverable Active Match Banner */}
        {recoverableSession && onResumeSession && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
              width: 'min(92vw, 480px)',
              padding: '12px 16px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid rgba(231,199,125,0.45)',
              background: 'rgba(24,22,18,0.9)',
              textAlign: 'left',
            }}
          >
            <div>
              <div style={{ fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', color: '#E7C77D' }}>
                Active match found
              </div>
              <div style={{ fontSize: 14, color: '#F8F7F4', fontWeight: 600 }}>
                Room <span style={{ fontFamily: 'var(--font-mono)', letterSpacing: '0.08em' }}>{recoverableSession.roomCode}</span>
                {recoverableSession.playerName ? ` · ${recoverableSession.playerName}` : ''}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={resuming}
                onClick={async () => {
                  setResuming(true);
                  const err = await onResumeSession();
                  setResuming(false);
                  if (err) setError(err);
                }}
              >
                {resuming ? 'Resuming…' : 'Resume Game'}
              </button>
              {onDismissSession && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={onDismissSession}>
                  Dismiss
                </button>
              )}
            </div>
          </motion.div>
        )}

        {/* Primary Actions */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
          style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}
        >
          <button
            className="btn btn-primary btn-lg"
            onClick={() => {
              setError(null);
              setModal('create');
            }}
          >
            Create Room
            <ArrowRight size={16} />
          </button>
          <button
            className="btn btn-secondary btn-lg"
            onClick={() => {
              setError(null);
              setModal('join');
            }}
          >
            Join Room
          </button>
          <button className="btn btn-ghost btn-lg" onClick={onOpenRules}>
            How to Play
          </button>
        </motion.div>
      </main>

      {/* Subtle footer metadata line */}
      <footer
        style={{
          position: 'relative',
          zIndex: 5,
          textAlign: 'center',
          padding: '18px 20px max(18px, env(safe-area-inset-bottom))',
          fontSize: 11.5,
          color: 'var(--text-tertiary)',
          letterSpacing: '0.04em',
        }}
      >
        CineWars · Master Deck V2 · 200 Cards · 1997–2026 Telugu & Tamil Cinema
      </footer>

      {/* Create Room Modal */}
      {modal === 'create' && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-room-title"
          onClick={() => setModal(null)}
        >
          <motion.div
            className="modal-panel"
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.2 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2 id="create-room-title">Create Room</h2>
              <button className="btn-icon" onClick={() => setModal(null)} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="field">
                <label htmlFor="create-name">Player Name</label>
                <input
                  id="create-name"
                  className="input"
                  value={name}
                  maxLength={20}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your name"
                  autoFocus
                />
              </div>

              <div className="field">
                <label>Avatar</label>
                <div className="avatar-grid">
                  {AVATAR_LIST.map((av) => (
                    <button
                      key={av}
                      type="button"
                      onClick={() => setAvatar(av)}
                      aria-label={`Select ${av}`}
                      aria-pressed={avatar === av}
                    >
                      <AvatarBadge avatar={av} size={34} active={avatar === av} />
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="field">
                  <label htmlFor="create-max">Max Players</label>
                  <select
                    id="create-max"
                    className="select"
                    value={maxPlayers}
                    onChange={(e) => setMaxPlayers(Number(e.target.value))}
                  >
                    {[2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        {n} players
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="create-difficulty">Deck Difficulty</label>
                  <select
                    id="create-difficulty"
                    className="select"
                    value={difficulty}
                    onChange={(e) => setDifficulty(e.target.value as DifficultyPreset)}
                  >
                    {(['easy', 'moderate', 'normal', 'difficult', 'custom'] as DifficultyPreset[]).map((d) => (
                      <option key={d} value={d}>
                        {DIFFICULTY_LABELS[d]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="create-industry">Industry Pool</label>
                  <select
                    id="create-industry"
                    className="select"
                    value={industryMode}
                    onChange={(e) => setIndustryMode(e.target.value as IndustryMode)}
                  >
                    <option value="telugu_tamil">Telugu + Tamil</option>
                    <option value="telugu_only">Telugu Only</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="create-timer">Turn Timer</label>
                  <select
                    id="create-timer"
                    className="select"
                    value={turnTimer}
                    onChange={(e) => setTurnTimer(Number(e.target.value))}
                  >
                    {[30, 45, 60, 90].map((s) => (
                      <option key={s} value={s}>
                        {s} seconds
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="create-hand">Starting Hand</label>
                  <select
                    id="create-hand"
                    className="select"
                    value={handSize}
                    onChange={(e) => setHandSize(Number(e.target.value))}
                  >
                    {[5, 7, 10].map((h) => (
                      <option key={h} value={h}>
                        {h} cards
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="create-mode">Mode</label>
                  <select
                    id="create-mode"
                    className="select"
                    value={gameMode}
                    onChange={(e) => setGameMode(e.target.value as 'classic' | 'quick')}
                  >
                    <option value="classic">Classic Pace</option>
                    <option value="quick">Quick (5 cards)</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label htmlFor="create-level">Game Level</label>
                <select
                  id="create-level"
                  className="select"
                  value={gameLevel}
                  onChange={(e) => setGameLevel(e.target.value as 'classic' | 'xclass')}
                >
                  <option value="classic">Classic — Original rules only</option>
                  <option value="xclass">XClass — Smart Hints & Cinema Party Mode</option>
                </select>
              </div>

              {error && <div className="notice error">{error}</div>}

              <button type="submit" className="btn btn-primary btn-lg" disabled={busy} style={{ width: '100%', marginTop: 4 }}>
                {busy ? 'Creating...' : 'Create Room'}
              </button>
            </form>
          </motion.div>
        </div>
      )}

      {/* Join Room Modal */}
      {modal === 'join' && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="join-room-title"
          onClick={() => setModal(null)}
        >
          <motion.div
            className="modal-panel"
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.2 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2 id="join-room-title">Join Room</h2>
              <button className="btn-icon" onClick={() => setModal(null)} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleJoinSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="field">
                <label>Six-Digit Room Code</label>
                <div className="otp-row" role="group" aria-label="Six-digit room code">
                  {otp.map((digit, i) => (
                    <input
                      key={i}
                      ref={(el) => {
                        otpRefs.current[i] = el;
                      }}
                      className="otp-cell"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={6}
                      value={digit}
                      aria-label={`Digit ${i + 1}`}
                      onChange={(e) => handleOtpChange(i, e.target.value)}
                      onKeyDown={(e) => handleOtpKey(i, e)}
                      autoFocus={i === 0 && !initialJoinCode}
                    />
                  ))}
                </div>
              </div>

              <div className="field">
                <label htmlFor="join-name">Player Name</label>
                <input
                  id="join-name"
                  className="input"
                  value={name}
                  maxLength={20}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your name"
                  autoFocus={Boolean(initialJoinCode)}
                />
              </div>

              <div className="field">
                <label>Avatar</label>
                <div className="avatar-grid">
                  {AVATAR_LIST.map((av) => (
                    <button
                      key={av}
                      type="button"
                      onClick={() => setAvatar(av)}
                      aria-label={`Select ${av}`}
                      aria-pressed={avatar === av}
                    >
                      <AvatarBadge avatar={av} size={34} active={avatar === av} />
                    </button>
                  ))}
                </div>
              </div>

              {needsRecoveryCode && (
                <div className="field">
                  <label htmlFor="join-recovery">Rejoin Code (for active matches on another device)</label>
                  <input
                    id="join-recovery"
                    className="input"
                    value={recoveryCode}
                    maxLength={6}
                    onChange={(e) => setRecoveryCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                    placeholder="4-character code"
                    style={{ fontFamily: 'var(--font-mono)', letterSpacing: '0.16em' }}
                  />
                </div>
              )}

              {error && <div className="notice error">{error}</div>}

              <button type="submit" className="btn btn-primary btn-lg" disabled={busy} style={{ width: '100%', marginTop: 4 }}>
                {busy ? 'Joining...' : needsRecoveryCode ? 'Rejoin Match' : 'Join Room'}
              </button>
            </form>
          </motion.div>
        </div>
      )}
    </div>
  );
};
