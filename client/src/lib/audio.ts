import type { SpecialPower } from '../types';

/**
 * CW-005 Original Synthesized Web Audio Engine for CineWars.
 * - Zero copyrighted movie audio, zero external requests.
 * - Master GainNode + DynamicsCompressorNode prevents clipping and balances loudness.
 * - Special-card SFX timings are synchronized to the Motion Bible choreography peaks.
 * - Respects browser autoplay restrictions, mute toggle, and master volume.
 */
class CineAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private enabled = true;
  private volume = 0.5;

  public configure(enabled: boolean, volume: number): void {
    this.enabled = enabled;
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.enabled ? this.volume * 0.88 : 0, this.ctx.currentTime, 0.02);
    }
  }

  private ensureContext(): { ctx: AudioContext; out: AudioNode } | null {
    if (!this.enabled || this.volume <= 0) return null;
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        const ctx = new AudioCtx();
        const master = ctx.createGain();
        master.gain.value = this.volume * 0.88;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -12;
        comp.knee.value = 18;
        comp.ratio.value = 6;
        comp.attack.value = 0.004;
        comp.release.value = 0.14;
        master.connect(comp);
        comp.connect(ctx.destination);
        this.ctx = ctx;
        this.masterGain = master;
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx && this.masterGain ? { ctx: this.ctx, out: this.masterGain } : null;
  }

  private connectPanned(ctx: AudioContext, out: AudioNode, node: AudioNode, pan?: number): void {
    if (pan !== undefined && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      node.connect(panner);
      panner.connect(out);
    } else {
      node.connect(out);
    }
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType = 'sine',
    gainScale = 0.2,
    endFreq?: number,
    delaySec = 0,
    pan?: number
  ): void {
    const engine = this.ensureContext();
    if (!engine) return;
    const { ctx, out } = engine;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq && endFreq > 0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
    }
    const peak = Math.max(0.001, gainScale);
    const attack = Math.min(0.014, dur * 0.25);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    this.connectPanned(ctx, out, gain, pan);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  private noiseBurst(
    dur: number,
    filterFreq: number,
    gainScale = 0.14,
    q = 1.6,
    delaySec = 0,
    filterType: BiquadFilterType = 'bandpass',
    endFilterFreq?: number,
    pan?: number
  ): void {
    const engine = this.ensureContext();
    if (!engine) return;
    const { ctx, out } = engine;
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleCount * 0.3));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    const now = ctx.currentTime + delaySec;
    filter.frequency.setValueAtTime(filterFreq, now);
    if (endFilterFreq && endFilterFreq > 0) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFilterFreq), now + dur);
    }
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.0001, gainScale), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(filter);
    filter.connect(gain);
    this.connectPanned(ctx, out, gain, pan);
    src.start(now);
  }

  public cardSelect(): void {
    this.noiseBurst(0.028, 1950, 0.085, 2.6);
    this.tone(410, 0.045, 'triangle', 0.06, 260);
  }

  public cardPickup(): void {
    this.noiseBurst(0.045, 2100, 0.11, 2.0, 0, 'bandpass', 3000);
    this.tone(310, 0.06, 'sine', 0.065, 440);
  }

  public cardPlay(): void {
    // Crisp matte felt card slap onto table stack
    this.noiseBurst(0.062, 1380, 0.17, 1.5, 0, 'bandpass', 820);
    this.tone(175, 0.085, 'triangle', 0.14, 88);
  }

  public cardDraw(): void {
    this.noiseBurst(0.085, 2350, 0.13, 1.8, 0, 'bandpass', 1450);
  }

  public shuffle(): void {
    for (let i = 0; i < 6; i++) {
      const pan = -0.35 + i * 0.14;
      this.noiseBurst(0.036, 1750 + i * 210, 0.095, 1.9, i * 0.042, 'bandpass', undefined, pan);
    }
  }

  public handResizeTick(): void {
    this.tone(620, 0.026, 'sine', 0.055, 520);
  }

  public roomJoin(): void {
    this.tone(440, 0.11, 'sine', 0.09, undefined, 0);
    this.tone(554.37, 0.16, 'sine', 0.085, undefined, 0.075);
  }

  public matchStart(): void {
    this.shuffle();
    this.tone(329.63, 0.24, 'sine', 0.1, undefined, 0.18);
    this.tone(493.88, 0.3, 'triangle', 0.085, undefined, 0.26);
    this.tone(659.25, 0.38, 'sine', 0.09, undefined, 0.34);
  }

  public turnNotify(): void {
    this.tone(523.25, 0.13, 'sine', 0.1);
    this.tone(659.25, 0.18, 'triangle', 0.08, undefined, 0.072);
  }

  public timerWarning(): void {
    this.tone(760, 0.055, 'triangle', 0.08, 690);
    this.noiseBurst(0.018, 2800, 0.04, 3.0);
  }

  public validMovie(): void {
    this.tone(440, 0.12, 'sine', 0.11, undefined, 0);
    this.tone(554.37, 0.14, 'sine', 0.1, undefined, 0.065);
    this.tone(659.25, 0.24, 'triangle', 0.09, undefined, 0.13);
  }

  public invalidMovie(): void {
    this.tone(215, 0.16, 'triangle', 0.11, 165, 0);
    this.tone(174.61, 0.22, 'sine', 0.11, 130, 0.11);
  }

  public challenge(): void {
    this.tone(196, 0.2, 'triangle', 0.12, 165, 0);
    this.tone(293.66, 0.24, 'sine', 0.1, undefined, 0.085);
  }

  public challengeWon(): void {
    this.tone(523.25, 0.14, 'sine', 0.11, undefined, 0);
    this.tone(783.99, 0.26, 'triangle', 0.095, undefined, 0.09);
  }

  public challengeLost(): void {
    this.tone(246.94, 0.18, 'triangle', 0.11, 196, 0);
    this.tone(164.81, 0.28, 'sine', 0.11, 130.81, 0.12);
  }

  /**
   * Bespoke sound signatures synchronized to CW-005 Motion Bible choreography timings.
   */
  public special(power?: SpecialPower): void {
    switch (power) {
      case 'cut':
        // Hinged clapperboard slam (~0.48s peak) + crisp soft-cut slice (~0.54s)
        this.noiseBurst(0.04, 1800, 0.08, 1.5, 0.16, 'bandpass', 2400);
        this.noiseBurst(0.042, 3100, 0.34, 2.4, 0.46, 'bandpass', 1200);
        this.tone(580, 0.045, 'triangle', 0.14, 165, 0.46);
        this.tone(210, 0.09, 'sine', 0.15, 92, 0.465);
        this.noiseBurst(0.11, 3600, 0.085, 2.8, 0.54, 'highpass', 1400);
        break;

      case 'interval':
        // Soft cinema intermission pause chord + clean skip tick at ~0.62s
        this.tone(392, 0.28, 'sine', 0.11, 370, 0.16);
        this.tone(293.66, 0.36, 'triangle', 0.085, 261.63, 0.3);
        this.noiseBurst(0.032, 2400, 0.11, 2.5, 0.62);
        this.tone(587.33, 0.075, 'sine', 0.08, 520, 0.62);
        break;

      case 'flashback':
        // Filtered tape-rewind reverse sweep across 0.18–0.72s
        this.noiseBurst(0.36, 950, 0.095, 2.6, 0.18, 'bandpass', 2600);
        this.tone(880, 0.22, 'triangle', 0.085, 290, 0.18);
        this.tone(390, 0.28, 'sine', 0.11, 780, 0.44);
        break;

      case 'crossover':
        // Stereo opposing industry shift (Telugu <-> Tamil)
        this.tone(277.18, 0.42, 'sine', 0.11, 554.37, 0.2, -0.75);
        this.tone(659.25, 0.42, 'triangle', 0.09, 329.63, 0.24, 0.75);
        this.noiseBurst(0.24, 1700, 0.07, 2.1, 0.22, 'bandpass', 2900, 0);
        break;

      case 'reboot':
        // Staggered 5-card riffle + crisp ascending reset settle
        for (let i = 0; i < 5; i++) {
          const pan = -0.4 + i * 0.2;
          this.noiseBurst(0.034, 1650 + i * 260, 0.12, 2.0, 0.22 + i * 0.055, 'bandpass', undefined, pan);
        }
        this.tone(440, 0.18, 'sine', 0.09, 523.25, 0.64);
        this.tone(659.25, 0.26, 'sine', 0.09, undefined, 0.72);
        break;

      case 'double':
        // Twin camera shutter clicks synced to frame separation
        this.noiseBurst(0.038, 2550, 0.21, 2.4, 0.22);
        this.tone(520, 0.08, 'triangle', 0.1, 640, 0.22);
        this.noiseBurst(0.038, 2750, 0.22, 2.4, 0.46);
        this.tone(660, 0.13, 'triangle', 0.11, 780, 0.46);
        break;

      case 'climax':
        // Accelerating stopwatch tension ticks + warm sub settle (no harsh alarm)
        this.tone(720, 0.048, 'triangle', 0.085, 650, 0.18);
        this.tone(760, 0.048, 'triangle', 0.09, 690, 0.36);
        this.tone(820, 0.058, 'triangle', 0.1, 740, 0.5);
        this.tone(196, 0.34, 'sine', 0.13, 146.83, 0.56);
        break;

      case 'twist':
        // Descending then ascending reverse chime orbit
        [523.25, 440, 349.23, 440, 587.33].forEach((f, idx) => {
          this.tone(f, 0.16, 'sine', 0.09, undefined, 0.2 + idx * 0.075, -0.4 + idx * 0.2);
        });
        break;

      default:
        this.tone(330, 0.24, 'sine', 0.12, 660);
        this.tone(554.37, 0.3, 'triangle', 0.09, undefined, 0.08);
    }
  }

  public victory(): void {
    [392, 493.88, 587.33, 783.99].forEach((n, idx) => {
      this.tone(n, 0.42, 'sine', 0.115, undefined, idx * 0.11);
    });
    this.tone(587.33, 0.5, 'triangle', 0.06, undefined, 0.33);
  }

  public defeat(): void {
    this.tone(392, 0.28, 'sine', 0.085, 349.23, 0);
    this.tone(329.63, 0.34, 'sine', 0.08, 293.66, 0.16);
    this.tone(261.63, 0.48, 'triangle', 0.075, 220, 0.32);
  }

  public deckShuffle(): void {
    for (let i = 0; i < 6; i++) {
      const pan = -0.38 + i * 0.15;
      this.noiseBurst(0.032, 1500 + i * 240, 0.11, 2.1, i * 0.048, 'bandpass', undefined, pan);
    }
    this.tone(392, 0.12, 'sine', 0.06, 440, 0.28);
  }

  public firstTurn(): void {
    this.tone(523.25, 0.12, 'sine', 0.085, undefined, 0);
    this.tone(659.25, 0.16, 'sine', 0.09, undefined, 0.08);
    this.tone(783.99, 0.24, 'triangle', 0.075, undefined, 0.16);
  }
}

export const cineAudio = new CineAudioEngine();
