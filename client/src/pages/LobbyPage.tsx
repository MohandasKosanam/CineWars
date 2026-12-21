import React, { useState } from 'react';
import { Check, Copy, Layers, Link2, LogOut, Play, RotateCcw, Settings, Shuffle, Sparkles } from 'lucide-react';
import { motion } from 'framer-motion';
import {
  DIFFICULTY_LABELS,
  type ConnectionState,
  type DifficultyPreset,
  type PublicGameSnapshot,
  type RoomSettings,
} from '../types';
import { AvatarBadge } from '../components/AvatarBadge';
import { ConnectionStatusPill, formatPresenceLabel, presenceColor } from '../components/ConnectionBanner';
import { DeckConfigModal } from '../components/DeckConfigModal';
import { Starfield } from '../components/Starfield';
import { Wordmark } from '../components/Wordmark';

interface LobbyPageProps {
  snapshot: PublicGameSnapshot;
  connected: boolean;
  connState?: ConnectionState;
  latencyMs?: number | null;
  recoveryCode?: string;
  onRetryConnection?: () => void;
  onToggleReady: () => void;
  onStartGame: () => void;
  onUpdateSettings: (settings: Partial<RoomSettings>) => void;
  onResetSettings?: () => void;
  onShuffleDeck?: () => void;
  onShuffleRedeal?: () => void;
  onOpenXClassSettings: () => void;
  onOpenSettings: () => void;
  onLeave: () => void;
  actionError: string | null;
}

