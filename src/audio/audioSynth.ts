/**
 * INK STRIKER — pure WebAudio synth voices. No assets, no samples.
 *
 * One master gain -> compressor -> destination chain. Crowd bed and wind/rush
 * are two looped noise sources started in unlock(); every effect is a short
 * oscillator/noise envelope built on the spot. Everything is guarded: before
 * unlock() (no gesture yet) or while the context is suspended, calls are
 * silent no-ops rather than errors. The crowd swell envelope lives in
 * update() so goal() only has to arm it.
 */
import { clamp, clamp01, damp } from '../core/mathx';

interface ToneOpts {
  type: OscillatorType;
  freq: number;
  freqEnd?: number;
  dur: number;
  gain: number;
  at?: number; // ctx.currentTime offset, seconds
  attack?: number;
}

interface NoiseOpts {
  dur: number;
  gain: number;
  filterType: BiquadFilterType;
  freq: number;
  freqEnd?: number;
  q?: number;
  at?: number;
}

const CROWD_BASE = 0.015;
const CROWD_PEAK = 0.5;

export class AudioSynth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private crowdGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private muted = false;

  /** Crowd swell: env is the target (1 right after a goal), level is smoothed. */
  private crowdEnv = 0;
  private crowdLevel = 0;
  private crowdTimer = 0;

  private lastTickAt = -1;

  /** Create the context on a user gesture and resume it if suspended. */
  unlock(): void {
    if (typeof window === 'undefined') return;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;

    const ctx = new AC();
    this.ctx = ctx;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 24;
    comp.ratio.value = 8;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    comp.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(comp);

    // Pre-generated white noise, shared by every noise voice.
    const len = Math.floor(ctx.sampleRate * 2);
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    // Crowd bed: looped noise through a 500 Hz bandpass.
    const crowdSrc = ctx.createBufferSource();
    crowdSrc.buffer = this.noiseBuf;
    crowdSrc.loop = true;
    const crowdFilter = ctx.createBiquadFilter();
    crowdFilter.type = 'bandpass';
    crowdFilter.frequency.value = 500;
    crowdFilter.Q.value = 0.6;
    this.crowdGain = ctx.createGain();
    this.crowdGain.gain.value = CROWD_BASE;
    crowdSrc.connect(crowdFilter).connect(this.crowdGain).connect(this.master);
    crowdSrc.start();

    // Wind / rush bed: looped noise, gain driven by speed in update().
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.noiseBuf;
    windSrc.loop = true;
    windSrc.playbackRate.value = 0.7;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 400;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(this.windFilter).connect(this.windGain).connect(this.master);
    windSrc.start();

    if (ctx.state === 'suspended') void ctx.resume();
  }

  /** Live context (resumed between calls) or null when not unlocked yet. */
  private ready(): AudioContext | null {
    if (!this.ctx || !this.master || !this.noiseBuf) return null;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private tone(o: ToneOpts): void {
    const ctx = this.ready();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime + (o.at ?? 0);
    const dur = Math.max(0.01, o.dur);
    const osc = ctx.createOscillator();
    osc.type = o.type;
    osc.frequency.setValueAtTime(Math.max(20, o.freq), t0);
    if (o.freqEnd !== undefined && o.freqEnd !== o.freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), t0 + dur);
    }
    const g = ctx.createGain();
    const atk = o.attack ?? 0.005;
    const peak = Math.max(0.0001, o.gain);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  private noise(o: NoiseOpts): void {
    const ctx = this.ready();
    if (!ctx || !this.master || !this.noiseBuf) return;
    const t0 = ctx.currentTime + (o.at ?? 0);
    const dur = Math.max(0.01, o.dur);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const f = ctx.createBiquadFilter();
    f.type = o.filterType;
    f.frequency.setValueAtTime(Math.max(30, o.freq), t0);
    if (o.freqEnd !== undefined) {
      f.frequency.exponentialRampToValueAtTime(Math.max(30, o.freqEnd), t0 + dur);
    }
    f.Q.value = o.q ?? 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.0001, o.gain), t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t0, Math.random() * 1.5);
    src.stop(t0 + dur + 0.05);
  }

  kick(power: number, vol = 1): void {
    const p = clamp01(power);
    const v = clamp(vol, 0, 1.5);
    if (v <= 0.01) return;
    this.tone({
      type: 'sine',
      freq: 120 + 60 * p, // 180 Hz at full power, dropping to 50 Hz
      freqEnd: 50,
      dur: 0.16 + 0.14 * p,
      gain: v * (0.22 + 0.38 * p),
      attack: 0.003,
    });
    this.noise({
      dur: 0.1 + 0.08 * p,
      gain: v * (0.1 + 0.22 * p),
      filterType: 'lowpass',
      freq: 700 + 1300 * p,
      freqEnd: 250,
    });
  }

  pass(): void {
    this.tone({ type: 'sine', freq: 150, freqEnd: 70, dur: 0.1, gain: 0.22, attack: 0.004 });
    this.noise({ dur: 0.07, gain: 0.1, filterType: 'lowpass', freq: 750, freqEnd: 300 });
  }

  bounce(vol: number): void {
    const v = clamp01(vol);
    if (v <= 0.02) return;
    this.tone({ type: 'sine', freq: 95, freqEnd: 45, dur: 0.09, gain: 0.05 + 0.3 * v });
    if (v > 0.25) {
      this.noise({ dur: 0.05, gain: 0.08 * v, filterType: 'lowpass', freq: 600 });
    }
  }

  post(): void {
    // Metallic clank: triangle partials with independent decays.
    const partials: Array<[number, number, number]> = [
      [1240, 0.2, 0.75],
      [1860, 0.13, 0.55],
      [2480, 0.08, 0.38],
    ];
    for (const [freq, gain, dur] of partials) {
      this.tone({ type: 'triangle', freq, dur, gain, attack: 0.002 });
    }
    this.noise({ dur: 0.04, gain: 0.08, filterType: 'highpass', freq: 3000 });
  }

  tackle(): void {
    this.noise({ dur: 0.22, gain: 0.45, filterType: 'bandpass', freq: 900, freqEnd: 350, q: 0.9 });
    this.tone({ type: 'sine', freq: 115, freqEnd: 40, dur: 0.18, gain: 0.35, attack: 0.003 });
  }

  dribbleTick(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.currentTime - this.lastTickAt < 0.035) return;
    this.lastTickAt = ctx.currentTime;
    this.tone({ type: 'sine', freq: 230, freqEnd: 150, dur: 0.045, gain: 0.07, attack: 0.002 });
    this.noise({ dur: 0.03, gain: 0.035, filterType: 'highpass', freq: 2200 });
  }

  whistle(kind: 'short' | 'long' | 'double'): void {
    if (kind === 'double') {
      this.whistleBlast(0, 0.16);
      this.whistleBlast(0.28, 0.16);
    } else if (kind === 'long') {
      this.whistleBlast(0, 0.7);
    } else {
      this.whistleBlast(0, 0.18);
    }
  }

  /** Square 2200 Hz pea-whistle with 30 Hz AM vibrato. */
  private whistleBlast(at: number, dur: number): void {
    const ctx = this.ready();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime + at;

    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 2200;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(0.09, t0 + 0.012);
    env.gain.setValueAtTime(0.09, t0 + Math.max(0.012, dur - 0.03));
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    // AM vibrato around the mid level of the envelope gain.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 30;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.045;
    lfo.connect(lfoGain).connect(env.gain);

    osc.connect(env).connect(this.master);
    osc.start(t0);
    lfo.start(t0);
    osc.stop(t0 + dur + 0.05);
    lfo.stop(t0 + dur + 0.05);
  }

  countdown(final: boolean): void {
    this.tone({
      type: 'sine',
      freq: final ? 990 : 660,
      dur: final ? 0.36 : 0.13,
      gain: 0.16,
      attack: 0.006,
    });
  }

  goal(): void {
    this.whistle('double');
    // Arm the crowd swell; update() turns it into a 0 -> 0.5 -> 0 envelope.
    this.crowdEnv = 1;
    this.crowdTimer = 3;
    // Little major arpeggio (C5 E5 G5 C6).
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      this.tone({ type: 'triangle', freq, dur: 0.42, gain: 0.11, at: 0.08 + i * 0.09, attack: 0.008 });
    });
  }

  uiClick(): void {
    this.tone({ type: 'triangle', freq: 880, freqEnd: 640, dur: 0.06, gain: 0.08, attack: 0.002 });
  }

 setMuted(m: boolean): void {
   this.muted = m;
   if (this.ctx && this.master) {
     this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.03);
   }
 }

  /** Current mute state (the M key and the portal both read this). */
  isMuted(): boolean {
    return this.muted;
  }

  update(dt: number, ballSpeed: number, playerSpeed: number, airborne: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const step = dt > 0 ? Math.min(dt, 0.1) : 0;
    const now = ctx.currentTime;

    // Crowd swell envelope: quick rise, hold, fall back to the bed over ~3 s.
    if (this.crowdTimer > 0) {
      this.crowdTimer -= step;
      if (this.crowdTimer <= 0.4) this.crowdEnv = clamp01(this.crowdTimer / 0.4);
      if (this.crowdTimer <= 0) this.crowdEnv = 0;
    }
    this.crowdLevel = step > 0 ? damp(this.crowdLevel, this.crowdEnv, 5, step) : this.crowdEnv;
    if (this.crowdGain) {
      const target = CROWD_BASE + this.crowdLevel * (CROWD_PEAK - CROWD_BASE);
      this.crowdGain.gain.setTargetAtTime(target, now, 0.05);
    }

    // Wind / rush: follows ball speed, a little player speed, opens airborne.
    const windTarget = clamp(
      clamp01(ballSpeed / 28) * 0.11 + clamp01(playerSpeed / 12) * 0.025 + (airborne ? 0.045 : 0),
      0,
      0.16,
    );
    if (this.windGain) this.windGain.gain.setTargetAtTime(windTarget, now, 0.12);
    if (this.windFilter) {
      this.windFilter.frequency.setTargetAtTime(300 + ballSpeed * 14, now, 0.15);
    }
  }
}
