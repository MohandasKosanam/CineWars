import React from 'react';

// Deterministic minimalist star positions — tasteful, sparse, never distracting
const WHITE_STARS = [
  { x: 6, y: 12, s: 2, o: 0.5 },
  { x: 14, y: 78, s: 1.5, o: 0.38 },
  { x: 22, y: 34, s: 1.5, o: 0.42 },
  { x: 31, y: 88, s: 2, o: 0.34 },
  { x: 43, y: 16, s: 1.5, o: 0.45 },
  { x: 58, y: 7, s: 2, o: 0.38 },
  { x: 66, y: 69, s: 1.5, o: 0.3 },
  { x: 74, y: 27, s: 2, o: 0.46 },
  { x: 83, y: 82, s: 1.5, o: 0.4 },
  { x: 91, y: 18, s: 2, o: 0.5 },
  { x: 94, y: 55, s: 1.5, o: 0.35 },
  { x: 9, y: 52, s: 1.5, o: 0.32 },
  { x: 48, y: 92, s: 1.5, o: 0.3 },
  { x: 78, y: 46, s: 1.2, o: 0.28 },
];

const GOLD_SPARKS = [
  { x: 18, y: 24, sz: 13, d: 0 },
  { x: 82, y: 14, sz: 15, d: 1.4 },
  { x: 88, y: 72, sz: 12, d: 2.8 },
  { x: 11, y: 84, sz: 11, d: 3.6 },
];

interface StarfieldProps {
  subtle?: boolean;
}

export const Starfield: React.FC<StarfieldProps> = ({ subtle = false }) => {
  return (
    <div className="cw-starfield" aria-hidden="true" style={{ opacity: subtle ? 0.52 : 1 }}>
      {WHITE_STARS.map((st, idx) => (
        <span
          key={idx}
          className="cw-star"
          style={{
            left: `${st.x}%`,
            top: `${st.y}%`,
            width: `${st.s}px`,
            height: `${st.s}px`,
            opacity: st.o,
          }}
        />
      ))}
      {GOLD_SPARKS.map((sp, idx) => (
        <svg
          key={idx}
          className="cw-star-spark twinkle"
          viewBox="0 0 24 24"
          width={sp.sz}
          height={sp.sz}
          style={{
            left: `${sp.x}%`,
            top: `${sp.y}%`,
            animationDelay: `${sp.d}s`,
          }}
        >
          <path
            d="M12 1 L13.6 10.4 L23 12 L13.6 13.6 L12 23 L10.4 13.6 L1 12 L10.4 10.4 Z"
            fill="currentColor"
          />
        </svg>
      ))}
    </div>
  );
};
