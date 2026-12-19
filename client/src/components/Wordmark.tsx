import React from 'react';

interface WordmarkProps {
  size?: string | number;
  className?: string;
}

/**
 * Exact approved CineWars wordmark:
 * Uppercase C and W, lowercase remaining characters.
 * Bold geometric sans-serif typography, tight kerning, no extra icons or symbols.
 */
export const Wordmark: React.FC<WordmarkProps> = ({ size = '1.5rem', className = '' }) => {
  return (
    <span
      className={`cw-wordmark ${className}`}
      style={{ fontSize: typeof size === 'number' ? `${size}px` : size }}
    >
      CineWars
    </span>
  );
};
