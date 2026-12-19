import React, { useMemo, useState } from 'react';
import { ArrowLeft, Download, Save, Upload } from 'lucide-react';
import type { CardDefinition } from '../types';
import { CineCard } from '../components/CineCard';
import { Starfield } from '../components/Starfield';
import { Wordmark } from '../components/Wordmark';

interface PortraitStudioPageProps {
  cards: CardDefinition[];
  onCardUpdated: (updated: CardDefinition) => void;
  onBack: () => void;
}

/**
 * Developer Portrait Replacement Studio.
 * Lets developers swap any of the 175 celebrity portraits and tune focus/zoom
 * without modifying card IDs, names, categories, or game logic.
 */
export const PortraitStudioPage: React.FC<PortraitStudioPageProps> = ({
  cards,
  onCardUpdated,
  onBack,
}) => {
  const celebrities = useMemo(() => cards.filter((c) => c.type === 'celebrity'), [cards]);
  const [selectedId, setSelectedId] = useState(celebrities[0]?.id ?? '001');
  const [search, setSearch] = useState('');
  const [focusX, setFocusX] = useState(50);
  const [focusY, setFocusY] = useState(35);
  const [zoom, setZoom] = useState(1);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const selected = celebrities.find((c) => c.id === selectedId) ?? celebrities[0];

  const selectCard = (c: CardDefinition) => {
    setSelectedId(c.id);
    setFocusX(c.focusX ?? 50);
    setFocusY(c.focusY ?? 35);
    setZoom(c.zoom ?? 1);
    setPreviewDataUrl(null);
    setStatus(null);
  };

  const filteredList = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return celebrities;
    return celebrities.filter((c) => c.name.toLowerCase().includes(q) || c.id.includes(q));
  }, [celebrities, search]);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setStatus('Please select a JPEG, PNG, or WebP image.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setPreviewDataUrl(String(reader.result));
      setStatus(`Loaded ${file.name} — adjust framing and click Save.`);
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    if (!selected) return;
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch(`/api/cards/${selected.id}/portrait`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          focusX,
          focusY,
          zoom,
          ...(previewDataUrl ? { portraitDataUrl: previewDataUrl } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setStatus(data.error ?? 'Could not save portrait override.');
      } else {
        onCardUpdated(data.card as CardDefinition);
        setPreviewDataUrl(null);
        setStatus(`Saved portrait settings for ${selected.id} — ${selected.name}.`);
      }
    } catch {
      setStatus('Network error while saving portrait override.');
    }
    setSaving(false);
  };

  const exportJson = () => {
    if (!selected) return;
    const payload = {
      [selected.id]: {
        focusX,
        focusY,
        zoom,
        portrait: selected.portrait,
        source: selected.source,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `portrait_override_${selected.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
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
          borderBottom: '1px solid var(--border-subtle)',
          padding: '16px max(20px, calc((100vw - 1180px) / 2))',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <button className="btn btn-ghost btn-sm" onClick={onBack}>
            <ArrowLeft size={15} />
            Back
          </button>
          <Wordmark size={18} />
        </div>
        <span className="arena-pill">Developer Portrait Studio</span>
      </header>

      <main
        style={{
          position: 'relative',
          zIndex: 2,
          maxWidth: 1180,
          margin: '0 auto',
          padding: '28px 20px 60px',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
          gap: 28,
          alignItems: 'start',
        }}
      >
        {/* Left: Selector */}
        <div
          style={{
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-secondary)',
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            maxHeight: '72dvh',
          }}
        >
          <input
            className="input"
            placeholder="Filter 175 celebrities..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {filteredList.map((c) => (
              <button
                key={c.id}
                onClick={() => selectCard(c)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-sm)',
                  textAlign: 'left',
                  background: c.id === selected?.id ? 'var(--bg-elevated)' : 'transparent',
                  border: `1px solid ${c.id === selected?.id ? 'var(--border-strong)' : 'transparent'}`,
                  fontSize: 13,
                }}
              >
                <span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-tertiary)', marginRight: 8 }}>
                    {c.id}
                  </span>
                  {c.name}
                </span>
                <span style={{ fontSize: 10.5, color: 'var(--text-tertiary)' }}>{c.roster}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Center: Live Card Preview */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
          <div style={{ width: 'min(100%, 280px)' }}>
            {selected && (
              <CineCard
                card={selected}
                override={{
                  portrait: previewDataUrl ?? undefined,
                  focusX,
                  focusY,
                  zoom,
                }}
              />
            )}
          </div>
          {selected?.source && (
            <a
              href={selected.source}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: 11.5, color: 'var(--text-secondary)', textDecoration: 'underline' }}
            >
              Source metadata (verify commercial rights before release)
            </a>
          )}
        </div>

        {/* Right: Controls */}
        <div
          style={{
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-secondary)',
            padding: 22,
            display: 'flex',
            flexDirection: 'column',
            gap: 18,
          }}
        >
          <div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--text-tertiary)' }}>
              CARD {selected?.id}
            </div>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 700, marginTop: 2 }}>
              {selected?.name}
            </h2>
          </div>

          <label className="btn btn-secondary" style={{ cursor: 'pointer', width: '100%' }}>
            <Upload size={15} />
            Replace Portrait Image
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleFile} hidden />
          </label>

          <div className="field">
            <label>Horizontal Focus — {focusX}%</label>
            <input type="range" min={0} max={100} value={focusX} onChange={(e) => setFocusX(Number(e.target.value))} style={{ accentColor: '#F8F7F4' }} />
          </div>
          <div className="field">
            <label>Vertical Focus — {focusY}%</label>
            <input type="range" min={0} max={100} value={focusY} onChange={(e) => setFocusY(Number(e.target.value))} style={{ accentColor: '#F8F7F4' }} />
          </div>
          <div className="field">
            <label>Zoom — {zoom.toFixed(2)}×</label>
            <input type="range" min={0.9} max={2.0} step={0.02} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} style={{ accentColor: '#F8F7F4' }} />
          </div>

          {status && <div className="notice">{status}</div>}

          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn btn-primary" style={{ flex: 1 }} onClick={handleSave} disabled={saving}>
              <Save size={15} />
              {saving ? 'Saving...' : 'Save'}
            </button>
            <button className="btn btn-secondary" onClick={exportJson} title="Export JSON override">
              <Download size={15} />
              JSON
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};
