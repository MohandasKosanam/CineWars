import React from 'react';
import { RefreshCw } from 'lucide-react';
import { motion } from 'framer-motion';
import { Starfield } from './Starfield';
import { Wordmark } from './Wordmark';

interface BackendWakeGateProps {
  elapsedSec: number;
  failed: boolean;
  message?: string | null;
  onRetry: () => void;
}

/**
 * Minimalist cinematic cold-start screen shown ONLY on the Landing page when the
 * persistent Render backend is waking from free-tier sleep (>1.2s) or unreachable.
 * Never interrupts or redirects a player already inside an active match.
 */
export const BackendWakeGate: React.FC<BackendWakeGateProps> = ({
  elapsedSec,
  failed,
  message,
  onRetry,
}) => {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1400,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#08090C',
        color: '#F8F7F4',
        padding: 24,
        textAlign: 'center',
      }}
    >
      <Starfield />
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        style={{
          position: 'relative',
          zIndex: 5,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 18,
          maxWidth: 380,
        }}
      >
        <Wordmark size="clamp(36px, 8vw, 52px)" />

        <div
          aria-hidden="true"
          style={{
            width: 34,
            height: 34,
            borderRadius: '50%',
            border: '2px solid rgba(248,247,244,0.12)',
            borderTopColor: failed ? '#F6A2A9' : '#E7C77D',
            animation: failed ? 'none' : 'cw-spin 0.9s linear infinite',
          }}
        />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <strong style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600 }}>
            {failed ? 'Table server unavailable' : 'Waking CineWars server…'}
          </strong>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            {message
              ? message
              : failed
                ? 'Could not reach the multiplayer backend. Please retry in a moment.'
                : elapsedSec >= 5
                  ? `Starting persistent game engine & database (${elapsedSec}s). Free-tier servers may take up to 60s to wake.`
                  : 'Preparing real-time table and movie database…'}
          </p>
        </div>

        <button
          type="button"
          className={failed ? 'btn btn-primary' : 'btn btn-secondary btn-sm'}
          onClick={onRetry}
        >
          <RefreshCw size={14} />
          {failed ? 'Retry Connection' : 'Check Now'}
        </button>
      </motion.div>
    </div>
  );
};
