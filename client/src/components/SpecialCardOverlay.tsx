import React from 'react';
import type { PublicGameSnapshot } from '../types';
import { CineCard } from './CineCard';

type EffectPayload = NonNullable<PublicGameSnapshot['lastEffect']>;

interface SpecialCardOverlayProps {
  effect: EffectPayload;
  selfId: string;
}

/**
 * Dedicated cosmetic choreography layer for all 8 CineWars special cards (CW-003).
 * - Driven STRICTLY by confirmed authoritative server `lastEffect` metadata.
 * - Strictly `pointer-events: none` so it NEVER blocks gameplay actions.
 * - Every single power has its own original visual SVG object & distinct sequence.
 */
export const SpecialCardOverlay: React.FC<SpecialCardOverlayProps> = ({ effect, selfId }) => {
  const fromOpponent = Boolean(effect.actorId && effect.actorId !== selfId);

  const renderChoreography = () => {
    switch (effect.power) {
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
              <svg width="96" height="58" viewBox="0 0 96 58" fill="none">
                <path
                  className="cw-rewind-chev-1"
                  d="M46 9 L20 29 L46 49"
                  stroke="#F8F7F4"
                  strokeWidth="6.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  className="cw-rewind-chev-2"
                  d="M78 9 L52 29 L78 49"
                  stroke="#E6C77D"
                  strokeWidth="6.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div className="cw-choreo-caption">
              <strong>Flashback</strong>
              <span>
                {effect.newCenterCard ? `Restored ${effect.newCenterCard.name}` : 'Previous center restored'}
              </span>
            </div>
          </>
        );

      case 'cut':
        return (
          <>
            <div className="cw-clapper-wrap" aria-hidden="true">
              <svg width="158" height="140" viewBox="0 0 158 140" fill="none">
                {/* Hinged top clapper stick */}
                <g className="cw-clapper-arm">
                  <rect x="10" y="18" width="138" height="26" rx="4" fill="#F8F7F4" stroke="#08090C" strokeWidth="2.5" />
                  <polygon points="26,18 44,18 32,44 14,44" fill="#08090C" />
                  <polygon points="62,18 80,18 68,44 50,44" fill="#08090C" />
                  <polygon points="98,18 116,18 104,44 86,44" fill="#08090C" />
                  <polygon points="134,18 148,18 140,44 122,44" fill="#08090C" />
                </g>
                {/* Static slate lower stripe */}
                <rect x="10" y="46" width="138" height="16" fill="#18191E" stroke="#F8F7F4" strokeWidth="1.5" />
                <polygon points="18,46 34,46 46,62 30,62" fill="#F8F7F4" />
                <polygon points="54,46 70,46 82,62 66,62" fill="#F8F7F4" />
                <polygon points="90,46 106,46 118,62 102,62" fill="#F8F7F4" />
                <polygon points="126,46 142,46 148,54 148,62 138,62" fill="#F8F7F4" />
                {/* Slate board body */}
                <rect x="10" y="62" width="138" height="68" rx="6" fill="#111216" stroke="#F8F7F4" strokeWidth="2" />
                <line x1="22" y1="84" x2="136" y2="84" stroke="rgba(248,247,244,0.2)" strokeWidth="1.2" />
                <text x="79" y="78" textAnchor="middle" fill="#E6C77D" fontSize="9.5" fontFamily="Outfit, sans-serif" fontWeight="700" letterSpacing="2">
                  CINEWARS
                </text>
                <text x="79" y="109" textAnchor="middle" fill="#F8F7F4" fontSize="22" fontFamily="Outfit, sans-serif" fontWeight="700" letterSpacing="1.5">
                  CUT
                </text>
                {/* Hinge pin */}
                <circle cx="19" cy="44" r="4" fill="#E6C77D" stroke="#08090C" strokeWidth="1.5" />
              </svg>
            </div>
            <div className="cw-cut-flash" aria-hidden="true" />
            <div className="cw-choreo-caption">
              <strong>Director's Cut</strong>
              <span>
                {effect.newCenterCard ? effect.newCenterCard.name : `${effect.actorName} choosing center`}
              </span>
            </div>
          </>
        );

      case 'interval':
        return (
          <>
            <div className="cw-motif-pause" aria-hidden="true">
              <svg width="150" height="92" viewBox="0 0 150 92" fill="none">
                <rect x="46" y="12" width="18" height="54" rx="5" fill="#F8F7F4" />
                <rect x="86" y="12" width="18" height="54" rx="5" fill="#F8F7F4" />
                <path
                  className="cw-skip-arc"
                  d="M16 80 C44 48, 106 48, 134 80"
                  stroke="#E6C77D"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  fill="none"
                />
                <path
                  d="M126 71 L136 81 L122 83"
                  stroke="#E6C77D"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              </svg>
            </div>
            <div className="cw-choreo-caption">
              <strong>Interval</strong>
              <span>{effect.targetName ? `${effect.targetName} skipped` : 'Next player skipped'}</span>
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
            <div className="cw-crossover-banner" aria-hidden="true">
              <span className="cw-crossover-from">{effect.fromRoster ?? 'Telugu'}</span>
              <svg width="34" height="20" viewBox="0 0 34 20" fill="none">
                <path d="M2 6 H30 M24 1 L30 6 L24 11" stroke="#E6C77D" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M32 14 H4 M10 9 L4 14 L10 19" stroke="#F8F7F4" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="cw-crossover-to">{effect.toRoster ?? 'Tamil'}</span>
            </div>
            <div className="cw-choreo-caption">
              <strong>Crossover</strong>
              <span>
                {effect.newCenterCard
                  ? `${effect.toRoster ?? 'Cross-industry'} · ${effect.newCenterCard.name}`
                  : 'Industry shift'}
              </span>
            </div>
          </>
        );

      case 'reboot': {
        const swapCount = Math.max(0, Math.min(3, effect.exchangedCount ?? 0));
        return (
          <>
            <div className="cw-reboot-ring" aria-hidden="true">
              <svg width="96" height="96" viewBox="0 0 96 96" fill="none">
                <path
                  d="M48 14 A34 34 0 1 1 20 66"
                  stroke="#F8F7F4"
                  strokeWidth="5"
                  strokeLinecap="round"
                />
                <path
                  d="M36 8 L49 14 L42 26"
                  stroke="#E6C77D"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="48" cy="48" r="10" stroke="rgba(230,199,125,0.6)" strokeWidth="2" strokeDasharray="4 4" />
              </svg>
            </div>
            {swapCount > 0 && (
              <div className="cw-reboot-card-strip" aria-hidden="true">
                {Array.from({ length: swapCount }).map((_, idx) => (
                  <div className="cw-reboot-mini" key={idx}>
                    <img src="/assets/card-back.png" alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  </div>
                ))}
              </div>
            )}
            <div className="cw-choreo-caption">
              <strong>Reboot</strong>
              <span>
                {effect.exchangedCount !== undefined
                  ? `${effect.actorName} exchanged ${swapCount} card${swapCount === 1 ? '' : 's'}`
                  : `${effect.actorName} selecting cards…`}
              </span>
            </div>
          </>
        );
      }

      case 'double':
        return (
          <>
            <div className="cw-double-frames" aria-hidden="true">
              <div className="cw-double-frame f1">1</div>
              <div className="cw-double-frame f2">2</div>
              <span className="cw-double-emblem">2×</span>
            </div>
            <div className="cw-choreo-caption">
              <strong>Double Take</strong>
              <span>2 consecutive valid movie connections</span>
            </div>
          </>
        );

      case 'climax':
        return (
          <>
            <div className="cw-climax-clock" aria-hidden="true">
              <svg width="118" height="126" viewBox="0 0 118 126" fill="none">
                <rect x="47" y="4" width="24" height="8" rx="3" fill="#F8F7F4" />
                <line x1="59" y1="12" x2="59" y2="20" stroke="#F8F7F4" strokeWidth="4" />
                <circle cx="59" cy="68" r="46" stroke="#2A2B31" strokeWidth="6" fill="rgba(17,18,22,0.9)" />
                <circle
                  className="cw-climax-sweep"
                  cx="59"
                  cy="68"
                  r="46"
                  stroke="#DF7B7B"
                  strokeWidth="6"
                  strokeLinecap="round"
                  transform="rotate(-90 59 68)"
                />
                <text x="59" y="64" textAnchor="middle" fill="#9B9CA5" fontSize="11" fontFamily="JetBrains Mono, monospace">
                  {effect.oldTimerSeconds ? `${effect.oldTimerSeconds}s` : 'FULL'}
                </text>
                <text x="59" y="84" textAnchor="middle" fill="#F8F7F4" fontSize="18" fontFamily="JetBrains Mono, monospace" fontWeight="700">
                  {effect.newTimerSeconds ? `${effect.newTimerSeconds}s` : '½'}
                </text>
              </svg>
            </div>
            <div className="cw-choreo-caption">
              <strong>Climax</strong>
              <span>
                {effect.targetName ? `${effect.targetName}'s timer ` : 'Next timer '}
                {effect.oldTimerSeconds && effect.newTimerSeconds
                  ? `${effect.oldTimerSeconds}s → ${effect.newTimerSeconds}s`
                  : 'halved'}
              </span>
            </div>
          </>
        );

      case 'twist': {
        const toCcw = effect.newDirection === -1;
        return (
          <>
            <div className="cw-twist-orbit" aria-hidden="true">
              <svg
                className={`cw-twist-ring-svg ${toCcw ? 'to-ccw' : ''}`}
                width="206"
                height="206"
                viewBox="0 0 206 206"
                fill="none"
              >
                <path d="M103 18 A85 85 0 0 1 188 103" stroke="#F8F7F4" strokeWidth="4" strokeLinecap="round" />
                <path d="M178 93 L188 104 L196 91" stroke="#E6C77D" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M103 188 A85 85 0 0 1 18 103" stroke="#F8F7F4" strokeWidth="4" strokeLinecap="round" />
                <path d="M28 113 L18 102 L10 115" stroke="#E6C77D" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span
                style={{
                  position: 'absolute',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 13,
                  fontWeight: 700,
                  letterSpacing: '0.16em',
                  color: '#E6C77D',
                }}
              >
                {toCcw ? 'CCW' : 'CW'}
              </span>
            </div>
            <div className="cw-choreo-caption">
              <strong>Plot Twist</strong>
              <span>Order reversed · {toCcw ? 'Counter-clockwise' : 'Clockwise'}</span>
            </div>
          </>
        );
      }
    }
  };

  return (
    <div
      key={effect.eventId}
      className="cw-choreo-layer"
      aria-live="polite"
      data-power={effect.power}
    >
      <div className={`cw-choreo-scrim ${effect.power === 'interval' ? 'is-interval' : ''}`} />
      <div className="cw-choreo-stage">
        {effect.card && (
          <div className={`cw-fly-card ${fromOpponent ? 'from-opponent' : ''}`} aria-hidden="true">
            <CineCard card={effect.card} />
          </div>
        )}
        {renderChoreography()}
      </div>
    </div>
  );
};
