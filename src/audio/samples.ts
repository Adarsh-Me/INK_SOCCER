/**
 * Recorded sound effects.
 *
 * Source: Mixkit (https://mixkit.co/free-sound-effects/) under the Mixkit Free
 * License — free for commercial use, no attribution required, redistribution as
 * part of a game is allowed. IDs are kept here so the origin of every file stays
 * traceable:
 *
 *   whistle-short.mp3     615  "Police short whistle"        (kick-off)
 *   whistle-long.mp3      614  "Police whistle"              (full time)
 *   crowd-goal.mp3        462  "Huge crowd cheering victory" (goal)
 *   crowd-ambience.m4a   2097  "Ambient sports crowd"        (loop, 12 s, faded)
 *   tackle.mp3           2047  "Martial arts fast punch"     (slide tackle)
 *   kick.mp3             2099  "Soccer ball kick"            (shots/passes)
 *   bounce.mp3           2077  "Ball bouncing on ground"     (landings)
 *
 * Everything degrades to the synth voices in audioSynth.ts when a file fails to
 * load (offline, decode error, an old browser): the game never goes silent and
 * never throws.
 */
import whistleShortUrl from './samples/whistle-short.mp3?url';
import whistleLongUrl from './samples/whistle-long.mp3?url';
import crowdGoalUrl from './samples/crowd-goal.mp3?url';
import crowdAmbienceUrl from './samples/crowd-ambience.m4a?url';
import tackleUrl from './samples/tackle.mp3?url';
import kickUrl from './samples/kick.mp3?url';
import bounceUrl from './samples/bounce.mp3?url';

export type SampleName =
  | 'whistleShort'
  | 'whistleLong'
  | 'crowdGoal'
  | 'crowdAmbience'
  | 'tackle'
  | 'kick'
  | 'bounce';

const URLS: Record<SampleName, string> = {
  whistleShort: whistleShortUrl,
  whistleLong: whistleLongUrl,
  crowdGoal: crowdGoalUrl,
  crowdAmbience: crowdAmbienceUrl,
  tackle: tackleUrl,
  kick: kickUrl,
  bounce: bounceUrl,
};

export interface PlayOpts {
  gain?: number;
  rate?: number;
}

/** A fired one-shot. `stop()` fades it out quickly instead of letting it ring. */
export interface SampleVoice {
  readonly name: SampleName;
  stop: (fadeSec?: number) => void;
}

/** Decoded buffers plus a tiny one-shot player over the master bus. */
export class SampleBank {
  private buffers = new Map<SampleName, AudioBuffer>();
  private started = false;
  private active = new Set<{ src: AudioBufferSourceNode; gain: GainNode; name: SampleName }>();

  constructor(
    private readonly ctx: AudioContext,
    private readonly dest: AudioNode,
  ) {}

  /** True once at least one sample decoded (the rest may still be in flight). */
  get hasAny(): boolean {
    return this.buffers.size > 0;
  }

  has(name: SampleName): boolean {
    return this.buffers.has(name);
  }

  /** Fetches and decodes every sample. Safe to call twice; never rejects. */
  async load(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await Promise.all(
      (Object.keys(URLS) as SampleName[]).map(async (name) => {
        try {
          const res = await fetch(URLS[name]);
          if (!res.ok) return;
          const bytes = await res.arrayBuffer();
          const buf = await this.ctx.decodeAudioData(bytes);
          this.buffers.set(name, buf);
        } catch {
          /* this one stays a synth voice */
        }
      }),
    );
  }

  /** Fires one sample. Returns a voice handle, or null when not decoded yet. */
  play(name: SampleName, opts: PlayOpts = {}): SampleVoice | null {
    const buf = this.buffers.get(name);
    if (!buf || this.ctx.state === 'closed') return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1;
    const g = this.ctx.createGain();
    g.gain.value = opts.gain ?? 1;
    src.connect(g);
    g.connect(this.dest);
    src.start();
    const entry = { src, gain: g, name };
    this.active.add(entry);
    const release = () => {
      this.active.delete(entry);
      try { src.disconnect(); } catch { /* already disconnected */ }
      try { g.disconnect(); } catch { /* already disconnected */ }
    };
    let stopped = false;
    const stop = (fadeSec = 0.5) => {
      if (stopped || this.ctx.state === 'closed') return;
      stopped = true;
      const t = this.ctx.currentTime;
      const fade = Math.max(0.05, fadeSec);
      try {
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + fade);
        src.stop(t + fade + 0.05);
      } catch {
        try { src.stop(); } catch { /* already stopped */ }
      }
      window.setTimeout(release, fade * 1000 + 120);
    };
    src.onended = () => {
      release();
    };
    return { name, stop };
  }

  /** Fades out every live one-shot of `name` (a no-op when none are playing). */
  stop(name: SampleName, fadeSec = 0.5): void {
    for (const entry of Array.from(this.active)) {
      if (entry.name !== name) continue;
      const t = this.ctx.currentTime;
      const fade = Math.max(0.05, fadeSec);
      try {
        entry.gain.gain.cancelScheduledValues(t);
        entry.gain.gain.setValueAtTime(Math.max(0.0001, entry.gain.gain.value), t);
        entry.gain.gain.exponentialRampToValueAtTime(0.0001, t + fade);
        entry.src.stop(t + fade + 0.05);
      } catch {
        try { entry.src.stop(); } catch { /* already stopped */ }
      }
      const doomed = entry;
      window.setTimeout(() => {
        this.active.delete(doomed);
        try { doomed.src.disconnect(); } catch { /* already disconnected */ }
        try { doomed.gain.disconnect(); } catch { /* already disconnected */ }
      }, fade * 1000 + 120);
    }
  }

  /** Starts a looping bed (the stadium crowd). Null when not decoded yet. */
  loop(name: SampleName, opts: PlayOpts = {}): (() => void) | null {
    const buf = this.buffers.get(name);
    if (!buf || this.ctx.state === 'closed') return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = opts.rate ?? 1;
    const g = this.ctx.createGain();
    g.gain.value = opts.gain ?? 1;
    src.connect(g);
    g.connect(this.dest);
    src.start();
    return () => {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
      src.disconnect();
      g.disconnect();
    };
  }

  /** Names decoded so far (debug + tests). */
  names(): string[] {
    return Array.from(this.buffers.keys()).sort();
  }
}
