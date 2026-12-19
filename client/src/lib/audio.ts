import type { SpecialPower } from '../types';

/**
 * Original synthesized Web Audio API sound engine for CineWars.
 * Zero copyrighted movie audio, zero external requests.
 * Features unique, restrained cinema sound cues for all 8 special powers.
 * Respects browser autoplay restrictions, mute, and volume settings.
 */
class CineAudioEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private volume = 0.5;

  public configure(enabled: boolean, volume: number): void {
    this.enabled = enabled;
    this.volume = Math.max(0, Math.min(1, volume));
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled || this.volume <= 0) return null;
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType = 'sine',
    gainScale = 0.2,
    endFreq?: number,
    delaySec = 0
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
    const peak = Math.max(0.001, this.volume * gainScale);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  private noiseBurst(dur: number, filterFreq: number, gainScale = 0.14, q = 1.6, delaySec = 0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleCount * 0.32));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = this.volume * gainScale;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(ctx.currentTime + delaySec);
  }

  public cardDraw(): void {
    this.noiseBurst(0.08, 2200, 0.18);
  }

  public cardPlay(): void {
    this.noiseBurst(0.07, 1300, 0.16);
    this.tone(180, 0.09, 'triangle', 0.12, 95);
  }

  public shuffle(): void {
    for (let i = 0; i < 4; i++) {
      this.noiseBurst(0.04, 1800 + i * 250, 0.1, 1.8, i * 0.045);
    }
  }

  public turnNotify(): void {
    this.tone(523.25, 0.14, 'sine', 0.11);
    this.tone(659.25, 0.18, 'sine', 0.09, undefined, 0.075);
  }

  public timerWarning(): void {
    this.tone(880, 0.08, 'triangle', 0.1, 780);
  }

  public validMovie(): void {
    this.tone(440, 0.14, 'sine', 0.12);
    this.tone(659.25, 0.22, 'sine', 0.1, undefined, 0.08);
  }

  public invalidMovie(): void {
    this.tone(220, 0.18, 'triangle', 0.12, 165);
    this.tone(180, 0.22, 'triangle', 0.1, 130, 0.11);
  }

  public challenge(): void {
    this.tone(240, 0.16, 'sawtooth', 0.08, 190);
    this.tone(320, 0.22, 'triangle', 0.1, undefined, 0.09);
  }

  /**
   * Bespoke sound signature for each of the 8 special-card powers.
   */
  public special(power?: SpecialPower): void {
    switch (power) {
      case 'cut':
        // Crisp original wooden clapperboard snap
        this.noiseBurst(0.045, 2900, 0.34, 2.2, 0.18);
        this.tone(620, 0.05, 'square', 0.09, 180, 0.18);
        this.tone(260, 0.09, 'triangle', 0.14, 110, 0.19);
        break;
      case 'interval':
        // Restrained two-beat cinema pause chord
        this.tone(392, 0.28, 'sine', 0.11, 370);
        this.tone(293.66, 0.38, 'sine', 0.09, 261.63, 0.18);
        break;
      case 'flashback':
        // Tape-rewind reverse sweep
        this.tone(920, 0.18, 'triangle', 0.09, 280);
        this.tone(420, 0.24, 'sine', 0.11, 780, 0.16);
        this.noiseBurst(0.18, 1500, 0.08, 3.0, 0.02);
        break;
      case 'crossover':
        // Dual opposing harmonic sweep (industry shift)
        this.tone(280, 0.34, 'sine', 0.11, 560);
        this.tone(720, 0.34, 'triangle', 0.08, 360, 0.06);
        break;
      case 'reboot':
        // Card riffle + crisp reset tone
        for (let i = 0; i < 5; i++) {
          this.noiseBurst(0.035, 1600 + i * 280, 0.11, 2.0, i * 0.05);
        }
        this.tone(523.25, 0.24, 'sine', 0.1, 659.25, 0.28);
        break;
      case 'double':
        // Twin camera-shutter / double-frame click
        this.noiseBurst(0.04, 2400, 0.2, 2.4, 0.02);
        this.tone(520, 0.09, 'triangle', 0.11, 640, 0.02);
        this.noiseBurst(0.04, 2600, 0.22, 2.4, 0.19);
        this.tone(660, 0.14, 'triangle', 0.12, 780, 0.19);
        break;
      case 'climax':
        // Tension-building compressed stopwatch ticks
        this.tone(740, 0.05, 'triangle', 0.09, 680, 0);
        this.tone(780, 0.05, 'triangle', 0.1, 720, 0.16);
        this.tone(860, 0.07, 'triangle', 0.11, 780, 0.28);
        this.tone(220, 0.32, 'sine', 0.12, 160, 0.36);
        break;
      case 'twist':
        // Smooth swirling direction-reversal arpeggio
        [330, 440, 587.33, 493.88, 392].forEach((f, idx) => {
          this.tone(f, 0.16, 'sine', 0.09, undefined, idx * 0.065);
        });
        break;
      default:
        this.tone(330, 0.25, 'sine', 0.14, 660);
        this.tone(554.37, 0.32, 'triangle', 0.1, undefined, 0.08);
    }
  }

  public victory(): void {
    [392, 493.88, 587.33, 783.99].forEach((n, idx) => {
      this.tone(n, 0.42, 'sine', 0.12, undefined, idx * 0.11);
    });
  }
}

export const cineAudio = new CineAudioEngine();
