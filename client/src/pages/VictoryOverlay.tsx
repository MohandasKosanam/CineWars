import React, { useState } from 'react';
import { RotateCcw, LogOut, Sparkles } from 'lucide-react';
import { motion } from 'framer-motion';
import type { PublicGameSnapshot } from '../types';
import { AvatarBadge } from '../components/AvatarBadge';
import { PartyModal } from '../components/PartyModal';
import { Starfield } from '../components/Starfield';

interface VictoryOverlayProps {
  snapshot: PublicGameSnapshot;
  serverTimeOffset: number;
  onRematch: () => void;
  onLeave: () => void;
  onSubmitManualParty: (prompt: string, kind: 'truth' | 'dare') => void;
  onRespondManualParty: (accept: boolean) => void;
  onRegenerateParty: () => void;
  onExpandPartyFilters: () => void;
  onMarkPartyDone: () => void;
  onPartyVote: (vote: 'confirm' | 'dispute') => void;
  onSkipParty: () => void;
}

function formatDuration(sec: number | null): string {
  if (!sec) return '—';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export const VictoryOverlay: React.FC<VictoryOverlayProps> = ({
  snapshot,
  serverTimeOffset,
  onRematch,
  onLeave,
  onSubmitManualParty,
  onRespondManualParty,
  onRegenerateParty,
  onExpandPartyFilters,
  onMarkPartyDone,
  onPartyVote,
  onSkipParty,
}) => {
  const winner = snapshot.players.find((p) => p.id === snapshot.winnerId);
  const [openBonus, setOpenBonus] = useState(false);
  const postOffer = snapshot.xclass?.postMatchPartyOffer ?? null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        background: 'var(--bg-primary)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        padding: 'max(18px, env(safe-area-inset-top)) max(20px, env(safe-area-inset-right)) max(18px, env(safe-area-inset-bottom)) max(20px, env(safe-area-inset-left))',
        overflowY: 'auto',
      }}
    >
      <Starfield />

      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        style={{
          position: 'relative',
          zIndex: 2,
          width: 'min(100%, 560px)',
          margin: 'auto 0',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 28,
          textAlign: 'center',
        }}
      >
        <div>
          <svg viewBox="0 0 24 24" width={28} height={28} style={{ color: 'var(--star-gold)', marginBottom: 14 }} aria-hidden="true">
            <path d="M12 1 L13.8 10.2 L23 12 L13.8 13.8 L12 23 L10.2 13.8 L1 12 L10.2 10.2 Z" fill="currentColor" />
          </svg>
          <div style={{ fontSize: 11.5, letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--text-tertiary)' }}>
            Match Complete
          </div>
          <h1
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 'clamp(34px, 7vw, 54px)',
              fontWeight: 700,
              letterSpacing: '-0.03em',
              marginTop: 8,
            }}
          >
            {winner ? winner.name : 'Game Over'}
          </h1>
          <p style={{ color: 'var(--text-secondary)', marginTop: 6, fontSize: 14 }}>
            {snapshot.turnNumber} turns · {formatDuration(snapshot.matchDurationSeconds)}
          </p>
        </div>

        {/* Rankings */}
        <div
          style={{
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            textAlign: 'left',
          }}
        >
          {snapshot.rankings.map((r) => (
            <div
              key={r.playerId}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '12px 16px',
                borderRadius: 'var(--radius-md)',
                border: `1px solid ${r.rank === 1 ? 'var(--text-primary)' : 'var(--border-subtle)'}`,
                background: r.rank === 1 ? 'var(--bg-elevated)' : 'var(--bg-secondary)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: r.rank === 1 ? 'var(--star-gold)' : 'var(--text-tertiary)', width: 18 }}>
                  {r.rank}
                </span>
                <AvatarBadge avatar={r.avatar} size={32} active={r.rank === 1} />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{r.name}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    {r.stats.validSubmissions} valid · {r.stats.specialsPlayed} specials · {r.stats.penaltiesReceived} penalties
                  </div>
                </div>
              </div>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                {r.cardCount} left
              </span>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          {postOffer && (
            <button className="btn btn-secondary btn-lg" onClick={() => setOpenBonus(true)}>
              <Sparkles size={16} color="#E7C77D" />
              Bonus Party Challenge
            </button>
          )}
          <button className="btn btn-primary btn-lg" onClick={onRematch}>
            <RotateCcw size={16} />
            Play Again
          </button>
          <button className="btn btn-secondary btn-lg" onClick={onLeave}>
            <LogOut size={16} />
            Leave Room
          </button>
        </div>
      </motion.div>

      {openBonus && postOffer && snapshot.xclass && (
        <PartyModal
          offer={postOffer}
          snapshot={snapshot}
          history={snapshot.xclass.history}
          serverTimeOffset={serverTimeOffset}
          onSubmitManual={onSubmitManualParty}
          onRespondManual={onRespondManualParty}
          onRegenerate={onRegenerateParty}
          onExpandFilters={onExpandPartyFilters}
          onMarkDone={onMarkPartyDone}
          onVote={onPartyVote}
          onSkip={() => {
            onSkipParty();
            setOpenBonus(false);
          }}
        />
      )}
    </div>
  );
};
