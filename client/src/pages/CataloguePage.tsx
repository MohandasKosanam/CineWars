import React, { useMemo, useState } from 'react';
import { ArrowLeft, RotateCw, Search } from 'lucide-react';
import { CATEGORY_LABELS, type CardCategory, type CardDefinition, type SpecialPower } from '../types';
import { CineCard } from '../components/CineCard';
import { Starfield } from '../components/Starfield';
import { Wordmark } from '../components/Wordmark';

interface CataloguePageProps {
  cards: CardDefinition[];
  onBack: () => void;
}

const FILTERS: Array<{ id: 'all' | CardCategory; label: string }> = [
  { id: 'all', label: 'All (200)' },
  { id: 'actor', label: 'Actors (55)' },
  { id: 'heroine', label: 'Heroines (40)' },
  { id: 'director', label: 'Directors (30)' },
  { id: 'music', label: 'Music (15)' },
  { id: 'comedian', label: 'Comedians (20)' },
  { id: 'support', label: 'Support / Villain (15)' },
  { id: 'special', label: 'Special (25)' },
];

export const CataloguePage: React.FC<CataloguePageProps> = ({ cards, onBack }) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | CardCategory>('all');
  const [roster, setRoster] = useState<'all' | 'Telugu' | 'Tamil'>('all');
  const [showBack, setShowBack] = useState(false);
  const [previewPower, setPreviewPower] = useState<{ id: string; power: SpecialPower } | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards.filter((c) => {
      if (category !== 'all' && c.category !== category) return false;
      if (roster !== 'all' && c.roster !== roster) return false;
      if (q) {
        return (
          c.name.toLowerCase().includes(q) ||
          c.id.includes(q) ||
          (c.instruction?.toLowerCase().includes(q) ?? false)
        );
      }
      return true;
    });
  }, [cards, query, category, roster]);

  const handleCardClick = (c: CardDefinition) => {
    if (c.type === 'special' && c.power) {
      setPreviewPower({ id: c.id, power: c.power });
      setTimeout(() => setPreviewPower(null), 900);
    }
  };

  return (
    <div style={{ position: 'relative', minHeight: '100dvh' }}>
      <Starfield subtle />
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          background: 'rgba(8, 9, 12, 0.9)',
          backdropFilter: 'blur(8px)',
          borderBottom: '1px solid var(--border-subtle)',
          padding: '16px max(20px, calc((100vw - 1240px) / 2))',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <button className="btn btn-ghost btn-sm" onClick={onBack}>
            <ArrowLeft size={15} />
            Back
          </button>
          <Wordmark size={18} />
        </div>
        <button
          className={`btn btn-sm ${showBack ? 'btn-primary' : 'btn-secondary'}`}
          style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
          onClick={() => setShowBack((v) => !v)}
        >
          <RotateCw size={14} />
          {showBack ? 'Show Fronts' : (
            <>
              <span className="hide-mobile">Preview Universal </span>
              {showBack ? '' : 'Back'}
            </>
          )}
        </button>
      </header>

      <main style={{ position: 'relative', zIndex: 2, maxWidth: 1240, margin: '0 auto', padding: '32px 20px 64px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, marginBottom: 22 }}>
          <div>
            <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(28px, 4vw, 40px)', fontWeight: 700, letterSpacing: '-0.03em' }}>
              Card Collection
            </h1>
            <p style={{ color: 'var(--text-secondary)', marginTop: 4 }}>
              Master Deck V2 · Showing {filtered.length} of {cards.length} cards
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ position: 'relative', minWidth: 220 }}>
              <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-tertiary)' }} />
              <input
                className="input"
                style={{ paddingLeft: 34 }}
                placeholder="Search name or ID..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <select
              className="select"
              style={{ width: 130 }}
              value={roster}
              onChange={(e) => setRoster(e.target.value as 'all' | 'Telugu' | 'Tamil')}
              aria-label="Filter by industry"
            >
              <option value="all">Both</option>
              <option value="Telugu">Telugu</option>
              <option value="Tamil">Tamil</option>
            </select>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 22 }}>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              className={`btn btn-sm ${category === f.id ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setCategory(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
            gap: 16,
          }}
        >
          {filtered.map((card) => (
            <button
              key={card.id}
              onClick={() => handleCardClick(card)}
              style={{ padding: 0, textAlign: 'left', borderRadius: '5.5%' }}
              title={card.type === 'special' ? 'Click to preview animation' : `${card.id} — ${card.name} (${CATEGORY_LABELS[card.category]})`}
            >
              <CineCard
                card={card}
                back={showBack}
                lazy
                effect={previewPower?.id === card.id ? previewPower.power : null}
              />
            </button>
          ))}
        </div>
      </main>
    </div>
  );
};
