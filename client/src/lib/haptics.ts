import type { SpecialPower } from '../types';

/**
 * CW-005 Centralized Haptic Feedback Manager for CineWars.
 * - Special-power millisecond patterns match the CineWars Design & Motion Bible verbatim.
 * - Detects browser support (`navigator.vibrate`) and `userActivation.hasBeenActive` cleanly.
 * - Silently degrades to a no-op on unsupported browsers (iOS Safari, desktop browsers).
 * - Never claims native Taptic Engine capabilities where browsers cannot provide them.
 */
export const POWER_HAPTIC_PATTERNS: Record<SpecialPower, number[]> = {
  cut: [28],                        // Crisp single clapperboard snap
  interval: [18, 45, 18],           // Deliberate pause + skip tick
  flashback: [22, 45, 22],          // Reverse tape rewind pulse
  crossover: [18, 35, 30],          // Dual-industry cross shift
  reboot: [16, 35, 16, 35, 16],     // Card riffle / reset ripple
  double: [25, 70, 25],             // Twin camera-shutter taps
  climax: [18, 30, 45],             // Escalating timer compression
  twist: [16, 30, 20, 30, 30],      // Reversed orbital sweep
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

  public roomJoin(): void {
    this.pulse([10, 20, 14]);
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

  public handSizeTick(): void {
    this.pulse(8);
  }

  public special(power: SpecialPower): void {
    this.pulse(POWER_HAPTIC_PATTERNS[power] ?? [20, 24, 20]);
  }

  public victory(): void {
    this.pulse([22, 30, 22, 30, 48]);
  }

  public defeat(): void {
    this.pulse([32, 36, 18]);
  }

  public deckShuffle(): void {
    this.pulse([10, 22, 10, 22, 14]);
  }

  public firstTurn(): void {
    this.pulse([14, 28, 22]);
  }
}

export const cineHaptics = new CineHapticsEngine();
