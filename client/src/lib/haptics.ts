import type { SpecialPower } from '../types';

/**
 * Centralized, optional haptic feedback manager for CineWars.
 * - Detects browser support (`navigator.vibrate`) cleanly before calling.
 * - Silently degrades to a no-op on unsupported devices (e.g., iOS Safari, desktop browsers).
 * - Uses restrained, distinguishable patterns tailored to each game action and special power.
 * - Independently controllable via user haptics preference.
 */
const POWER_PATTERNS: Record<SpecialPower, number[]> = {
  cut: [26, 32, 14],              // Crisp clapperboard snap
  interval: [36, 56, 36],         // Deliberate two-beat pause
  flashback: [12, 18, 12, 18, 22], // Film rewind ticks
  crossover: [18, 24, 18, 24],    // Dual-industry cross-shift
  reboot: [14, 16, 14, 16, 14],   // Card riffle / reset ripple
  double: [20, 42, 20],           // Clean twin 2x pulse
  climax: [16, 20, 26, 18, 38],   // Escalating tension compression
  twist: [24, 18, 18, 24],        // Rotational turn-back
};

class CineHapticsEngine {
  private enabled = true;

  public isSupported(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  }

  public configure(enabled: boolean): void {
    this.enabled = enabled;
  }

  private pulse(pattern: number | number[]): void {
    if (!this.enabled || !this.isSupported()) return;
    // Avoid browser console error when a server event arrives before the user's first gesture
    const ua = (navigator as unknown as { userActivation?: { hasBeenActive: boolean } }).userActivation;
    if (ua && !ua.hasBeenActive) return;
    try {
      navigator.vibrate(pattern);
    } catch {
      // Gracefully ignore blocked/unsupported calls
    }
  }

  public cancel(): void {
    if (!this.isSupported()) return;
    try {
      navigator.vibrate(0);
    } catch {
      // Ignore
    }
  }

  public cardSelect(): void {
    this.pulse(10);
  }

  public cardPickup(): void {
    this.pulse(14);
  }

  public cardPlace(): void {
    this.pulse([18, 12, 10]);
  }

  public cardDraw(): void {
    this.pulse(12);
  }

  public cardDeal(): void {
    this.pulse([8, 18, 8]);
  }

  public validMovie(): void {
    this.pulse([18, 30, 26]);
  }

  public invalidMovie(): void {
    this.pulse([38, 26, 38]);
  }

  public challengeInit(): void {
    this.pulse([26, 22, 26]);
  }

  public challengeResult(won: boolean): void {
    this.pulse(won ? [20, 24, 34] : [42, 26, 28]);
  }

  public turnNotify(): void {
    this.pulse([16, 22, 16]);
  }

  public timerWarning(): void {
    this.pulse(20);
  }

  public special(power: SpecialPower): void {
    this.pulse(POWER_PATTERNS[power] ?? [20, 24, 20]);
  }

  public victory(): void {
    this.pulse([22, 30, 22, 30, 48]);
  }
}

export const cineHaptics = new CineHapticsEngine();
