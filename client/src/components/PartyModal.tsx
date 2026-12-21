import React, { useState } from 'react';
import { Check, Clock3, History, RefreshCw, ShieldAlert, SkipForward, Sparkles, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { motion } from 'framer-motion';
import type { PartyHistoryEntry, PartyOfferState, PublicGameSnapshot } from '../types';

interface PartyModalProps {
  offer: PartyOfferState;
  snapshot: PublicGameSnapshot;
  history: PartyHistoryEntry[];
  serverTimeOffset: number;
  onSubmitManual: (prompt: string, kind: 'truth' | 'dare') => void;
  onRespondManual: (accept: boolean) => void;
  onRegenerate: () => void;
  onExpandFilters: () => void;
  onMarkDone: () => void;
  onVote: (vote: 'confirm' | 'dispute') => void;
  onSkip: () => void;
  onDecline?: () => void;
  onPostpone?: () => void;
}

export const PartyModal: React.FC<PartyModalProps> = ({
  offer,
  snapshot,
  history,
  onSubmitManual,
  onRespondManual,
  onRegenerate,
  onExpandFilters,
  onMarkDone,
  onVote,
  onSkip,
  onDecline,
  onPostpone,
}) => {
  const [manualText, setManualText] = useState('');
  const [manualKind, setManualKind] = useState<'truth' | 'dare'>(offer.kind);
  const [showHistory, setShowHistory] = useState(false);

  const isTarget = offer.targetPlayerId === snapshot.selfId;
  const isEligibleVoter = offer.eligibleVoterIds.includes(snapshot.selfId);
  const myVote = offer.votes[snapshot.selfId];
  const confirmCount = Object.values(offer.votes).filter((v) => v === 'confirm').length;
  const disputeCount = Object.values(offer.votes).filter((v) => v === 'dispute').length;
  const canRegen = offer.regenerationsUsed < offer.maxRegenerations;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="xc-party-title"
    >
      <motion.div
        className="modal-panel xc-party-panel"
        initial={{ opacity: 0, y: 16, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12 }}
        transition={{ duration: 0.22 }}
      >
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Sparkles size={18} color="#E7C77D" />
            <div>
              <h2 id="xc-party-title" style={{ margin: 0 }}>
                {offer.postMatch ? 'Bonus Party Challenge' : 'XClass Intermission'}
              </h2>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                {offer.targetPlayerName} · {offer.kind.toUpperCase()} · {offer.category.replace('_', ' ')} · rev {offer.settingsRevision}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="arena-pill" style={{ fontSize: 10.5, color: '#E7C77D', borderColor: 'rgba(231,199,125,0.38)' }}>
              No timer
            </span>
            <button
              type="button"
              className="btn-icon"
              aria-label="Toggle party history"
              aria-pressed={showHistory}
              onClick={() => setShowHistory((v) => !v)}
            >
              <History size={15} />
            </button>
          </div>
        </div>

        <div className="xc-sheet-scroll">
          {showHistory ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="xc-privacy-note">
                Privacy-safe history: records prompt ID, kind, category, outcome, and settings revision only. Truth answers, audio, video, and resolved manual prompts are never stored.
              </div>
              {history.length === 0 ? (
                <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>No party challenges resolved yet.</div>
              ) : (
                [...history].reverse().map((h) => (
                  <div className="xc-history-row" key={h.id}>
                    <div>
                      <strong style={{ color: '#F8F7F4' }}>{h.promptId}</strong>
                      <span style={{ color: 'var(--text-secondary)', marginLeft: 8 }}>
                        {h.kind} · {h.category.replace('_', ' ')} · rev {h.settingsRevision}
                      </span>
                    </div>
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11,
                        textTransform: 'uppercase',
                        color: h.result === 'confirmed' ? 'var(--status-valid)' : 'var(--text-secondary)',
                      }}
                    >
                      {h.result}
                    </span>
                  </div>
                ))
              )}
            </div>
          ) : (
            <>
              {/* Celebrity reveal card (uses actual frozen roster portrait when linked) */}
              <div className="xc-reveal-stage">
                {offer.celebrityName && (
                  <div className="xc-reveal-portrait">
                    {offer.celebrityPortrait ? (
                      <img src={offer.celebrityPortrait} alt={offer.celebrityName} />
                    ) : (
                      <div className="xc-reveal-fallback">
                        <span>{offer.celebrityName}</span>
                        <span style={{ fontSize: 10, color: '#E7C77D', textTransform: 'uppercase' }}>
                          {offer.category.replace('_', ' ')}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <span className="xc-badge">{offer.kind}</span>
                  <span className="arena-pill">{offer.tone}</span>
                  {offer.celebrityName && <span className="arena-pill">{offer.celebrityName}</span>}
                </div>

                {offer.state === 'awaiting_manual' ? (
                  <div style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>
                    {isTarget
                      ? 'Waiting for a friend to write a safe, fun party prompt…'
                      : `Write a safe Truth or Dare prompt for ${offer.targetPlayerName}.`}
                  </div>
                ) : (
                  <div className="xc-prompt-text">{offer.prompt}</div>
                )}

                {offer.suggestedByName && (
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    Suggested by {offer.suggestedByName} (text cleared after resolution)
                  </div>
                )}
              </div>

              {/* Manual prompt composer (for non-targets in awaiting_manual or anyone when exhausted) */}
              {((offer.state === 'awaiting_manual' && !isTarget) || offer.exhausted) && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="xc-chip-row">
                    <button
                      type="button"
                      className={`xc-chip ${manualKind === 'truth' ? 'is-active' : ''}`}
                      onClick={() => setManualKind('truth')}
                    >
                      Truth
                    </button>
                    <button
                      type="button"
                      className={`xc-chip ${manualKind === 'dare' ? 'is-active' : ''}`}
                      onClick={() => setManualKind('dare')}
                    >
                      Dare
                    </button>
                  </div>
                  <textarea
                    className="input"
                    rows={2}
                    maxLength={180}
                    placeholder="Write a safe, respectful challenge (no harassment or dangerous dares)"
                    value={manualText}
                    onChange={(e) => setManualText(e.target.value)}
                    style={{ resize: 'none' }}
                  />
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={manualText.trim().length < 6}
                      onClick={() => {
                        onSubmitManual(manualText, manualKind);
                        setManualText('');
                      }}
                    >
                      Send Prompt
                    </button>
                    {offer.exhausted && (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={onExpandFilters}>
                        Expand Filters
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Target acceptance for manual prompt */}
              {offer.state === 'awaiting_manual_accept' && (
                <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
                  {isTarget ? (
                    <>
                      <button className="btn btn-primary" onClick={() => onRespondManual(true)}>
                        <Check size={15} />
                        Accept
                      </button>
                      <button className="btn btn-secondary" onClick={() => onRespondManual(false)}>
                        <X size={15} />
                        Decline / Skip
                      </button>
                    </>
                  ) : (
                    <span className="xc-privacy-note">Waiting for {offer.targetPlayerName} to accept…</span>
                  )}
                </div>
              )}

              {/* Active target controls: Done / Regenerate / Decline / Postpone / Skip */}
              {offer.state === 'active' && !offer.exhausted && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                  {isTarget ? (
                    <>
                      <button className="btn btn-primary" onClick={onMarkDone}>
                        <Check size={16} />
                        Done — Request Approval
                      </button>
                      {canRegen && !offer.isManual && (
                        <button className="btn btn-secondary" onClick={onRegenerate}>
                          <RefreshCw size={15} />
                          Regenerate ({offer.maxRegenerations - offer.regenerationsUsed})
                        </button>
                      )}
                      {onDecline && (
                        <button className="btn btn-secondary" onClick={onDecline}>
                          <ShieldAlert size={14} />
                          Decline &amp; New Prompt
                        </button>
                      )}
                      {onPostpone && !offer.postMatch && (
                        <button className="btn btn-ghost" onClick={onPostpone}>
                          <Clock3 size={14} />
                          Postpone
                        </button>
                      )}
                      <button className="btn btn-ghost" onClick={onSkip}>
                        <SkipForward size={15} />
                        Skip
                      </button>
                    </>
                  ) : (
                    <span className="xc-privacy-note">
                      Waiting for {offer.targetPlayerName} to complete, decline for a new prompt, postpone, or skip. No timer, no recording required.
                    </span>
                  )}
                </div>
              )}

              {/* Target can always skip or postpone cleanly during manual/exhausted state too */}
              {(offer.state === 'awaiting_manual' || offer.exhausted) && isTarget && (
                <div style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {onPostpone && !offer.postMatch && (
                    <button className="btn btn-secondary btn-sm" onClick={onPostpone}>
                      <Clock3 size={14} />
                      Postpone
                    </button>
                  )}
                  <button className="btn btn-ghost btn-sm" onClick={onSkip}>
                    <SkipForward size={14} />
                    Skip without explanation
                  </button>
                </div>
              )}

              {/* Unanimous hint-restoration confirmation voting phase */}
              {offer.state === 'confirming' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center', width: '100%' }}>
                  <div style={{ fontSize: 13, color: '#F8F7F4', textAlign: 'center' }}>
                    <strong>Unanimous approval required</strong> — {confirmCount}/{offer.eligibleVoterIds.length} approved · {disputeCount} rejected
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                    {offer.eligibleVoterIds.map((vid) => {
                      const pl = snapshot.players.find((p) => p.id === vid);
                      const v = offer.votes[vid];
                      const statusLabel = v === 'confirm' ? 'Approved' : v === 'dispute' ? 'Rejected' : pl?.connected === false ? 'Offline · pending' : 'Pending';
                      return (
                        <span
                          key={vid}
                          className="arena-pill"
                          style={{
                            fontSize: 11,
                            color: v === 'confirm' ? '#8CE0B0' : v === 'dispute' ? '#F6A2A9' : 'var(--text-secondary)',
                          }}
                        >
                          {pl?.name ?? 'Player'}: {statusLabel}
                        </span>
                      );
                    })}
                  </div>
                  {isEligibleVoter && !myVote ? (
                    <div style={{ display: 'flex', gap: 10 }}>
                      <button className="btn btn-primary" onClick={() => onVote('confirm')}>
                        <ThumbsUp size={15} />
                        Approve
                      </button>
                      <button className="btn btn-secondary" onClick={() => onVote('dispute')}>
                        <ThumbsDown size={15} />
                        Reject
                      </button>
                    </div>
                  ) : myVote ? (
                    <span className="xc-privacy-note">You voted: {myVote === 'confirm' ? 'Approve' : 'Reject'}. Waiting for all other players…</span>
                  ) : (
                    <span className="xc-privacy-note">Waiting for explicit approval from every other participating player…</span>
                  )}
                  {onPostpone && !offer.postMatch && (isTarget || Boolean(snapshot.players.find((p) => p.id === snapshot.selfId)?.isHost)) && (
                    <button className="btn btn-ghost btn-sm" onClick={onPostpone}>
                      <Clock3 size={13} />
                      Postpone &amp; Resume Match (0 keys restored)
                    </button>
                  )}
                </div>
              )}

              <div className="xc-privacy-note" style={{ textAlign: 'center' }}>
                Unanimous explicit approval · Any single reject denies keys &amp; queues a new prompt next turn · Disconnections never approve · Zero recording evidence.
              </div>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
};
