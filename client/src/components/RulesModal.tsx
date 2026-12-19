import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { motion } from 'framer-motion';

interface RulesModalProps {
  onClose: () => void;
}

const POWERS = [
  { name: "Director's Cut", count: '3', desc: 'Choose a new eligible center celebrity.' },
  { name: 'Interval', count: '4', desc: "Skip the next player's turn." },
  { name: 'Flashback', count: '3', desc: 'Restore the previous center celebrity.' },
  { name: 'Crossover', count: '3', desc: 'Random center celebrity from the other industry (Telugu ↔ Tamil).' },
  { name: 'Reboot', count: '3', desc: 'Exchange up to 3 celebrity cards with the draw deck.' },
  { name: 'Double Take', count: '3', desc: 'Play two consecutive valid celebrity connections.' },
  { name: 'Climax', count: '2', desc: "Halve the next player's turn timer." },
  { name: 'Plot Twist', count: '4', desc: 'Reverse the direction of play.' },
];

export const RulesModal: React.FC<RulesModalProps> = ({ onClose }) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    // Capture original trigger element to restore focus cleanly on dismissal
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Focus the persistent close button immediately for keyboard-only users
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && panelRef.current) {
        const focusables = panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || !panelRef.current.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !panelRef.current.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    // Capture phase ensures Escape dismisses dialog reliably even after scrolling or focus moves
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = prevOverflow;
      openerRef.current?.focus();
    };
  }, []);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rules-title"
      onClick={onClose}
    >
      <motion.div
        ref={panelRef}
        className="modal-panel wide"
        initial={{ opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10 }}
        transition={{ duration: 0.22 }}
        onClick={(e) => e.stopPropagation()}
        style={{
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          padding: 0,
        }}
      >
        {/* Persistent sticky header — Close X stays visible even when scrolled to bottom */}
        <div
          className="modal-head"
          style={{
            flexShrink: 0,
            marginBottom: 0,
            padding: '20px 24px 16px',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-secondary)',
          }}
        >
          <h2 id="rules-title">How to Play</h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Close rules"
          >
            <X size={16} />
          </button>
        </div>

        {/* Independently scrollable content body */}
        <div
          style={{
            overflowY: 'auto',
            flex: 1,
            padding: '20px 24px 24px',
            display: 'flex',
            flexDirection: 'column',
            gap: 22,
          }}
        >
          <section>
            <h3 style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--text-secondary)', marginBottom: 8 }}>
              Objective
            </h3>
            <p style={{ color: 'var(--text-primary)', lineHeight: 1.6 }}>
              Empty your hand first. Play a celebrity card from your hand that shares a Telugu movie (or approved Telugu-dubbed Tamil movie, 1997–2026) with the center celebrity. Every card played validly becomes the new center celebrity.
            </p>
          </section>

          <section>
            <h3 style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--text-secondary)', marginBottom: 8 }}>
              Challenges & Penalties
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <div className="notice">
                <strong style={{ color: 'var(--text-primary)', display: 'block', marginBottom: 4 }}>Incorrect submission</strong>
                The submitting player draws <strong style={{ color: 'var(--status-danger)' }}>2 cards</strong> from the deck.
              </div>
              <div className="notice">
                <strong style={{ color: 'var(--text-primary)', display: 'block', marginBottom: 4 }}>Valid challenged submission</strong>
                Every other player draws <strong style={{ color: 'var(--star-gold)' }}>1 card</strong> from the deck.
              </div>
            </div>
            <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 8 }}>
              If a movie is missing or unverified in the database, it is never auto-rejected. Players vote manually to accept or reject.
            </p>
          </section>

          <section>
            <h3 style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--text-secondary)', marginBottom: 10 }}>
              25 Special Cards (8 Powers)
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 8 }}>
              {POWERS.map((p) => (
                <div
                  key={p.name}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-primary)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{p.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{p.desc}</div>
                  </div>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: '#C6C7D0' }}>
                    ×{p.count}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section>
            <h3 style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--text-secondary)', marginBottom: 6 }}>
              Master Deck V2 (200 Cards) & Provisional Defaults
            </h3>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              55 Actors · 40 Heroines · 30 Directors · 15 Music Directors · 20 Comedians · 15 Supporting / Villains · 25 Special Cards
            </p>
            <p style={{ fontSize: 11.5, color: '#B4B5BE', marginTop: 6 }}>
              Room size (2–6), starting hand (5/7/10), turn timer (30–90s), timeout penalty (+1 card & pass), challenge window (10–20s), and manual majority vote (tie = inconclusive) are provisional defaults pending founder lock.
            </p>
          </section>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
              Done Reading
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