export const LobbyPage: React.FC<LobbyPageProps> = ({
  snapshot,
  connected,
  connState,
  latencyMs,
  recoveryCode,
  onRetryConnection,
  onToggleReady,
  onStartGame,
  onUpdateSettings,
  onResetSettings,
  onShuffleDeck,
  onShuffleRedeal,
  onOpenXClassSettings,
  onOpenSettings,
  onLeave,
  actionError,
}) => {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showDeckConfig, setShowDeckConfig] = useState(false);

  const self = snapshot.players.find((p) => p.id === snapshot.selfId);
  const isHost = Boolean(self?.isHost);
  const allReady = snapshot.players.length >= 2 && snapshot.players.every((p) => p.isHost || p.ready);
  const emptySlots = Math.max(0, snapshot.settings.maxPlayers - snapshot.players.length);

  const inviteLink = `${window.location.origin}/?join=${snapshot.roomCode}`;

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(snapshot.roomCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Fallback ignored
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <div style={{ position: 'relative', minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <Starfield subtle />

      <header
        style={{
          position: 'relative',
          zIndex: 5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '20px max(20px, calc((100vw - 920px) / 2))',
          borderBottom: '1px solid rgba(42,43,49,0.55)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Wordmark size={20} />
          {snapshot.settings.gameLevel === 'xclass' && (
            <span className="xc-badge">
              <Sparkles size={11} />
              XClass
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ConnectionStatusPill
            connState={connState ?? (connected ? 'online' : 'reconnecting')}
            latencyMs={latencyMs}
            onRetry={onRetryConnection}
          />
          <button className="btn-icon" onClick={onOpenSettings} aria-label="Settings">
            <Settings size={16} />
          </button>
          <button className="btn btn-ghost btn-sm" onClick={onLeave} aria-label="Leave room">
            <LogOut size={15} />
            <span className="hide-mobile">Leave</span>
          </button>
        </div>
      </header>

      <main
        style={{
          position: 'relative',
          zIndex: 5,
          width: 'min(100%, 920px)',
          margin: '0 auto',
          padding: '36px 20px 48px',
          display: 'flex',
          flexDirection: 'column',
          gap: 32,
        }}
      >
        {/* Room Code Header */}
        <section
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            gap: 20,
          }}
        >
          <div>
            <div style={{ fontSize: 11, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--text-tertiary)', marginBottom: 6 }}>
              Room Code
            </div>
            <div
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 'clamp(36px, 7vw, 52px)',
                fontWeight: 600,
                letterSpacing: '0.16em',
                lineHeight: 1,
              }}
              aria-label={`Room code ${snapshot.roomCode.split('').join(' ')}`}
            >
              {snapshot.roomCode}
            </div>
            {recoveryCode && (
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 8 }}>
                Your rejoin PIN (keep private for cross-device recovery):{' '}
                <strong style={{ color: '#E7C77D', fontFamily: 'var(--font-mono)', letterSpacing: '0.14em' }}>
                  {recoveryCode}
                </strong>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn btn-secondary" onClick={copyCode}>
              {copiedCode ? <Check size={15} /> : <Copy size={15} />}
              {copiedCode ? 'Copied Code' : 'Copy Code'}
            </button>
            <button className="btn btn-secondary" onClick={copyLink}>
              {copiedLink ? <Check size={15} /> : <Link2 size={15} />}
              {copiedLink ? 'Link Copied' : 'Share Invite Link'}
            </button>
          </div>
        </section>

        {/* Player Slots */}
        <section>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600 }}>
              Players ({snapshot.players.length}/{snapshot.settings.maxPlayers})
            </h2>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
              gap: 10,
            }}
          >
            {snapshot.players.map((pl) => (
              <motion.div
                key={pl.id}
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-md)',
                  border: `1px solid ${pl.id === snapshot.selfId ? 'var(--border-strong)' : 'var(--border-subtle)'}`,
                  background: 'var(--bg-secondary)',
                  opacity: pl.connected ? 1 : 0.52,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <AvatarBadge avatar={pl.avatar} size={36} active={pl.isHost || pl.ready} />
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: 14,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {pl.name}
                      {pl.id === snapshot.selfId && (
                        <span style={{ color: 'var(--text-tertiary)', fontWeight: 400, marginLeft: 5 }}>(you)</span>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span
                        style={{
                          width: 5,
                          height: 5,
                          borderRadius: '50%',
                          background: presenceColor(pl.connectionState, pl.connected),
                        }}
                      />
                      {formatPresenceLabel(pl.connectionState, pl.connected)}
                    </div>
                  </div>
                </div>

                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                    color: pl.isHost || pl.ready ? 'var(--status-valid)' : 'var(--text-tertiary)',
                  }}
                >
                  {pl.isHost ? 'Host' : pl.ready ? 'Ready' : 'Waiting'}
                </span>
              </motion.div>
            ))}

            {Array.from({ length: emptySlots }).map((_, idx) => (
              <div
                key={`empty-${idx}`}
                style={{
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px dashed var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  color: 'var(--text-tertiary)',
                  fontSize: 12.5,
                  minHeight: 62,
                }}
              >
                Open seat
              </div>
            ))}
          </div>
        </section>

        {/* Match Settings */}
        <section className="lobby-settings-grid">
          <div className="field">
            <label htmlFor="lobby-difficulty">Deck Difficulty</label>
            <select
              id="lobby-difficulty"
              className="select"
              disabled={!isHost}
              value={snapshot.settings.difficulty ?? 'normal'}
              onChange={(e) => {
                const next = e.target.value as DifficultyPreset;
                onUpdateSettings(
                  next === 'custom'
                    ? { difficulty: 'custom' }
                    : { difficulty: next, customDeck: undefined }
                );
              }}
            >
              {(['easy', 'moderate', 'normal', 'difficult', 'custom'] as DifficultyPreset[]).map((d) => (
                <option key={d} value={d}>{DIFFICULTY_LABELS[d]}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="lobby-industry">Industry Pool</label>
            <select
              id="lobby-industry"
              className="select"
              disabled={!isHost}
              value={snapshot.settings.industryMode ?? 'telugu_tamil'}
              onChange={(e) =>
                onUpdateSettings({ industryMode: e.target.value as 'telugu_only' | 'telugu_tamil' })
              }
            >
              <option value="telugu_tamil">Telugu + Tamil</option>
              <option value="telugu_only">Telugu Only</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="lobby-specials">Special Cards</label>
            <select
              id="lobby-specials"
              className="select"
              disabled={!isHost}
              value={snapshot.settings.specialFrequency ?? 'standard'}
              onChange={(e) =>
                onUpdateSettings({
                  specialFrequency: e.target.value as 'off' | 'low' | 'standard' | 'high',
                })
              }
            >
              <option value="off">Off</option>
              <option value="low">Low</option>
              <option value="standard">Standard</option>
              <option value="high">High</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="lobby-timer">Turn Timer</label>
            <select
              id="lobby-timer"
              className="select"
              disabled={!isHost}
              value={snapshot.settings.turnTimerSeconds}
              onChange={(e) => onUpdateSettings({ turnTimerSeconds: Number(e.target.value) })}
            >
              {[30, 45, 60, 90].map((s) => (
                <option key={s} value={s}>{s} seconds</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="lobby-hand">Starting Hand</label>
            <select
              id="lobby-hand"
              className="select"
              disabled={!isHost}
              value={snapshot.settings.startingHandSize}
              onChange={(e) => onUpdateSettings({ startingHandSize: Number(e.target.value) })}
            >
              {[5, 7, 10].map((h) => (
                <option key={h} value={h}>{h} cards</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="lobby-challenge">Challenge Window</label>
            <select
              id="lobby-challenge"
              className="select"
              disabled={!isHost}
              value={snapshot.settings.challengeWindowSeconds}
              onChange={(e) => onUpdateSettings({ challengeWindowSeconds: Number(e.target.value) })}
            >
              {[10, 15, 20].map((s) => (
                <option key={s} value={s}>{s} seconds</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="lobby-level">Game Level</label>
            <select
              id="lobby-level"
              className="select"
              disabled={!isHost}
              value={snapshot.settings.gameLevel}
              onChange={(e) => onUpdateSettings({ gameLevel: e.target.value as 'classic' | 'xclass' })}
            >
              <option value="classic">Classic</option>
              <option value="xclass">XClass (Hints + Party)</option>
            </select>
          </div>
          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <label>Deck & Presets</label>
            <button type="button" className="btn btn-secondary" onClick={() => setShowDeckConfig(true)}>
              <Layers size={14} color="#E7C77D" />
              {isHost ? 'Customize & Preview' : 'View Deck Preview'}
            </button>
          </div>
          {snapshot.settings.gameLevel === 'xclass' && (
            <div className="field" style={{ justifyContent: 'flex-end' }}>
              <label>XClass Controls</label>
              <button type="button" className="btn btn-secondary" onClick={onOpenXClassSettings}>
                <Sparkles size={14} color="#E7C77D" />
                {isHost ? 'Configure XClass' : 'View XClass Rules'}
              </button>
            </div>
          )}
        </section>

        {/* Host-only pre-match shuffle controls & random first-turn note */}
        <section style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-subtle)', background: 'var(--bg-secondary)' }}>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            First turn & opening center celebrity are chosen randomly by the server.
            {(snapshot.shuffleState?.preMatchShuffleCount ?? 0) > 0 && (
              <span style={{ color: '#E7C77D', marginLeft: 8 }}>
                Shuffled {snapshot.shuffleState?.preMatchShuffleCount}×
              </span>
            )}
          </div>
          {isHost && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {onShuffleDeck && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={onShuffleDeck}>
                  <Shuffle size={13} />
                  Shuffle Deck
                </button>
              )}
              {onShuffleRedeal && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={onShuffleRedeal}>
                  <RotateCcw size={13} />
                  Shuffle &amp; Redeal
                </button>
              )}
            </div>
          )}
        </section>

        {actionError && <div className="notice error">{actionError}</div>}

        {/* Action Bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
            {snapshot.players.length < 2
              ? 'Share the 6-digit code or invite link to bring at least 2 players in.'
              : allReady
                ? 'Everyone is ready.'
                : 'Waiting for all players to ready up.'}
          </span>

          {isHost ? (
            <button
              className="btn btn-primary btn-lg"
              disabled={!allReady}
              onClick={onStartGame}
            >
              <Play size={16} />
              Start Game
            </button>
          ) : (
            <button
              className={`btn btn-lg ${self?.ready ? 'btn-secondary' : 'btn-primary'}`}
              onClick={onToggleReady}
            >
              {self?.ready ? 'Cancel Ready' : 'Ready Up'}
            </button>
          )}
        </div>
        {showDeckConfig && (
          <DeckConfigModal
            settings={snapshot.settings}
            playerCount={snapshot.players.length}
            isHost={isHost}
            locked={Boolean(snapshot.deckLocked)}
            onApply={onUpdateSettings}
            onResetDefaults={() => onResetSettings?.()}
            onClose={() => setShowDeckConfig(false)}
          />
        )}
      </main>
    </div>
  );
};
