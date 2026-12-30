export type LayerIndex = 0 | 1 | 2 | 3;

export interface LayerConfig {
  id: LayerIndex;
  name: string;
  color: string;
}

export const LAYERS: LayerConfig[] = [
  { id: 0, name: 'Bell Synth', color: '#ffffff' },
  { id: 1, name: 'Warm Pad', color: '#38bdf8' },
  { id: 2, name: 'Deep Bass', color: '#f59e0b' },
  { id: 3, name: 'Percussion', color: '#f43f5e' },
];

export const GRID_SIZE = 16;

// C Major Pentatonic intervals across octaves
const PENTATONIC_INTERVALS = [0, 2, 4, 7, 9];

export function rowToFrequency(row: number): number {
  const index = GRID_SIZE - 1 - row;
  const octave = Math.floor(index / PENTATONIC_INTERVALS.length);
  const semitone = PENTATONIC_INTERVALS[index % PENTATONIC_INTERVALS.length] + octave * 12;
  const midiNote = 48 + semitone; // Base C3
  return 440 * Math.pow(2, (midiNote - 69) / 12);
}

export class SynthEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-16, this.ctx.currentTime);
      this.compressor.ratio.setValueAtTime(4, this.ctx.currentTime);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(0.65, this.ctx.currentTime);

      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    return this.ctx;
  }

  public getCurrentTime(): number {
    return this.ensureContext().currentTime;
  }

  public triggerNote(layer: LayerIndex, row: number, time?: number): void {
    const ctx = this.ensureContext();
    if (!this.masterGain) return;

    const t = time ?? ctx.currentTime;
    const freq = rowToFrequency(row);

    switch (layer) {
      case 0:
        this.playBell(ctx, freq, t);
        break;
      case 1:
        this.playPad(ctx, freq, t);
        break;
      case 2:
        this.playBass(ctx, freq, t);
        break;
      case 3:
        this.playPercussion(ctx, freq, t);
        break;
    }
  }

  private playBell(ctx: AudioContext, freq: number, t: number): void {
    const osc = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const env = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);

    mod.type = 'triangle';
    mod.frequency.setValueAtTime(freq * 2, t);
    modGain.gain.setValueAtTime(freq * 0.45, t);
    modGain.gain.exponentialRampToValueAtTime(0.01, t + 0.3);

    env.gain.setValueAtTime(0.001, t);
    env.gain.linearRampToValueAtTime(0.24, t + 0.01);
    env.gain.exponentialRampToValueAtTime(0.001, t + 0.45);

    mod.connect(modGain);
    modGain.connect(osc.frequency);
    osc.connect(env);
    env.connect(this.masterGain!);

    osc.start(t);
    mod.start(t);
    osc.stop(t + 0.48);
    mod.stop(t + 0.48);
  }

  private playPad(ctx: AudioContext, freq: number, t: number): void {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, t);
    osc2.frequency.setValueAtTime(freq * 1.003, t);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1200, t);
    filter.frequency.exponentialRampToValueAtTime(380, t + 0.55);

    env.gain.setValueAtTime(0.001, t);
    env.gain.linearRampToValueAtTime(0.14, t + 0.05);
    env.gain.exponentialRampToValueAtTime(0.001, t + 0.6);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(env);
    env.connect(this.masterGain!);

    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + 0.62);
    osc2.stop(t + 0.62);
  }

  private playBass(ctx: AudioContext, freq: number, t: number): void {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq * 0.5, t);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, t);
    filter.frequency.exponentialRampToValueAtTime(120, t + 0.25);

    env.gain.setValueAtTime(0.001, t);
    env.gain.linearRampToValueAtTime(0.3, t + 0.01);
    env.gain.exponentialRampToValueAtTime(0.001, t + 0.28);

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.masterGain!);

    osc.start(t);
    osc.stop(t + 0.3);
  }

  private playPercussion(ctx: AudioContext, freq: number, t: number): void {
    if (freq < 280) {
      // Kick
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.14);

      env.gain.setValueAtTime(0.45, t);
      env.gain.exponentialRampToValueAtTime(0.001, t + 0.2);

      osc.connect(env);
      env.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.22);
    } else if (freq < 520) {
      // Snare / Tom
      this.playNoise(ctx, t, 0.14, 1100, 0.2);
    } else {
      // Hi-hat
      this.playNoise(ctx, t, 0.06, 5200, 0.15);
    }
  }

  private playNoise(
    ctx: AudioContext,
    t: number,
    duration: number,
    filterFreq: number,
    gainVal: number
  ): void {
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(filterFreq, t);

    const env = ctx.createGain();
    env.gain.setValueAtTime(gainVal, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + duration);

    noise.connect(filter);
    filter.connect(env);
    env.connect(this.masterGain!);

    noise.start(t);
    noise.stop(t + duration);
  }
}

export const synthEngine = new SynthEngine();
