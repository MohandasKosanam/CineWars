import React from 'react';
import { Check, ShieldAlert, X } from 'lucide-react';
import { motion } from 'framer-motion';
import type { PublicGameSnapshot } from '../types';
import { TimerRing } from './TimerRing';

interface VerificationModalProps {
  snapshot: PublicGameSnapshot;
  serverTimeOffset: number;
  onChallenge: () => void;
  onVote: (vote: 'accept' | 'reject') => void;
}

export const VerificationModal: React.FC<VerificationModalProps> = ({
  snapshot,
  serverTimeOffset,
  onChallenge,
  onVote,
}) => {
  const sub = snapshot.pendingSubmission;
  if (!sub) return null;

  const isSubmitter = sub.playerId === snapshot.selfId;
  const isChallengePhase = snapshot.phase === 'challenge_window';
  const myVote = sub.votes[snapshot.selfId];
  const acceptCount = Object.values(sub.votes).filter((v) => v === 'accept').length;
  const rejectCount = Object.values(sub.votes).filter((v) => v === 'reject').length;
  const dbVerified = sub.validation.status === 'VALID_SOURCE_MATCH';

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="verify-title">
      <motion.div
        className="modal-panel"
        initial={{ opacity: 0, scale: 0.97, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, y: 10 }}
        transition={{ duration: 0.2 }}
      >
        <div className="modal-head" style={{ marginBottom: 14 }}>
          <div>
            <h2 id="verify-title" style={{ fontSize: 19 }}>
              {isChallengePhase ? 'Challenge Window' : 'Manual Verification'}
            </h2>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
              Submitted by <strong style={{ color: 'var(--text-primary)' }}>{sub.playerName}</strong>
            </p>
          </div>
          <TimerRing
            deadlineAt={snapshot.deadlineAt}
            totalMs={snapshot.turnDurationMs}
            serverTimeOffset={serverTimeOffset}
            size={40}
          />
        </div>

        <div
          style={{
            padding: '16px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-primary)',
            textAlign: 'center',
            marginBottom: 14,
          }}
        >
          <div style={{ fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--text-tertiary)' }}>
            {sub.centerCard.name} + {sub.playedCard.name}
          </div>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 700, marginTop: 6 }}>
            “{sub.validation.movie?.display_title ?? sub.submittedTitle}”
            {(sub.validation.movie?.release_year ?? sub.submittedYear) && (
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 14, color: 'var(--text-secondary)', marginLeft: 8 }}>
                ({sub.validation.movie?.release_year ?? sub.submittedYear})
              </span>
            )}
          </div>
        </div>

        <div className={`notice ${dbVerified ? 'valid' : 'warn'}`} style={{ marginBottom: 16 }}>
          {dbVerified
            ? 'Verified in Movie Database V2. Challenging a valid submission gives every other player 1 card.'
            : `${sub.validation.status === 'UNKNOWN' ? 'Not found in database.' : 'Incomplete credits or dubbing evidence.'} Missing records are not proof of an incorrect movie.`}
        </div>

        {isChallengePhase ? (
          isSubmitter ? (
            <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-secondary)' }}>
              Waiting for other players to accept or challenge...
            </div>
          ) : (
            <button className="btn btn-danger" style={{ width: '100%' }} onClick={onChallenge}>
              <ShieldAlert size={16} />
              Challenge Submission
            </button>
          )
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)' }}>
              <span>Accept: <strong style={{ color: 'var(--status-valid)' }}>{acceptCount}</strong></span>
              <span>Reject: <strong style={{ color: 'var(--status-danger)' }}>{rejectCount}</strong></span>
            </div>
            {isSubmitter ? (
              <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-secondary)' }}>
                Other players are voting on your movie connection...
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <button
                  className={`btn ${myVote === 'accept' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => onVote('accept')}
                >
                  <Check size={15} />
                  Accept
                </button>
                <button
                  className={`btn ${myVote === 'reject' ? 'btn-danger' : 'btn-secondary'}`}
                  onClick={() => onVote('reject')}
                >
                  <X size={15} />
                  Dispute
                </button>
              </div>
            )}
          </div>
        )}
      </motion.div>
    </div>
  );
};
