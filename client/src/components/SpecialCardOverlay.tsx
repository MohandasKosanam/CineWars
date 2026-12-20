import React, { useLayoutEffect, useState } from 'react';
import type { PublicGameSnapshot } from '../types';
import { CineCard, SPECIAL_POWER_META, SpecialPowerIcon } from './CineCard';

type EffectPayload = NonNullable<PublicGameSnapshot['lastEffect']>;

interface SpecialCardOverlayProps {
  effect: EffectPayload;
  selfId: string;
  players?: PublicGameSnapshot['players'];
  activePlayerId?: string | null;
}

interface AnchorOffsets {
  fromX: number;
  fromY: number;
  stageX: number;
  stageY: number;
  deckX: number;
  deckY: number;
  centerW: number;
}

const DEFAULT_OFFSETS: AnchorOffsets = {
  fromX: 0,
  fromY: 190,
  stageX: 0,
  stageY: 0,
  deckX: -120,
  deckY: 0,
  centerW: 138,
};

/**
 * CW-005 Bespoke Special-Card Choreography Layer.
 * - Exact colors, vector motifs, and 3-phase timing from CineWars Special Cards Design & Motion Bible.
 * - Anchored dynamically to real measured DOM bounds (center stack, deck, hand, actor seat).
 * - Driven strictly by confirmed authoritative server `lastEffect` metadata.
 * - Strictly `pointer-events: none` so gameplay is never blocked.
 * - Full reduced-motion alternative: icon + confirmed result caption with subtle opacity transition only.
 */
