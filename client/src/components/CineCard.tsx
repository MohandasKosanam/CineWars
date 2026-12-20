import React from 'react';
import { CATEGORY_LABELS, type CardDefinition, type SpecialPower } from '../types';

export const SPECIAL_POWER_META: Record<
  SpecialPower,
  { accent: string; panel: string; label: string }
> = {
  cut: { accent: '#E7C77D', panel: '#221D15', label: "Director's Cut" },
  interval: { accent: '#8ED6F1', panel: '#131F25', label: 'Interval' },
  flashback: { accent: '#C6B4FF', panel: '#1F1A2C', label: 'Flashback' },
  crossover: { accent: '#74DABD', panel: '#122320', label: 'Crossover' },
  reboot: { accent: '#A4E3A0', panel: '#15251A', label: 'Reboot' },
  double: { accent: '#F4BA83', panel: '#261C14', label: 'Double Take' },
  climax: { accent: '#F6A2A9', panel: '#2B191C', label: 'Climax' },
  twist: { accent: '#B7C4FF', panel: '#191E32', label: 'Plot Twist' },
};

/**
 * CW-005 Special Card Vector Artwork (200×280 logical card proportion, symbol ~52% width).
 * Exact reproduction of the CineWars Special Cards Design & Motion Bible (20 Dec 2026):
 * - NO recurring circular icon ring; each power sits inside a clean viewfinder panel
 *   with corner L-brackets, unique accent tint, and unmistakable cinematic vector paths.
 */
