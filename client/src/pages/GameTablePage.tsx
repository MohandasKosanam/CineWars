import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  History,
  LogOut,
  RotateCcw,
  RotateCw,
  Settings,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import type { CardDefinition, PublicGameSnapshot, SpecialPower } from '../types';
import { cineHaptics } from '../lib/haptics';
import { AvatarBadge } from '../components/AvatarBadge';
import { CineCard } from '../components/CineCard';
import { EventLog } from '../components/EventLog';
import { MovieSubmitSheet } from '../components/MovieSubmitSheet';
import { SpecialCardOverlay } from '../components/SpecialCardOverlay';
import { SpecialPowerModal } from '../components/SpecialPowerModal';
import { Starfield } from '../components/Starfield';
import { TimerRing } from '../components/TimerRing';
import { VerificationModal } from '../components/VerificationModal';
import { Wordmark } from '../components/Wordmark';

interface GameTablePageProps {
  snapshot: PublicGameSnapshot;
  freshEffect: PublicGameSnapshot['lastEffect'];
  onFreshEffectConsumed: () => void;
  serverTimeOffset: number;
  connected: boolean;
  actionError: string | null;
  onPlayCard: (cardId: string) => void;
  onCancelSelection: () => void;
  onDrawPass: () => void;
  onSubmitMovie: (title: string, year?: number | null) => Promise<void>;
  onProceedUnconfirmed: () => void;
  onChallenge: () => void;
  onManualVote: (vote: 'accept' | 'reject') => void;
  onChooseDirectorsCut: (cardId: string) => void;
  onCompleteReboot: (cardIds: string[]) => void;
  onOpenRules: () => void;
  onOpenSettings: () => void;
  onLeave: () => void;
  onTimerWarning: () => void;
}

