import React from 'react';
import {
  Aperture,
  CircleDot,
  Compass,
  Frame,
  Hexagon,
  Orbit,
  Sparkle,
  SunMedium,
} from 'lucide-react';

interface AvatarBadgeProps {
  avatar: string;
  size?: number;
  active?: boolean;
}

const ICONS: Record<string, React.FC<{ size?: number; strokeWidth?: number }>> = {
  aperture: Aperture,
  prism: Hexagon,
  horizon: SunMedium,
  eclipse: CircleDot,
  monolith: Compass,
  nova: Sparkle,
  orbit: Orbit,
  frame: Frame,
};

export const AvatarBadge: React.FC<AvatarBadgeProps> = ({ avatar, size = 34, active = false }) => {
  const Icon = ICONS[avatar] ?? Aperture;
  return (
    <span
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: `1px solid ${active ? '#F8F7F4' : '#2A2B31'}`,
        background: active ? '#F8F7F4' : '#18191E',
        color: active ? '#08090C' : '#F8F7F4',
        flexShrink: 0,
        transition: 'background-color 180ms, border-color 180ms, color 180ms',
      }}
      aria-hidden="true"
    >
      <Icon size={Math.round(size * 0.48)} strokeWidth={1.75} />
    </span>
  );
};