export const SpecialPowerIcon: React.FC<{ power: SpecialPower; className?: string }> = ({
  power,
  className,
}) => {
  switch (power) {
    case 'cut':
      return (
        <svg viewBox="0 0 120 112" className={className} fill="none" aria-hidden="true">
          {/* Hinged angled top clapper stick with diagonal stripes */}
          <g transform="rotate(-14 14 46)">
            <rect x="12" y="21" width="94" height="19" rx="3" fill="#E7C77D" />
            <path d="M29 21 L40 21 L31 40 L20 40 Z" fill="#221D15" />
            <path d="M53 21 L64 21 L55 40 L44 40 Z" fill="#221D15" />
            <path d="M77 21 L88 21 L79 40 L68 40 Z" fill="#221D15" />
          </g>
          {/* Rounded white slate board body */}
          <rect
            x="14"
            y="49"
            width="94"
            height="49"
            rx="7"
            fill="#14110C"
            stroke="#F8F7F4"
            strokeWidth="4.8"
          />
          {/* Inner upper slate rule */}
          <line x1="15" y1="64" x2="107" y2="64" stroke="#F8F7F4" strokeWidth="3.6" />
          {/* Gold accent rule inside slate */}
          <line
            x1="31"
            y1="81"
            x2="91"
            y2="81"
            stroke="#E7C77D"
            strokeWidth="4.4"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'interval':
      return (
        <svg viewBox="0 0 120 96" className={className} fill="none" aria-hidden="true">
          {/* Bold twin white pause bars */}
          <rect x="14" y="16" width="21" height="64" rx="5.5" fill="#F8F7F4" />
          <rect x="44" y="16" width="21" height="64" rx="5.5" fill="#F8F7F4" />
          {/* Cyan skip-to-bar arrow */}
          <path
            d="M75 48 H101"
            stroke="#8ED6F1"
            strokeWidth="5.2"
            strokeLinecap="round"
          />
          <path
            d="M90 36 L102 48 L90 60"
            stroke="#8ED6F1"
            strokeWidth="5.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <line
            x1="108"
            y1="26"
            x2="108"
            y2="70"
            stroke="#8ED6F1"
            strokeWidth="5.2"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'flashback':
      return (
        <svg viewBox="0 0 120 100" className={className} fill="none" aria-hidden="true">
          {/* Left primary white chevron */}
          <path
            d="M54 17 L21 47 L54 77"
            stroke="#F8F7F4"
            strokeWidth="8.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Right trailing lavender chevron */}
          <path
            d="M92 17 L59 47 L92 77"
            stroke="#C6B4FF"
            strokeWidth="8.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Minimal horizontal rewind underline */}
          <line
            x1="20"
            y1="88"
            x2="68"
            y2="88"
            stroke="#C6B4FF"
            strokeWidth="3.6"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'crossover':
      return (
        <svg viewBox="0 0 120 108" className={className} fill="none" aria-hidden="true">
          <text
            x="16"
            y="24"
            fill="#F8F7F4"
            fontFamily="Outfit, Inter, sans-serif"
            fontWeight="700"
            fontSize="15.5"
            letterSpacing="0.06em"
          >
            TEL
          </text>
          {/* Upper Telugu -> Tamil mint arrow */}
          <path d="M18 42 H102" stroke="#74DABD" strokeWidth="5.6" strokeLinecap="round" />
          <path
            d="M91 31 L104 42 L91 53"
            stroke="#74DABD"
            strokeWidth="5.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Lower Tamil -> Telugu white arrow */}
          <path d="M102 68 H18" stroke="#F8F7F4" strokeWidth="5.6" strokeLinecap="round" />
          <path
            d="M29 57 L16 68 L29 79"
            stroke="#F8F7F4"
            strokeWidth="5.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <text
            x="104"
            y="99"
            textAnchor="end"
            fill="#74DABD"
            fontFamily="Outfit, Inter, sans-serif"
            fontWeight="700"
            fontSize="15.5"
            letterSpacing="0.06em"
          >
            TAM
          </text>
        </svg>
      );

    case 'reboot':
      return (
        <svg viewBox="0 0 120 112" className={className} fill="none" aria-hidden="true">
          {/* Circular green reset arc arrow */}
          <path
            d="M92 34 A39 39 0 1 0 92 78"
            stroke="#A4E3A0"
            strokeWidth="5.4"
            strokeLinecap="round"
          />
          <path
            d="M79 81 L93 78 L90 92"
            stroke="#A4E3A0"
            strokeWidth="5.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Two overlapping vertical card outlines */}
          <rect
            x="38"
            y="36"
            width="28"
            height="40"
            rx="5"
            fill="#15251A"
            stroke="#F8F7F4"
            strokeWidth="3.6"
          />
          <rect
            x="55"
            y="32"
            width="28"
            height="40"
            rx="5"
            fill="#15251A"
            stroke="#A4E3A0"
            strokeWidth="3.6"
          />
        </svg>
      );

    case 'double':
      return (
        <svg viewBox="0 0 120 96" className={className} fill="none" aria-hidden="true">
          {/* Rear landscape cinematic frame */}
          <rect
            x="12"
            y="14"
            width="64"
            height="49"
            rx="6.5"
            fill="#261C14"
            stroke="#F8F7F4"
            strokeWidth="4.4"
          />
          {/* Front amber-framed panel with crisp 2× */}
          <rect
            x="40"
            y="31"
            width="68"
            height="50"
            rx="7"
            fill="#261C14"
            stroke="#F4BA83"
            strokeWidth="4.4"
          />
          <text
            x="74"
            y="65"
            textAnchor="middle"
            fill="#F8F7F4"
            fontFamily="Outfit, Inter, sans-serif"
            fontWeight="700"
            fontSize="29"
            letterSpacing="-0.03em"
          >
            2×
          </text>
        </svg>
      );

    case 'climax':
      return (
        <svg viewBox="0 0 120 118" className={className} fill="none" aria-hidden="true">
          {/* Minimal T-shaped stopwatch crown */}
          <line x1="47" y1="11" x2="73" y2="11" stroke="#F8F7F4" strokeWidth="5.2" strokeLinecap="round" />
          <line x1="60" y1="11" x2="60" y2="23" stroke="#F8F7F4" strokeWidth="5.2" strokeLinecap="round" />
          {/* Right white semicircle */}
          <path
            d="M60 23 A40 40 0 0 1 60 103"
            stroke="#F8F7F4"
            strokeWidth="6.2"
            strokeLinecap="round"
          />
          {/* Left crimson-rose compressed half semicircle */}
          <path
            d="M60 103 A40 40 0 0 1 60 23"
            stroke="#F6A2A9"
            strokeWidth="6.2"
            strokeLinecap="round"
          />
          <text
            x="60"
            y="74"
            textAnchor="middle"
            fill="#F8F7F4"
            fontFamily="Outfit, JetBrains Mono, sans-serif"
            fontWeight="700"
            fontSize="33"
          >
            ½
          </text>
        </svg>
      );

    case 'twist':
      return (
        <svg viewBox="0 0 120 112" className={className} fill="none" aria-hidden="true">
          {/* Top white clockwise arc arrow */}
          <path
            d="M27 49 A35 35 0 0 1 88 38"
            stroke="#F8F7F4"
            strokeWidth="5.6"
            strokeLinecap="round"
          />
          <path
            d="M78 39 L90 40 L87 28"
            stroke="#F8F7F4"
            strokeWidth="5.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Bottom periwinkle CCW arc arrow */}
          <path
            d="M93 63 A35 35 0 0 1 32 74"
            stroke="#B7C4FF"
            strokeWidth="5.6"
            strokeLinecap="round"
          />
          <path
            d="M42 73 L30 72 L33 84"
            stroke="#B7C4FF"
            strokeWidth="5.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Stacked CW / CCW labels */}
          <text
            x="60"
            y="52"
            textAnchor="middle"
            fill="#F8F7F4"
            fontFamily="Outfit, JetBrains Mono, sans-serif"
            fontWeight="700"
            fontSize="13.5"
            letterSpacing="0.06em"
          >
            CW
          </text>
          <text
            x="60"
            y="69"
            textAnchor="middle"
            fill="#B7C4FF"
            fontFamily="Outfit, JetBrains Mono, sans-serif"
            fontWeight="700"
            fontSize="13.5"
            letterSpacing="0.06em"
          >
            CCW
          </text>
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
 * - All 175 celebrity cards preserve frozen IDs, names, categories, and portraits.
 * - All 25 special cards (IDs 176–200) implement the CW-005 Design & Motion Bible:
 *   viewfinder panel, corner brackets, accent divider, and original vector motifs.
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
        <picture>
          <source srcSet="/assets/card-back.webp" type="image/webp" />
          <img
            src="/assets/card-back.png"
            alt=""
            className="cw-card-back-img"
            draggable={false}
            decoding="async"
          />
        </picture>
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

  if (card.type === 'special' && card.power) {
    const meta = SPECIAL_POWER_META[card.power];
    const style = {
      '--accent': meta.accent,
      '--special-panel': meta.panel,
    } as React.CSSProperties;

    return (
      <article
        className={`cw-card special is-special-v5 ${selected ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''} ${fxClass} ${className}`}
        data-power={card.power}
        style={style}
        aria-label={`${card.name}, Special card, card ${card.id}${card.instruction ? `. ${card.instruction}` : ''}`}
      >
        <div className="cw-card-top">
          <span className="cw-card-brand">CineWars</span>
          <span className="cw-card-id">{card.id}</span>
        </div>

        <div className="cw-special-frame" data-power={card.power}>
          <span className="cw-corner tl" aria-hidden="true" />
          <span className="cw-corner tr" aria-hidden="true" />
          <span className="cw-corner bl" aria-hidden="true" />
          <span className="cw-corner br" aria-hidden="true" />
          <div className="cw-special-symbol-box">
            <SpecialPowerIcon power={card.power} className="cw-special-svg" />
          </div>
        </div>

        <div className="cw-special-rule" aria-hidden="true" />

        <div className="cw-special-legend">
          <span className="cw-special-eyebrow">SPECIAL</span>
          <strong className="cw-special-title">{card.name}</strong>
          {card.instruction && (
            <span className="cw-special-instruction">{card.instruction}</span>
          )}
        </div>

        <div className="cw-card-hairline" aria-hidden="true" />
      </article>
    );
  }

  return (
    <article
      className={`cw-card ${card.category} ${selected ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''} ${fxClass} ${className}`}
      aria-label={`${card.name}, ${CATEGORY_LABELS[card.category]}, card ${card.id}`}
    >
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
        <span className="cw-card-bar" aria-hidden="true" />
      </div>

      <div className="cw-card-hairline" aria-hidden="true" />
    </article>
  );
};