export const GameTablePage: React.FC<GameTablePageProps> = ({
  snapshot,
  freshEffect,
  onFreshEffectConsumed,
  serverTimeOffset,
  connected,
  actionError,
  onPlayCard,
  onCancelSelection,
  onDrawPass,
  onSubmitMovie,
  onProceedUnconfirmed,
  onChallenge,
  onManualVote,
  onChooseDirectorsCut,
  onCompleteReboot,
  onOpenRules,
  onOpenSettings,
  onLeave,
  onTimerWarning,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectCard, setInspectCard] = useState<CardDefinition | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [submittingMovie, setSubmittingMovie] = useState(false);
  const [activeEffect, setActiveEffect] = useState<SpecialPower | null>(null);
  const [activeEffectObj, setActiveEffectObj] = useState<NonNullable<PublicGameSnapshot['lastEffect']> | null>(null);
  const [effectTargetId, setEffectTargetId] = useState<string | null>(null);
  const [effectBanner, setEffectBanner] = useState<{ title: string; actor: string } | null>(null);
  const lastEffectIdRef = React.useRef<string | null>(null);
  const longPressTimerRef = React.useRef<number | null>(null);

  const isMyTurn = snapshot.activePlayerId === snapshot.selfId;
  const canPlay = isMyTurn && snapshot.phase === 'awaiting_move';
  const opponents = snapshot.players.filter((p) => p.id !== snapshot.selfId);
  const activePlayer = snapshot.players.find((p) => p.id === snapshot.activePlayerId);
  const selectedCard = snapshot.selfHand.find((c) => c.id === selectedId) ?? null;

  // Clear selection if card leaves hand or turn ends
  useEffect(() => {
    if (selectedId && !snapshot.selfHand.some((c) => c.id === selectedId)) {
      setSelectedId(null);
    }
    if (!canPlay) {
      setSelectedId(null);
    }
  }, [snapshot.selfHand, selectedId, canPlay]);

  // Trigger bespoke special-card choreography STRICTLY from deduplicated live `freshEffect` prop (CW-003A).
  // Historical `snapshot.lastEffect` hydrated on reload/reconnect NEVER replays here.
  useEffect(() => {
    if (!freshEffect || freshEffect.eventId === lastEffectIdRef.current) return;
    lastEffectIdRef.current = freshEffect.eventId;
    setActiveEffect(freshEffect.power);
    setActiveEffectObj(freshEffect);
    setEffectTargetId(freshEffect.targetId ?? null);
    setEffectBanner({ title: freshEffect.cardName, actor: freshEffect.actorName });
    onFreshEffectConsumed();
  }, [freshEffect, onFreshEffectConsumed]);

  // Separate auto-dismiss lifecycle so consuming `freshEffect` never cancels the timer
  useEffect(() => {
    if (!activeEffectObj) return;
    const dur =
      activeEffectObj.power === 'climax' ||
      activeEffectObj.power === 'twist' ||
      activeEffectObj.power === 'interval'
        ? 1400
        : 1250;
    const t = window.setTimeout(() => {
      setActiveEffect(null);
      setActiveEffectObj(null);
      setEffectTargetId(null);
      setEffectBanner(null);
    }, dur);
    return () => window.clearTimeout(t);
  }, [activeEffectObj]);

  // Clear mid-flight cosmetic overlay cleanly when tab goes to background
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) {
        setActiveEffect(null);
        setActiveEffectObj(null);
        setEffectTargetId(null);
        setEffectBanner(null);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // Keyboard shortcuts (Escape clears selection/inspection, Enter plays selected card)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'Escape') {
        if (inspectCard) setInspectCard(null);
        else if (showLog) setShowLog(false);
        else setSelectedId(null);
      } else if (e.key === 'Enter' && selectedCard && canPlay) {
        onPlayCard(selectedCard.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectCard, showLog, selectedCard, canPlay, onPlayCard]);

  const handleCardTap = (card: CardDefinition) => {
    if (!canPlay) {
      cineHaptics.cardSelect();
      setInspectCard(card);
      return;
    }
    if (selectedId === card.id) {
      cineHaptics.cardPlace();
      onPlayCard(card.id);
    } else {
      cineHaptics.cardPickup();
      setSelectedId(card.id);
    }
  };

  const startLongPress = (card: CardDefinition) => {
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      cineHaptics.cardSelect();
      setInspectCard(card);
      longPressTimerRef.current = null;
    }, 480);
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleSubmitMovie = async (title: string, year?: number | null) => {
    setSubmittingMovie(true);
    await onSubmitMovie(title, year);
    setSubmittingMovie(false);
  };

  const showMovieSheet =
    isMyTurn && (snapshot.phase === 'awaiting_movie' || snapshot.phase === 'awaiting_title_confirm');

  const showVerifyModal =
    snapshot.phase === 'challenge_window' || snapshot.phase === 'manual_verification';

  const latestEvent = snapshot.events[snapshot.events.length - 1];

  return (
    <div className="arena">
      <Starfield subtle />

      {/* Minimal Top Bar */}
      <header className="arena-topbar">
        <div className="arena-topbar-left">
          <Wordmark size={18} />
          <span className="arena-pill hide-mobile" title="Room Code">
            Room <strong>{snapshot.roomCode}</strong>
          </span>
          <span
            className={`arena-pill ${activeEffect === 'twist' ? 'fx-twist-pill' : ''}`}
            title={snapshot.direction === 1 ? 'Clockwise' : 'Counter-clockwise'}
          >
            {snapshot.direction === 1 ? <RotateCw size={12} /> : <RotateCcw size={12} />}
            <span className="hide-mobile">{snapshot.direction === 1 ? 'CW' : 'CCW'}</span>
          </span>
          {!connected && (
            <span className="arena-pill" style={{ borderColor: 'var(--star-gold)', color: 'var(--star-gold)' }}>
              Reconnecting…
            </span>
          )}
        </div>

        <div className="arena-topbar-right">
          <button className="btn-icon" onClick={() => setShowLog(true)} aria-label="Match history">
            <History size={16} />
          </button>
          <button className="btn-icon" onClick={onOpenRules} aria-label="Rules">
            <BookOpen size={16} />
          </button>
          <button className="btn-icon" onClick={onOpenSettings} aria-label="Settings">
            <Settings size={16} />
          </button>
          <button className="btn-icon" onClick={onLeave} aria-label="Leave room" title="Leave room">
            <LogOut size={16} />
          </button>
        </div>
      </header>

      {/* Dynamic Opponents Row */}
      <section className="arena-opponents" aria-label="Opponents">
        {opponents.map((op) => {
          const opActive = op.id === snapshot.activePlayerId;
          const miniCount = Math.min(op.cardCount, 5);
          const isSkipped = activeEffect === 'interval' && effectTargetId === op.id;
          const isClimaxTarget = activeEffect === 'climax' && effectTargetId === op.id;
          return (
            <div
              key={op.id}
              className={`opponent-seat ${opActive ? 'is-active' : ''} ${!op.connected ? 'is-disconnected' : ''} ${isSkipped ? 'is-skipped' : ''} ${isClimaxTarget ? 'is-climax-target' : ''}`}
            >
              {isSkipped && <span className="seat-badge-tag">Skipped</span>}
              {isClimaxTarget && <span className="seat-badge-tag is-climax">½ Timer</span>}
              <div className="opponent-head">
                <AvatarBadge avatar={op.avatar} size={28} active={opActive} />
                <span className="opponent-name">{op.name}</span>
              </div>
              <div className="opponent-mini-hand" aria-hidden="true">
                {Array.from({ length: miniCount }).map((_, idx) => (
                  <div className="opponent-mini-card" key={idx}>
                    <img src="/assets/card-back.png" alt="" draggable={false} />
                  </div>
                ))}
              </div>
              <div className="opponent-count">
                {op.cardCount} card{op.cardCount === 1 ? '' : 's'}
                {!op.connected ? ' · offline' : ''}
              </div>
            </div>
          );
        })}
      </section>

      {/* Central Play Area */}
      <main className="arena-center">
        {/* Turn Status + Synchronized Server Timer */}
        <div className="turn-banner">
          <span className={`turn-dot ${isMyTurn ? 'is-gold' : ''}`} aria-hidden="true" />
          <span className={isMyTurn ? 'is-you' : ''}>
            {isMyTurn
              ? snapshot.doubleTakeRemaining > 0
                ? `Your turn`
                : 'Your turn'
              : activePlayer
                ? `${activePlayer.name}'s turn`
                : 'Waiting…'}
          </span>
          {snapshot.doubleTakeRemaining > 0 && (
            <span
              className="arena-pill"
              style={{ borderColor: 'rgba(230,199,125,0.55)', color: 'var(--star-gold)' }}
              title="Two consecutive valid movie connections required"
            >
              2× · {snapshot.doubleTakeRemaining === 2 ? '1/2' : '2/2'}
            </span>
          )}
          <div className={activeEffect === 'climax' ? 'fx-climax-timer' : ''}>
            <TimerRing
              deadlineAt={snapshot.deadlineAt}
              totalMs={snapshot.turnDurationMs}
              serverTimeOffset={serverTimeOffset}
              size={38}
              onWarning={onTimerWarning}
            />
          </div>
          {snapshot.climaxActiveForNext && (
            <span className="arena-pill" style={{ borderColor: 'rgba(223,123,123,0.45)', color: 'var(--status-danger)' }}>
              Climax ½
            </span>
          )}
        </div>

        {/* Table Cards */}
        <div className="table-stage">
          {/* Draw Deck (Universal Minimalist Card Back) */}
          <div className="deck-stack">
            <div className="deck-stack-visual">
              {snapshot.deckCount > 2 && (
                <div className="deck-ghost-2">
                  <CineCard back />
                </div>
              )}
              {snapshot.deckCount > 1 && (
                <div className="deck-ghost">
                  <CineCard back />
                </div>
              )}
              <button
                className="deck-btn"
                disabled={!canPlay || snapshot.deckCount === 0}
                onClick={onDrawPass}
                title={canPlay ? 'Draw 1 card and pass turn' : 'Draw deck'}
                aria-label={`Draw deck, ${snapshot.deckCount} cards remaining`}
              >
                <CineCard back />
              </button>
            </div>
            <span className="slot-label">
              Deck <strong>{snapshot.deckCount}</strong>
            </span>
          </div>

          {/* Center Celebrity Card */}
          <div className="center-card-slot">
            <AnimatePresence mode="wait">
              {snapshot.centerCard && (
                <motion.div
                  key={snapshot.centerCard.id}
                  initial={{ opacity: 0, scale: 0.92, rotateY: -22 }}
                  animate={{ opacity: 1, scale: 1, rotateY: 0 }}
                  exit={{ opacity: 0, scale: 0.92, y: -12 }}
                  transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                  style={{ width: '100%', cursor: 'pointer' }}
                  onClick={() => setInspectCard(snapshot.centerCard)}
                >
                  <CineCard card={snapshot.centerCard} effect={activeEffect} />
                </motion.div>
              )}
            </AnimatePresence>
            <span className="slot-label">Center Celebrity</span>
          </div>

          {/* Previous Center Card (for Flashback reference) */}
          <div className="prev-card-slot">
            {snapshot.previousCenterCard ? (
              <div
                style={{ width: '100%', cursor: 'pointer' }}
                onClick={() => setInspectCard(snapshot.previousCenterCard)}
              >
                <CineCard card={snapshot.previousCenterCard} />
              </div>
            ) : (
              <div className="prev-card-empty">Flashback</div>
            )}
            <span className="slot-label">Previous</span>
          </div>
        </div>

        {/* Last Movie Connection / Latest Event Strip (hidden while choreography overlay caption is shown) */}
        <AnimatePresence mode="wait">
          {!activeEffectObj && effectBanner ? (
            <motion.div
              key="fx-banner"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="connection-ribbon"
              style={{ borderColor: 'rgba(230,199,125,0.45)', color: 'var(--star-gold)' }}
            >
              <strong>{effectBanner.title}</strong> · {effectBanner.actor}
            </motion.div>
          ) : snapshot.lastMovieConnection ? (
            <motion.div
              key={`conn-${snapshot.lastMovieConnection.title}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="connection-ribbon"
            >
              <span>{snapshot.lastMovieConnection.cardAName}</span>
              <ArrowRight size={12} />
              <strong>
                {snapshot.lastMovieConnection.title}
                {snapshot.lastMovieConnection.year ? ` (${snapshot.lastMovieConnection.year})` : ''}
              </strong>
              <ArrowLeft size={12} />
              <span>{snapshot.lastMovieConnection.cardBName}</span>
            </motion.div>
          ) : latestEvent ? (
            <div className="connection-ribbon">{latestEvent.message}</div>
          ) : null}
        </AnimatePresence>

        {actionError && (
          <div className="notice error" style={{ maxWidth: 440, textAlign: 'center', padding: '7px 14px' }}>
            {actionError}
          </div>
        )}
      </main>

      {/* Local Player Hand Dock */}
      <section className="arena-hand-dock" aria-label="Your hand">
        <div className="hand-controls">
          <div className="hand-status">
            <strong style={{ color: 'var(--text-primary)' }}>Your Hand</strong>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>
              {snapshot.selfHand.length} card{snapshot.selfHand.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="hand-actions">
            {selectedCard && (
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => setInspectCard(selectedCard)}
              >
                Inspect
              </button>
            )}
            {canPlay && selectedCard ? (
              <button
                className="btn btn-primary btn-sm"
                onClick={() => onPlayCard(selectedCard.id)}
              >
                Play {selectedCard.name}
              </button>
            ) : canPlay ? (
              <button
                className="btn btn-secondary btn-sm"
                onClick={onDrawPass}
                disabled={snapshot.deckCount === 0 && snapshot.discardCount === 0}
              >
                Draw & Pass
              </button>
            ) : null}
          </div>
        </div>

        <div className={`hand-strip ${snapshot.selfHand.length > 7 ? 'is-scrollable' : ''}`}>
          {snapshot.selfHand.map((card, idx) => {
            const isSel = selectedId === card.id;
            return (
              <div
                key={card.id}
                className={`hand-card-wrap ${isSel ? 'is-selected' : ''}`}
                style={{ zIndex: idx + 1 }}
                role="button"
                tabIndex={0}
                aria-label={`${card.name} — ${card.type === 'special' ? card.instruction : card.category}`}
                aria-pressed={isSel}
                onClick={() => handleCardTap(card)}
                onTouchStart={() => startLongPress(card)}
                onTouchEnd={clearLongPress}
                onTouchMove={clearLongPress}
                onTouchCancel={clearLongPress}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleCardTap(card);
                  }
                }}
              >
                <CineCard
                  card={card}
                  selected={isSel}
                  disabled={canPlay && snapshot.doubleTakeRemaining > 0 && card.type === 'special'}
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* Bespoke Non-Blocking Special-Card Choreography Overlay (CW-003) */}
      {activeEffectObj && (
        <SpecialCardOverlay effect={activeEffectObj} selfId={snapshot.selfId} />
      )}

      {/* Active Modals */}
      <AnimatePresence>
        {showMovieSheet && (
          <MovieSubmitSheet
            snapshot={snapshot}
            serverTimeOffset={serverTimeOffset}
            submitting={submittingMovie}
            error={actionError}
            onSubmit={handleSubmitMovie}
            onProceedUnconfirmed={onProceedUnconfirmed}
            onCancel={onCancelSelection}
          />
        )}

        {showVerifyModal && (
          <VerificationModal
            snapshot={snapshot}
            serverTimeOffset={serverTimeOffset}
            onChallenge={onChallenge}
            onVote={onManualVote}
          />
        )}

        {(snapshot.phase === 'awaiting_directors_cut' || snapshot.phase === 'awaiting_reboot') && (
          <SpecialPowerModal
            snapshot={snapshot}
            serverTimeOffset={serverTimeOffset}
            onChooseDirectorsCut={onChooseDirectorsCut}
            onCompleteReboot={onCompleteReboot}
          />
        )}

        {inspectCard && (
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            onClick={() => setInspectCard(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 16,
                width: 'min(84vw, 310px)',
              }}
            >
              <CineCard card={inspectCard} />
              <div style={{ display: 'flex', gap: 10 }}>
                {canPlay && snapshot.selfHand.some((c) => c.id === inspectCard.id) && (
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      const id = inspectCard.id;
                      setInspectCard(null);
                      onPlayCard(id);
                    }}
                  >
                    Play Card
                  </button>
                )}
                <button className="btn btn-secondary btn-sm" onClick={() => setInspectCard(null)}>
                  <X size={14} />
                  Close
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {showLog && <EventLog events={snapshot.events} onClose={() => setShowLog(false)} />}
      </AnimatePresence>
    </div>
  );
};
