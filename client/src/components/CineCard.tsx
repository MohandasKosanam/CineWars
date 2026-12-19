import React from 'react';
import { CATEGORY_LABELS, type CardDefinition, type SpecialPower } from '../types';

/**
 * Distinct, crisp, minimalist inline SVG iconography for all 8 special-card powers.
 * Designed specifically to remain unmistakable even at small mobile/hand card sizes (48px–96px):
 * - Director's Cut: hinged diagonal-striped clapperboard (NO longer resembles pause bars!)
 * - Interval: bold dual pause bars with subtle skip curve
 */
const SpecialPowerIcon: React.FC<{ power: SpecialPower }> = ({ power }) => {
  switch (power) {
    case 'cut':
      return (
        <svg viewBox="0 0 64 64" width="66%" height="66%" fill="none" aria-hidden="true">
          <g transform="rotate(-14 12 24)">
            <rect x="8" y="13" width="48" height="11" rx="2" fill="#F8F7F4" stroke="#08090C" strokeWidth="1.8" />
            <polygon points="16,13 24,13 19,24 11,24" fill="#08090C" />
            <polygon points="30,13 38,13 33,24 25,24" fill="#08090C" />
            <polygon points="44,13 52,13 47,24 39,24" fill="#08090C" />
          </g>
          <rect x="8" y="27" width="48" height="27" rx="3.5" fill="#18191E" stroke="#F8F7F4" strokeWidth="2.6" />
          <line x1="8" y1="35" x2="56" y2="35" stroke="#E6C77D" strokeWidth="2" />
          <circle cx="13" cy="25" r="2.6" fill="#E6C77D" />
          <line x1="16" y1="44" x2="48" y2="44" stroke="rgba(248,247,244,0.62)" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    case 'interval':
      return (
        <svg viewBox="0 0 64 64" width="62%" height="62%" fill="none" aria-hidden="true">
          <rect x="15" y="12" width="12" height="32" rx="3.5" fill="#F8F7F4" />
          <rect x="37" y="12" width="12" height="32" rx="3.5" fill="#F8F7F4" />
          <path d="M10 53 C22 44, 42 44, 52 53" stroke="#E6C77D" strokeWidth="3" strokeLinecap="round" />
          <path d="M47 47 L54 53.5 L45 55" stroke="#E6C77D" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'flashback':
      return (
        <svg viewBox="0 0 64 64" width="62%" height="62%" fill="none" aria-hidden="true">
          <path d="M31 15 L14 32 L31 49" stroke="#F8F7F4" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M51 15 L34 32 L51 49" stroke="#E6C77D" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'crossover':
      return (
        <svg viewBox="0 0 64 64" width="64%" height="64%" fill="none" aria-hidden="true">
          <path d="M12 22 H50 M40 13 L50 22 L40 31" stroke="#E6C77D" strokeWidth="4.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M52 42 H14 M24 33 L14 42 L24 51" stroke="#F8F7F4" strokeWidth="4.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'reboot':
      return (
        <svg viewBox="0 0 64 64" width="62%" height="62%" fill="none" aria-hidden="true">
          <path d="M32 11 A21 21 0 1 1 14 42" stroke="#F8F7F4" strokeWidth="4.8" strokeLinecap="round" />
          <path d="M23 7 L33 11 L28 21" stroke="#E6C77D" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="32" cy="32" r="5" fill="#E6C77D" />
        </svg>
      );
    case 'double':
      return (
        <svg viewBox="0 0 64 64" width="68%" height="68%" fill="none" aria-hidden="true">
          <rect x="9" y="13" width="26" height="34" rx="4" stroke="rgba(248,247,244,0.55)" strokeWidth="2.8" fill="rgba(17,18,22,0.7)" />
          <rect x="29" y="17" width="26" height="34" rx="4" stroke="#E6C77D" strokeWidth="2.8" fill="rgba(17,18,22,0.9)" />
          <text x="32" y="39" textAnchor="middle" fill="#F8F7F4" fontFamily="Outfit, sans-serif" fontWeight="700" fontSize="22">
            2×
          </text>
        </svg>
      );
    case 'climax':
      return (
        <svg viewBox="0 0 64 64" width="64%" height="64%" fill="none" aria-hidden="true">
          <rect x="25" y="6" width="14" height="5" rx="2" fill="#F8F7F4" />
          <circle cx="32" cy="36" r="20" stroke="rgba(248,247,244,0.28)" strokeWidth="4.5" />
          <path d="M32 16 A20 20 0 0 1 32 56" stroke="#DF7B7B" strokeWidth="4.8" strokeLinecap="round" />
          <text x="32" y="42" textAnchor="middle" fill="#F8F7F4" fontFamily="JetBrains Mono, monospace" fontWeight="700" fontSize="16">
            ½
          </text>
        </svg>
      );
    case 'twist':
      return (
        <svg viewBox="0 0 64 64" width="64%" height="64%" fill="none" aria-hidden="true">
          <path d="M32 11 A21 21 0 0 1 53 32" stroke="#F8F7F4" strokeWidth="4.5" strokeLinecap="round" />
          <path d="M47 25 L53 33 L59 25" stroke="#E6C77D" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M32 53 A21 21 0 0 1 11 32" stroke="#F8F7F4" strokeWidth="4.5" strokeLinecap="round" />
          <path d="M5 39 L11 31 L17 39" stroke="#E6C77D" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
};

interface CineCardProps {
  card?: CardDefinition;
  back?: boolean;
  selected?: boolean;
  disabled?: boolean;
  effect?: SpecialPower | null;
  lazy?: boolean;
  className?: string;
  override?: {
    portrait?: string;
    focusX?: number;
    focusY?: number;
    zoom?: number;
  };
}

/**
 * Reusable data-driven 5:7 CineWars Card Component.
 * - Universal card back uses the exact approved minimalist CineWars starfield image.
 *   Every single one of the 200 cards shares the EXACT same identical back.
 * - Card fronts preserve frozen IDs, names, categories, real celebrity portraits,
 *   color-independent category labels, distinct special-power SVGs, and legible contrast.
 */
export const CineCard: React.FC<CineCardProps> = ({
  card,
  back = false,
  selected = false,
  disabled = false,
  effect = null,
  lazy = false,
  className = '',
  override,
}) => {
  if (back || !card) {
    return (
      <article
        className={`cw-card is-back ${selected ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''} ${className}`}
        aria-label="CineWars card back"
      >
        <img
          src="/assets/card-back.png"
          alt=""
          className="cw-card-back-img"
          draggable={false}
          decoding="async"
        />
      </article>
    );
  }

  const nameClass =
    card.name.length > 22
      ? 'is-very-long'
      : card.name.length > 15
        ? 'is-long'
        : '';

  const fxClass = effect ? `fx-${effect}` : '';
  const fx = override?.focusX ?? card.focusX ?? 50;
  const fy = override?.focusY ?? card.focusY ?? 35;
  const fz = override?.zoom ?? card.zoom ?? 1;

  return (
    <article
      className={`cw-card ${card.category} ${selected ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''} ${fxClass} ${className}`}
      aria-label={`${card.name}, ${CATEGORY_LABELS[card.category]}, card ${card.id}`}
    >
      {card.type === 'celebrity' ? (
        <div className="cw-card-portrait">
          <img
            src={override?.portrait || card.portrait}
            alt={card.name}
            loading={lazy ? 'lazy' : 'eager'}
            decoding="async"
            draggable={false}
            style={
              {
                '--fx': `${fx}%`,
                '--fy': `${fy}%`,
                '--fz': String(fz),
              } as React.CSSProperties
            }
          />
        </div>
      ) : (
        <div className="cw-special-bg" data-power={card.power}>
          <div className="cw-special-center">
            {card.power ? (
              <SpecialPowerIcon power={card.power} />
            ) : (
              <span className="cw-special-glyph" aria-hidden="true">✦</span>
            )}
          </div>
        </div>
      )}

      <div className="cw-card-top">
        <span className="cw-card-brand">CineWars</span>
        <span className="cw-card-id">{card.id}</span>
      </div>

      <div className="cw-card-legend">
        <div className="cw-card-tag-row">
          <span className="cw-card-category">{CATEGORY_LABELS[card.category]}</span>
          {card.roster && <span className="cw-card-roster">{card.roster}</span>}
        </div>
        <strong className={`cw-card-name ${nameClass}`}>{card.name}</strong>
        {card.type === 'special' && card.instruction ? (
          <span className="cw-card-instruction">{card.instruction}</span>
        ) : (
          <span className="cw-card-bar" aria-hidden="true" />
        )}
      </div>

      <div className="cw-card-hairline" aria-hidden="true" />
    </article>
  );
};
