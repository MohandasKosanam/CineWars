import React, { useEffect, useState } from 'react';

interface TimerRingProps {
  deadlineAt: number | null;
  totalMs: number;
  serverTimeOffset: number;
  size?: number;
  onWarning?: () => void;
}

export const TimerRing: React.FC<TimerRingProps> = ({
  deadlineAt,
  totalMs,
  serverTimeOffset,
  size = 42,
  onWarning,
}) => {
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const warnedRef = React.useRef<number | null>(null);

  useEffect(() => {
    if (!deadlineAt) {
      setRemainingMs(0);
      return;
    }
    const tick = () => {
      const serverNow = Date.now() + serverTimeOffset;
      const left = Math.max(0, deadlineAt - serverNow);
      setRemainingMs(left);
      if (left > 0 && left <= 8000 && warnedRef.current !== deadlineAt) {
        warnedRef.current = deadlineAt;
        onWarning?.();
      }
    };
    tick();
    const id = window.setInterval(tick, 120);
    return () => window.clearInterval(id);
  }, [deadlineAt, serverTimeOffset, onWarning]);

  const seconds = Math.ceil(remainingMs / 1000);
  const progress = totalMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalMs)) : 0;
  const radius = (size - 5) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - progress);
  const isLow = seconds > 0 && seconds <= 8;

  return (
    <div
      style={{
        position: 'relative',
        width: size,
        height: size,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
      role="timer"
      aria-live={isLow ? 'polite' : 'off'}
      aria-label={`${seconds} seconds remaining`}
    >
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#2A2B31"
          strokeWidth={2.5}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={isLow ? '#DF7B7B' : '#F8F7F4'}
          strokeWidth={2.5}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          style={{ transition: 'stroke-dashoffset 120ms linear, stroke 200ms' }}
        />
      </svg>
      <span
        style={{
          position: 'absolute',
          fontFamily: 'var(--font-mono)',
          fontSize: Math.round(size * 0.3),
          fontWeight: 600,
          color: isLow ? '#DF7B7B' : '#F8F7F4',
        }}
      >
        {deadlineAt ? seconds : '--'}
      </span>
    </div>
  );
};