export const SpecialCardOverlay: React.FC<SpecialCardOverlayProps> = ({
  effect,
  selfId,
  players = [],
  activePlayerId,
}) => {
  const fromOpponent = Boolean(effect.actorId && effect.actorId !== selfId);
  const meta = SPECIAL_POWER_META[effect.power];
  const [anchors, setAnchors] = useState<AnchorOffsets>(DEFAULT_OFFSETS);

  useLayoutEffect(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const centerRect = document.querySelector('.center-card-slot')?.getBoundingClientRect();
    const cx = centerRect ? centerRect.left + centerRect.width / 2 : vw / 2;
    const cy = centerRect ? centerRect.top + centerRect.height / 2 : vh * 0.44;

    const handRect = document.querySelector('.hand-strip')?.getBoundingClientRect();
    const oppEl = effect.actorId
      ? document.querySelector(`.opponent-seat[data-player-id="${effect.actorId}"]`)
      : null;
    const oppRect = oppEl?.getBoundingClientRect();

    let originX = cx;
    let originY = handRect ? handRect.top + handRect.height / 2 : vh * 0.84;
    if (fromOpponent) {
      originX = oppRect ? oppRect.left + oppRect.width / 2 : vw / 2;
      originY = oppRect ? oppRect.top + oppRect.height / 2 : vh * 0.14;
    }

    const deckRect = document.querySelector('.deck-stack')?.getBoundingClientRect();
    const deckX = deckRect ? deckRect.left + deckRect.width / 2 - cx : -110;
    const deckY = deckRect ? deckRect.top + deckRect.height / 2 - cy : 0;

    setAnchors({
      fromX: Math.round(originX - cx),
      fromY: Math.round(originY - cy),
      stageX: Math.round(cx - vw / 2),
      stageY: Math.round(cy - vh / 2),
      deckX: Math.round(deckX),
      deckY: Math.round(deckY),
      centerW: Math.round(centerRect?.width || 138),
    });
  }, [effect.eventId, effect.actorId, fromOpponent]);

  const style = {
    '--fx-accent': meta.accent,
    '--fx-panel': meta.panel,
    '--fx-from-x': `${anchors.fromX}px`,
    '--fx-from-y': `${anchors.fromY}px`,
    '--fx-stage-x': `${anchors.stageX}px`,
    '--fx-stage-y': `${anchors.stageY}px`,
    '--fx-deck-x': `${anchors.deckX}px`,
    '--fx-deck-y': `${anchors.deckY}px`,
    '--fx-center-w': `${anchors.centerW}px`,
  } as React.CSSProperties;

  const renderIntervalTrack = () => {
    const actor = players.find((p) => p.id === effect.actorId);
    const skipped = players.find((p) => p.id === effect.targetId);
    const next = players.find((p) => p.id === activePlayerId);
    if (!actor && !skipped && !next) return null;
    const shortName = (name?: string, fallback = '?') => (name ? name.trim().slice(0, 1).toUpperCase() : fallback);
    return (
      <div className="cw-interval-track" aria-hidden="true">
        <span className="cw-seat-node is-origin" title={actor?.name}>
          {shortName(actor?.name, 'A')}
        </span>
        <span className="cw-seat-connector" />
        <span className="cw-seat-node is-skipped-node" title={skipped?.name ?? effect.targetName ?? 'Skipped'}>
          {shortName(skipped?.name ?? effect.targetName, 'B')}
          <span className="cw-seat-slash" />
        </span>
        <span className="cw-seat-connector is-next" />
        <span className="cw-seat-node is-next-node" title={next?.name}>
          {shortName(next?.name, 'C')}
        </span>
      </div>
    );
  };

  const renderChoreography = () => {
    switch (effect.power) {
      case 'cut':
        return (
          <>
            <div className="cw-clapper-wrap" aria-hidden="true">
              <svg width="148" height="134" viewBox="0 0 120 112" fill="none">
                <g className="cw-clapper-arm">
                  <rect x="12" y="21" width="94" height="19" rx="3" fill="#E7C77D" />
                  <path d="M29 21 L40 21 L31 40 L20 40 Z" fill="#221D15" />
                  <path d="M53 21 L64 21 L55 40 L44 40 Z" fill="#221D15" />
                  <path d="M77 21 L88 21 L79 40 L68 40 Z" fill="#221D15" />
                </g>
                <rect x="14" y="49" width="94" height="49" rx="7" fill="#14110C" stroke="#F8F7F4" strokeWidth="4.4" />
                <line x1="15" y1="64" x2="107" y2="64" stroke="#F8F7F4" strokeWidth="3.2" />
                <line x1="31" y1="81" x2="91" y2="81" stroke="#E7C77D" strokeWidth="4" strokeLinecap="round" />
                <circle cx="19" cy="46" r="3.4" fill="#E7C77D" />
              </svg>
            </div>
            <div className="cw-cut-flash" aria-hidden="true" />
            {effect.newCenterCard && (
              <div className="cw-swap-card cw-cut-new-in">
                <CineCard card={effect.newCenterCard} />
              </div>
            )}
          </>
        );

      case 'interval':
        return (
          <>
            <div className="cw-motif-pause" aria-hidden="true">
              <svg width="136" height="104" viewBox="0 0 120 96" fill="none">
                <rect x="14" y="16" width="21" height="64" rx="5.5" fill="#F8F7F4" />
                <rect x="44" y="16" width="21" height="64" rx="5.5" fill="#F8F7F4" />
                <g className="cw-interval-arrow">
                  <path d="M75 48 H101" stroke="#8ED6F1" strokeWidth="5.2" strokeLinecap="round" />
                  <path
                    d="M90 36 L102 48 L90 60"
                    stroke="#8ED6F1"
                    strokeWidth="5.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <line x1="108" y1="26" x2="108" y2="70" stroke="#8ED6F1" strokeWidth="5.2" strokeLinecap="round" />
                </g>
              </svg>
              {renderIntervalTrack()}
            </div>
          </>
        );

      case 'flashback':
        return (
          <>
            {effect.previousCenterCard && (
              <div className="cw-swap-card cw-flashback-out">
                <CineCard card={effect.previousCenterCard} />
              </div>
            )}
            {effect.newCenterCard && (
              <div className="cw-swap-card cw-flashback-in">
                <CineCard card={effect.newCenterCard} />
              </div>
            )}
            <div className="cw-motif-rewind" aria-hidden="true">
              <svg width="118" height="98" viewBox="0 0 120 100" fill="none">
                <path
                  className="cw-rewind-chev-1"
                  d="M54 17 L21 47 L54 77"
                  stroke="#F8F7F4"
                  strokeWidth="8.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  className="cw-rewind-chev-2"
                  d="M92 17 L59 47 L92 77"
                  stroke="#C6B4FF"
                  strokeWidth="8.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <line
                  className="cw-rewind-bar"
                  x1="20"
                  y1="88"
                  x2="68"
                  y2="88"
                  stroke="#C6B4FF"
                  strokeWidth="3.6"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          </>
        );

      case 'crossover':
        return (
          <>
            {effect.previousCenterCard && (
              <div className="cw-swap-card cw-crossover-out">
                <CineCard card={effect.previousCenterCard} />
              </div>
            )}
            {effect.newCenterCard && (
              <div className="cw-swap-card cw-crossover-in">
                <CineCard card={effect.newCenterCard} />
              </div>
            )}
            <div className="cw-crossover-lanes" aria-hidden="true">
              <svg width="134" height="98" viewBox="0 0 120 108" fill="none">
                <text x="16" y="24" fill="#F8F7F4" fontFamily="Outfit, Inter, sans-serif" fontWeight="700" fontSize="15.5" letterSpacing="0.06em">
                  {(effect.fromRoster ?? 'Telugu').slice(0, 3).toUpperCase()}
                </text>
                <g className="cw-xo-lane-top">
                  <path d="M18 42 H102" stroke="#74DABD" strokeWidth="5.6" strokeLinecap="round" />
                  <path d="M91 31 L104 42 L91 53" stroke="#74DABD" strokeWidth="5.6" strokeLinecap="round" strokeLinejoin="round" />
                </g>
                <g className="cw-xo-lane-bot">
                  <path d="M102 68 H18" stroke="#F8F7F4" strokeWidth="5.6" strokeLinecap="round" />
                  <path d="M29 57 L16 68 L29 79" stroke="#F8F7F4" strokeWidth="5.6" strokeLinecap="round" strokeLinejoin="round" />
                </g>
                <text x="104" y="99" textAnchor="end" fill="#74DABD" fontFamily="Outfit, Inter, sans-serif" fontWeight="700" fontSize="15.5" letterSpacing="0.06em">
                  {(effect.toRoster ?? 'Tamil').slice(0, 3).toUpperCase()}
                </text>
              </svg>
            </div>
          </>
        );

      case 'reboot': {
        const swapCount = Math.max(0, Math.min(3, effect.exchangedCount ?? 0));
        return (
          <>
            <div className="cw-reboot-ring" aria-hidden="true">
              <svg width="112" height="104" viewBox="0 0 120 112" fill="none">
                <path d="M92 34 A39 39 0 1 0 92 78" stroke="#A4E3A0" strokeWidth="5.4" strokeLinecap="round" />
                <path d="M79 81 L93 78 L90 92" stroke="#A4E3A0" strokeWidth="5.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            {swapCount > 0 && (
              <div className="cw-reboot-card-strip" aria-hidden="true">
                {Array.from({ length: swapCount }).map((_, idx) => (
                  <div className="cw-reboot-mini" key={idx}>
                    <img src="/assets/card-back.png" alt="" draggable={false} />
                  </div>
                ))}
              </div>
            )}
          </>
        );
      }

      case 'double':
        return (
          <>
            <div className="cw-double-frames" aria-hidden="true">
              <div className="cw-double-frame f1" />
              <div className="cw-double-frame f2">
                <span className="cw-double-emblem">2×</span>
              </div>
            </div>
            <div className="cw-double-progress" aria-hidden="true">
              <span>2×</span>
              <span className="cw-double-sep">1 / 2</span>
            </div>
          </>
        );

      case 'climax':
        return (
          <>
            <div className="cw-climax-clock" aria-hidden="true">
              <svg width="122" height="122" viewBox="0 0 120 118" fill="none">
                <line x1="47" y1="11" x2="73" y2="11" stroke="#F8F7F4" strokeWidth="5.2" strokeLinecap="round" />
                <line x1="60" y1="11" x2="60" y2="23" stroke="#F8F7F4" strokeWidth="5.2" strokeLinecap="round" />
                <circle cx="60" cy="63" r="40" stroke="rgba(248,247,244,0.22)" strokeWidth="6" fill="rgba(43,25,28,0.88)" />
                <circle
                  className="cw-climax-sweep"
                  cx="60"
                  cy="63"
                  r="40"
                  stroke="#F6A2A9"
                  strokeWidth="6.2"
                  strokeLinecap="round"
                  transform="rotate(-90 60 63)"
                />
                <text x="60" y="74" textAnchor="middle" fill="#F8F7F4" fontFamily="Outfit, JetBrains Mono, sans-serif" fontWeight="700" fontSize="31">
                  ½
                </text>
              </svg>
              <div className="cw-climax-badge">
                {effect.oldTimerSeconds && effect.newTimerSeconds
                  ? `${effect.oldTimerSeconds}s → ${effect.newTimerSeconds}s`
                  : '½ Timer'}
              </div>
            </div>
          </>
        );

      case 'twist': {
        const toCcw = effect.newDirection === -1;
        const oldLabel = toCcw ? 'CW' : 'CCW';
        const newLabel = toCcw ? 'CCW' : 'CW';
        return (
          <>
            <div className="cw-twist-orbit" aria-hidden="true">
              <svg
                className={`cw-twist-ring-svg ${toCcw ? 'to-ccw' : ''}`}
                width="172"
                height="168"
                viewBox="0 0 120 112"
                fill="none"
              >
                <path d="M24 49 A38 38 0 0 1 90 36" stroke="#F8F7F4" strokeWidth="4.8" strokeLinecap="round" />
                <path d="M80 37 L92 38 L89 26" stroke="#F8F7F4" strokeWidth="4.6" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M96 63 A38 38 0 0 1 30 76" stroke="#B7C4FF" strokeWidth="4.8" strokeLinecap="round" />
                <path d="M40 75 L28 74 L31 86" stroke="#B7C4FF" strokeWidth="4.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <div className="cw-twist-readout">
                <span className="cw-twist-old">{oldLabel}</span>
                <span className="cw-twist-arrow">→</span>
                <span className="cw-twist-new">{newLabel}</span>
              </div>
            </div>
          </>
        );
      }
    }
  };

  const renderCaption = () => {
    let sub = '';
    switch (effect.power) {
      case 'cut':
        sub = effect.newCenterCard ? effect.newCenterCard.name : `${effect.actorName} choosing centre`;
        break;
      case 'interval':
        sub = effect.targetName ? `${effect.targetName} skipped` : 'Next seat skipped';
        break;
      case 'flashback':
        sub = effect.newCenterCard ? `Restored ${effect.newCenterCard.name}` : 'Previous centre restored';
        break;
      case 'crossover':
        sub = effect.newCenterCard
          ? `${effect.toRoster ?? 'Other industry'} · ${effect.newCenterCard.name}`
          : 'Industry shift';
        break;
      case 'reboot': {
        const sc = Math.max(0, Math.min(3, effect.exchangedCount ?? 0));
        sub =
          effect.exchangedCount !== undefined
            ? `${effect.actorName} exchanged ${sc} card${sc === 1 ? '' : 's'}`
            : `${effect.actorName} selecting cards…`;
        break;
      }
      case 'double':
        sub = '2 consecutive valid connections';
        break;
      case 'climax':
        sub = `${effect.targetName ? `${effect.targetName}'s timer ` : 'Next timer '}${
          effect.oldTimerSeconds && effect.newTimerSeconds
            ? `${effect.oldTimerSeconds}s → ${effect.newTimerSeconds}s`
            : 'halved'
        }`;
        break;
      case 'twist': {
        const toCcw = effect.newDirection === -1;
        sub = `${toCcw ? 'CW → CCW' : 'CCW → CW'} · Reversed`;
        break;
      }
    }
    return (
      <div className="cw-choreo-caption">
        <strong>{meta.label}</strong>
        <span>{sub}</span>
      </div>
    );
  };

  return (
    <div
      key={effect.eventId}
      className="cw-choreo-layer"
      aria-live="polite"
      data-power={effect.power}
      style={style}
    >
      <div className={`cw-choreo-scrim ${effect.power === 'interval' ? 'is-interval' : ''}`} />
      <div className="cw-choreo-stage">
        {effect.card && (
          <div className={`cw-fly-card ${fromOpponent ? 'from-opponent' : ''}`} aria-hidden="true">
            <CineCard card={effect.card} />
          </div>
        )}
        <div className="cw-rm-motif" aria-hidden="true">
          <SpecialPowerIcon power={effect.power} className="cw-rm-svg" />
        </div>
        {renderChoreography()}
      </div>
      {renderCaption()}
    </div>
  );
};
