import type { HandSizePreset } from '../types';

/** CineWars cards keep the approved 5:7 portrait aspect ratio. */
export const CARD_ASPECT = 7 / 5;

export const HAND_PRESET_ORDER: Array<Exclude<HandSizePreset, 'custom'>> = [
  'compact',
  'normal',
  'large',
  'expanded',
];

export const HAND_PRESET_LABELS: Record<HandSizePreset, string> = {
  compact: 'Compact',
  normal: 'Normal',
  large: 'Large',
  expanded: 'Expanded',
  custom: 'Custom',
};

export interface HandBounds {
  minW: number;
  maxW: number;
  compact: number;
  normal: number;
  large: number;
  expanded: number;
}

export interface HandBoundsInput {
  /** Visible arena width in CSS px. */
  viewportW: number;
  /** Height left for opponents + center + hand (excludes safe area and top bar). */
  availableCenterH: number;
  /** Dock height that is not the card itself (handle, controls, paddings, lift room). */
  dockOverhead: number;
  /** Minimum center arena height to keep the center card, timer and ribbon readable. */
  minCenterH: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Compute sensible minimum and maximum hand-card widths for the current viewport.
 * Portrait mobile is the primary target; landscape short screens keep a smaller floor.
 */
export function computeHandBounds(input: HandBoundsInput): HandBounds {
  const vw = Math.max(240, Math.round(input.viewportW));
  const availableCenterH = Math.max(0, input.availableCenterH);
  const dockOverhead = Math.max(0, input.dockOverhead);
  const minCenterH = Math.max(100, input.minCenterH);

  const widthCap = Math.min(Math.floor(vw * 0.78), 240);
  const heightCap = Math.floor((availableCenterH - minCenterH - dockOverhead) / CARD_ASPECT);
  const maxW = Math.max(44, Math.min(widthCap, heightCap));

  const widthBasedMin = clamp(Math.round(vw * 0.155), 54, 96);
  const minW = Math.min(maxW, Math.min(widthBasedMin, Math.max(44, Math.round(maxW * 0.72))));

  const compact = minW;
  const normal = clamp(
    Math.round(Math.min(maxW * 0.78, vw * 0.255, 132)),
    minW,
    maxW
  );
  const large = clamp(
    Math.round(minW + (maxW - minW) * 0.62),
    Math.max(normal, minW),
    maxW
  );
  const expanded = maxW;

  return { minW, maxW, compact, normal, large, expanded };
}

export function presetWidth(
  preset: Exclude<HandSizePreset, 'custom'>,
  bounds: HandBounds
): number {
  return bounds[preset];
}

export function nearestPreset(
  width: number,
  bounds: HandBounds,
  threshold: number
): Exclude<HandSizePreset, 'custom'> | null {
  let best: Exclude<HandSizePreset, 'custom'> | null = null;
  let bestDist = Infinity;
  for (const preset of HAND_PRESET_ORDER) {
    const dist = Math.abs(width - bounds[preset]);
    if (dist < bestDist) {
      bestDist = dist;
      best = preset;
    }
  }
  return bestDist <= threshold ? best : null;
}

export function resolveHandWidth(
  preset: HandSizePreset,
  customWidth: number | null,
  bounds: HandBounds
): { width: number; label: HandSizePreset } {
  if (customWidth != null && Number.isFinite(customWidth) && customWidth > 0) {
    const width = clamp(Math.round(customWidth), bounds.minW, bounds.maxW);
    const near = nearestPreset(width, bounds, 4);
    return { width, label: near ?? 'custom' };
  }
  const safePreset = preset === 'custom' ? 'normal' : preset;
  return { width: Math.round(bounds[safePreset]), label: safePreset };
}

export interface HandSpacing {
  /** Horizontal distance between the left edges of two neighboring cards. */
  advance: number;
  /** True when even the minimum readable overlap still needs horizontal scrolling. */
  scrollable: boolean;
}

/**
 * Adaptive card spacing for a hand strip.
 * Cards never shrink; they first spread, then overlap only down to a readable
 * minimum (62% of card width), and finally scroll horizontally.
 */
export function handCardAdvance(
  containerContentW: number,
  cardW: number,
  count: number
): HandSpacing {
  const width = Math.max(1, cardW);
  if (count <= 1) return { advance: width, scrollable: false };

  const container = Math.max(0, containerContentW);
  const fullGap = width + 8;
  const minVisible = Math.max(44, width * 0.62);
  const available = Math.max(0, container - width);
  const fitAdvance = available / (count - 1);

  if (fitAdvance >= fullGap) {
    return { advance: fullGap, scrollable: false };
  }
  if (fitAdvance >= minVisible) {
    return { advance: fitAdvance, scrollable: false };
  }
  const total = width + (count - 1) * minVisible;
  return { advance: minVisible, scrollable: total > container + 0.5 };
}
