import React, { useState } from 'react';
import { Check, Copy, LogOut, RefreshCw, Shield, Wifi, WifiOff, X } from 'lucide-react';
import type { ConnectionState } from '../types';

export function formatPresenceLabel(state?: ConnectionState, connected?: boolean): string {
  const s = state ?? (connected === false ? 'offline' : 'online');
  switch (s) {
    case 'online':
      return 'Online';
    case 'unstable':
      return 'Unstable';
    case 'reconnecting':
      return 'Reconnecting';
    case 'offline':
      return 'Temporarily offline';
    case 'left':
      return 'Departed permanently';
  }
}

export function presenceColor(state?: ConnectionState, connected?: boolean): string {
  const s = state ?? (connected === false ? 'offline' : 'online');
  switch (s) {
    case 'online':
      return 'var(--status-valid)';
    case 'unstable':
      return '#F4BA83';
    case 'reconnecting':
      return 'var(--star-gold)';
    case 'offline':
      return '#F6A2A9';
    case 'left':
      return 'var(--text-tertiary)';
  }
}

interface ConnectionStatusPillProps {
  connState: ConnectionState;
  latencyMs?: number | null;
  onRetry?: () => void;
  compact?: boolean;
}

export const ConnectionStatusPill: React.FC<ConnectionStatusPillProps> = ({
  connState,
  latencyMs,
  onRetry,
  compact = false,
}) => {
  const label =
    connState === 'online'
      ? compact
        ? 'Live'
        : latencyMs && latencyMs > 0
          ? `Live · ${latencyMs}ms`
          : 'Live'
      : connState === 'unstable'
        ? latencyMs
          ? `Slow · ${latencyMs}ms`
          : 'Unstable'
        : connState === 'reconnecting'
          ? 'Reconnecting…'
          : connState === 'offline'
            ? 'Temporarily offline'
            : 'Departed permanently';

  const canRetry = (connState === 'offline' || connState === 'reconnecting') && onRetry;

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span
        className="arena-pill"
        role="status"
        aria-live="polite"
        style={{
          borderColor:
            connState === 'offline'
              ? 'rgba(246,162,169,0.55)'
              : connState === 'unstable' || connState === 'reconnecting'
                ? 'rgba(231,199,125,0.45)'
                : undefined,
        }}
      >
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            background: presenceColor(connState),
          }}
        />
        {connState === 'offline' || connState === 'left' ? <WifiOff size={11} /> : connState === 'online' && !compact ? <Wifi size={11} /> : null}
        <span>{label}</span>
      </span>
      {canRetry && (
        <button
          type="button"
          className="btn-icon"
          onClick={onRetry}
          aria-label="Retry connection"
          title="Retry connection"
          style={{ width: 28, height: 28 }}
        >
          <RefreshCw size={12} />
        </button>
      )}
    </div>
  );
};

interface ExitConfirmModalProps {
  roomCode: string;
  recoveryCode?: string;
  inMatch: boolean;
  onTempExit: () => void;
  onPermanentLeave: () => void;
  onClose: () => void;
}

export const ExitConfirmModal: React.FC<ExitConfirmModalProps> = ({
  roomCode,
  recoveryCode,
  inMatch,
  onTempExit,
  onPermanentLeave,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  const copyPin = async () => {
    if (!recoveryCode) return;
    try {
      await navigator.clipboard.writeText(recoveryCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="exit-room-title"
      onClick={onClose}
    >
      <div className="modal-panel" style={{ width: 'min(92vw, 420px)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 id="exit-room-title" style={{ margin: 0 }}>
            {inMatch ? 'Step Out or Leave Match?' : 'Leave Lobby?'}
          </h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            Room <strong style={{ color: '#F8F7F4', fontFamily: 'var(--font-mono)' }}>{roomCode}</strong>.
            {inMatch
              ? ' Step out to keep your seat, hand, and hint keys so you can rejoin anytime.'
              : ' Leave permanently to release your slot for another player.'}
          </p>

          {recoveryCode && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid rgba(231,199,125,0.35)',
                background: 'rgba(34,29,21,0.45)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Shield size={14} color="#E7C77D" />
                <div style={{ fontSize: 12 }}>
                  <div style={{ color: 'var(--text-secondary)' }}>Rejoin code (if switching devices)</div>
                  <strong style={{ fontFamily: 'var(--font-mono)', letterSpacing: '0.16em', color: '#F8F7F4' }}>
                    {recoveryCode}
                  </strong>
                </div>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={copyPin}>
                {copied ? <Check size={13} /> : <Copy size={13} />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
            <button type="button" className="btn btn-primary" onClick={onTempExit}>
              Exit &amp; Keep My Seat
            </button>
            <button type="button" className="btn btn-secondary" onClick={onPermanentLeave}>
              <LogOut size={14} />
              Leave Match Permanently
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              Stay in Game
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
