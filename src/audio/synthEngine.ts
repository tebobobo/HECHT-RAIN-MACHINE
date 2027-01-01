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

export type Dl4Mode = 'vintage' | 'analog' | 'digital' | 'mod' | 'pingpong' | 'lofi';

export type KaossProgram = 'lead' | 'acid' | 'pad' | 'pluck';

export type MiniKaossFx = 'lpf' | 'hpf' | 'bpf';

export type JanusClipMode = 'sym' | 'asym' | 'octave';

export interface JanusParams {
  tremEnabled: boolean;
  fuzzEnabled: boolean;
  tremX: number;      // 0 - 1 (Rate)
  tremY: number;      // 0 - 1 (Depth)
  tremLevel: number;  // 0 - 1.5
  fuzzX: number;      // 0 - 1 (Tone)
  fuzzY: number;      // 0 - 1 (Gain/Drive)
  fuzzLevel: number;  // 0 - 1.5
  fuzzBlend: number;  // 0 - 1
  mode: JanusClipMode;
  bassBoost: boolean;
}

export interface DelayParams {
  enabled: boolean;
  mode: Dl4Mode;
  time: number;     // seconds (0.05 - 1.5)
  feedback: number; // 0 - 0.9
  tweak: number;    // 0 - 1 (modulation / tone)
  tweez: number;    // 0 - 1 (stereo / grit)
  mix: number;      // 0 - 1
}

export type ReverbMode = 'hall' | 'plate' | 'spring' | 'ambient' | 'shimmer' | 'mod';

export interface ReverbParams {
  enabled: boolean;
  freeze: boolean;
  mode: ReverbMode;
  decay: number;    // seconds (0.5 - 6.0)
  mix: number;      // 0 - 1
  output: number;   // 0 - 1.5
  low: number;      // -12 to +6 dB
  high: number;     // 800 to 12000 Hz
  thing1: number;   // 0 - 1 (pre-delay / shimmer / mod)
}

export const GRID_SIZE = 16;
const PENTATONIC_INTERVALS = [0, 2, 4, 7, 9];

export function rowToFrequency(row: number): number {
  const index = GRID_SIZE - 1 - row;
  const octave = Math.floor(index / PENTATONIC_INTERVALS.length);
  const semitone = PENTATONIC_INTERVALS[index % PENTATONIC_INTERVALS.length] + octave * 12;
  const midiNote = 48 + semitone;
  return 440 * Math.pow(2, (midiNote - 69) / 12);
}

export class SynthEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterMuted = false;
  private compressor: DynamicsCompressorNode | null = null;

  // Line 6 DL4 MkII Delay nodes
  private delayNode: DelayNode | null = null;
  private delayNodeR: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;
  private delayWet: GainNode | null = null;
  private delayDry: GainNode | null = null;
  private delayFilter: BiquadFilterNode | null = null;
  private delayLfo: OscillatorNode | null = null;
  private delayLfoGain: GainNode | null = null;
  private delayPannerL: StereoPannerNode | null = null;
  private delayPannerR: StereoPannerNode | null = null;

  // Empress Reverb nodes
  private reverbConvolver: ConvolverNode | null = null;
  private reverbPreDelay: DelayNode | null = null;
  private reverbLowFilter: BiquadFilterNode | null = null;
  private reverbHighFilter: BiquadFilterNode | null = null;
  private reverbWet: GainNode | null = null;
  private reverbDry: GainNode | null = null;
  private reverbOutput: GainNode | null = null;

  // Korg Mini Kaoss Pad LFO Filter FX nodes
  private mkpFilter: BiquadFilterNode | null = null;
  private mkpLfo: OscillatorNode | null = null;
  private mkpLfoGain: GainNode | null = null;
  private mkpDry: GainNode | null = null;
  private mkpWet: GainNode | null = null;
  private mkpOutput: GainNode | null = null;

  // Walrus Audio JANUS (Tremolo + Fuzz) nodes
  private janusTremGain: GainNode | null = null;
  private janusTremLfo: OscillatorNode | null = null;
  private janusTremLfoDepth: GainNode | null = null;
  private janusTremOut: GainNode | null = null;
  private janusFuzzDrive: GainNode | null = null;
  private janusFuzzShaper: WaveShaperNode | null = null;
  private janusFuzzTone: BiquadFilterNode | null = null;
  private janusFuzzBass: BiquadFilterNode | null = null;
  private janusFuzzDry: GainNode | null = null;
  private janusFuzzWet: GainNode | null = null;
  private janusFuzzOut: GainNode | null = null;

  private janusParams: JanusParams = {
    tremEnabled: false,
    fuzzEnabled: false,
    tremX: 0.45,
    tremY: 0.65,
    tremLevel: 1.0,
    fuzzX: 0.55,
    fuzzY: 0.5,
    fuzzLevel: 0.85,
    fuzzBlend: 0.75,
    mode: 'sym',
    bassBoost: false,
  };

  // Korg Kaossilator live X-Y synth nodes
  private kaossOsc: OscillatorNode | null = null;
  private kaossFilter: BiquadFilterNode | null = null;
  private kaossGain: GainNode | null = null;
  private kaossOutputLevel = 1.0;

  private delayParams: DelayParams = {
    enabled: false,
    mode: 'vintage',
    time: 0.35,
    feedback: 0.42,
    tweak: 0.35,
    tweez: 0.3,
    mix: 0.38,
  };
  private reverbParams: ReverbParams = {
    enabled: false,
    freeze: false,
    mode: 'hall',
    decay: 2.8,
    mix: 0.42,
    output: 1.0,
    low: 0,
    high: 6500,
    thing1: 0.35,
  };

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-16, this.ctx.currentTime);
      this.compressor.ratio.setValueAtTime(4, this.ctx.currentTime);
      this.compressor.connect(this.ctx.destination);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.masterMuted ? 0 : 0.65, this.ctx.currentTime);

      // --- Setup DL4 MkII Delay ---
      this.delayDry = this.ctx.createGain();
      this.delayWet = this.ctx.createGain();
      this.delayNode = this.ctx.createDelay(2.0);
      this.delayNodeR = this.ctx.createDelay(2.0);
      this.delayFeedback = this.ctx.createGain();
      this.delayFilter = this.ctx.createBiquadFilter();
      this.delayFilter.type = 'lowpass';
      this.delayFilter.frequency.setValueAtTime(2800, this.ctx.currentTime);

      this.delayLfo = this.ctx.createOscillator();
      this.delayLfoGain = this.ctx.createGain();
      this.delayLfo.frequency.setValueAtTime(0.8, this.ctx.currentTime);
      this.delayLfoGain.gain.setValueAtTime(0.002, this.ctx.currentTime);
      this.delayLfo.connect(this.delayLfoGain);
      this.delayLfoGain.connect(this.delayNode.delayTime);
      this.delayLfo.start();

      this.delayPannerL = this.ctx.createStereoPanner();
      this.delayPannerR = this.ctx.createStereoPanner();
      this.delayPannerL.pan.setValueAtTime(-0.7, this.ctx.currentTime);
      this.delayPannerR.pan.setValueAtTime(0.7, this.ctx.currentTime);

      const delayOut = this.ctx.createGain();

      this.masterGain.connect(this.delayDry);
      this.delayDry.connect(delayOut);

      this.masterGain.connect(this.delayNode);
      this.delayNode.connect(this.delayFilter);
      this.delayFilter.connect(this.delayFeedback);
      this.delayFeedback.connect(this.delayNode);

      // Stereo / Ping-pong tap
      this.delayFilter.connect(this.delayPannerL);
      this.delayPannerL.connect(this.delayWet);

      this.delayFilter.connect(this.delayNodeR);
      this.delayNodeR.connect(this.delayPannerR);
      this.delayPannerR.connect(this.delayWet);

      this.delayWet.connect(delayOut);

      // --- Setup Empress Reverb ---
      this.reverbDry = this.ctx.createGain();
      this.reverbWet = this.ctx.createGain();
      this.reverbOutput = this.ctx.createGain();
      this.reverbPreDelay = this.ctx.createDelay(0.5);
      this.reverbLowFilter = this.ctx.createBiquadFilter();
      this.reverbLowFilter.type = 'lowshelf';
      this.reverbLowFilter.frequency.setValueAtTime(220, this.ctx.currentTime);
      this.reverbHighFilter = this.ctx.createBiquadFilter();
      this.reverbHighFilter.type = 'lowpass';
      this.reverbHighFilter.frequency.setValueAtTime(6500, this.ctx.currentTime);

      this.reverbConvolver = this.ctx.createConvolver();
      this.buildReverbIR(this.reverbParams.decay, this.reverbParams.mode, this.reverbParams.thing1);

      delayOut.connect(this.reverbDry);
      this.reverbDry.connect(this.reverbOutput);

      delayOut.connect(this.reverbPreDelay);
      this.reverbPreDelay.connect(this.reverbConvolver);
      this.reverbConvolver.connect(this.reverbLowFilter);
      this.reverbLowFilter.connect(this.reverbHighFilter);
      this.reverbHighFilter.connect(this.reverbWet);
      this.reverbWet.connect(this.reverbOutput);

      // --- Setup Korg Mini Kaoss Pad LFO Filter ---
      this.mkpDry = this.ctx.createGain();
      this.mkpWet = this.ctx.createGain();
      this.mkpOutput = this.ctx.createGain();
      this.mkpFilter = this.ctx.createBiquadFilter();
      this.mkpFilter.type = 'lowpass';
      this.mkpFilter.frequency.setValueAtTime(1400, this.ctx.currentTime);
      this.mkpFilter.Q.setValueAtTime(2.5, this.ctx.currentTime);

      this.mkpLfo = this.ctx.createOscillator();
      this.mkpLfo.type = 'sine';
      this.mkpLfo.frequency.setValueAtTime(2.5, this.ctx.currentTime);
      this.mkpLfoGain = this.ctx.createGain();
      this.mkpLfoGain.gain.setValueAtTime(0, this.ctx.currentTime);
      this.mkpLfo.connect(this.mkpLfoGain);
      this.mkpLfoGain.connect(this.mkpFilter.frequency);
      this.mkpLfo.start();

      this.mkpDry.gain.setValueAtTime(1, this.ctx.currentTime);
      this.mkpWet.gain.setValueAtTime(0, this.ctx.currentTime);
      this.mkpOutput.gain.setValueAtTime(1, this.ctx.currentTime);

      this.reverbOutput.connect(this.mkpDry);
      this.mkpDry.connect(this.mkpOutput);

      this.reverbOutput.connect(this.mkpFilter);
      this.mkpFilter.connect(this.mkpWet);
      this.mkpWet.connect(this.mkpOutput);

      // --- Setup Walrus Audio JANUS (Tremolo -> Fuzz) ---
      this.janusTremGain = this.ctx.createGain();
      this.janusTremGain.gain.setValueAtTime(1, this.ctx.currentTime);
      this.janusTremLfo = this.ctx.createOscillator();
      this.janusTremLfo.type = 'sine';
      this.janusTremLfo.frequency.setValueAtTime(5, this.ctx.currentTime);
      this.janusTremLfoDepth = this.ctx.createGain();
      this.janusTremLfoDepth.gain.setValueAtTime(0, this.ctx.currentTime);
      this.janusTremLfo.connect(this.janusTremLfoDepth);
      this.janusTremLfoDepth.connect(this.janusTremGain.gain);
      this.janusTremLfo.start();

      this.janusTremOut = this.ctx.createGain();
      this.mkpOutput.connect(this.janusTremGain);
      this.janusTremGain.connect(this.janusTremOut);

      this.janusFuzzDrive = this.ctx.createGain();
      this.janusFuzzShaper = this.ctx.createWaveShaper();
      this.janusFuzzShaper.oversample = '2x';
      this.buildJanusClipCurve('sym', 0.5);

      this.janusFuzzTone = this.ctx.createBiquadFilter();
      this.janusFuzzTone.type = 'lowpass';
      this.janusFuzzTone.frequency.setValueAtTime(3200, this.ctx.currentTime);

      this.janusFuzzBass = this.ctx.createBiquadFilter();
      this.janusFuzzBass.type = 'lowshelf';
      this.janusFuzzBass.frequency.setValueAtTime(160, this.ctx.currentTime);
      this.janusFuzzBass.gain.setValueAtTime(0, this.ctx.currentTime);

      this.janusFuzzDry = this.ctx.createGain();
      this.janusFuzzWet = this.ctx.createGain();
      this.janusFuzzOut = this.ctx.createGain();

      this.janusTremOut.connect(this.janusFuzzDry);
      this.janusFuzzDry.connect(this.janusFuzzOut);

      this.janusTremOut.connect(this.janusFuzzDrive);
      this.janusFuzzDrive.connect(this.janusFuzzShaper);
      this.janusFuzzShaper.connect(this.janusFuzzTone);
      this.janusFuzzTone.connect(this.janusFuzzBass);
      this.janusFuzzBass.connect(this.janusFuzzWet);
      this.janusFuzzWet.connect(this.janusFuzzOut);

      this.janusFuzzOut.connect(this.compressor);

      this.applyDelayParams();
      this.applyReverbParams();
      this.applyJanusParams();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    return this.ctx;
  }

  private buildReverbIR(decaySec: number, mode: ReverbMode, thing1: number): void {
    if (!this.ctx || !this.reverbConvolver) return;
    const rate = this.ctx.sampleRate;
    const length = Math.max(1, Math.floor(rate * decaySec));
    const impulse = this.ctx.createBuffer(2, length, rate);

    const power =
      mode === 'plate'
        ? 1.5
        : mode === 'spring'
          ? 2.6
          : mode === 'ambient'
            ? 1.05
            : mode === 'shimmer'
              ? 1.25
              : 1.75;

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const progress = i / length;
        const env = Math.pow(1 - progress, power);
        // Quick 4ms fade-in so reverb blooms smoothly without clicks
        const attack = Math.min(1, i / (rate * 0.004));
        let sample = (Math.random() * 2 - 1) * env * attack;
        if (mode === 'shimmer') {
          sample *= 0.65 + 0.35 * Math.sin((i / rate) * Math.PI * 2 * (523.25 + thing1 * 523.25));
        } else if (mode === 'spring') {
          sample *= 0.7 + 0.3 * Math.sin((i / rate) * 190);
        } else if (mode === 'mod') {
          sample *= 0.75 + 0.25 * Math.sin((i / rate) * Math.PI * 2 * (1.2 + thing1 * 3.5));
        }
        data[i] = sample;
      }
    }
    this.reverbConvolver.normalize = true;
    this.reverbConvolver.buffer = impulse;
  }

  public setDelay(params: DelayParams): void {
    this.delayParams = params;
    this.applyDelayParams();
  }

  private applyDelayParams(): void {
    if (
      !this.ctx ||
      !this.delayNode ||
      !this.delayNodeR ||
      !this.delayFeedback ||
      !this.delayWet ||
      !this.delayDry ||
      !this.delayFilter ||
      !this.delayLfoGain ||
      !this.delayPannerL ||
      !this.delayPannerR
    ) {
      return;
    }
    const t = this.ctx.currentTime;
    const { enabled, mode, time, feedback, tweak, tweez, mix } = this.delayParams;

    this.delayNode.delayTime.setTargetAtTime(time, t, 0.02);
    this.delayNodeR.delayTime.setTargetAtTime(
      mode === 'pingpong' ? Math.min(1.8, time * 0.5) : 0.01,
      t,
      0.02
    );

    // Filter & modulation character per DL4 MkII mode
    let cutoff = 4500;
    let modDepth = 0;
    let panAmount = 0.25 * tweez;

    if (mode === 'vintage') {
      cutoff = 2200 + tweak * 1800;
      modDepth = 0.0025 * tweak;
    } else if (mode === 'analog') {
      cutoff = 1400 + tweak * 1200;
      modDepth = 0.001 * tweak;
    } else if (mode === 'digital') {
      cutoff = 12000;
      modDepth = 0;
    } else if (mode === 'mod') {
      cutoff = 5000;
      modDepth = 0.006 * tweak;
    } else if (mode === 'pingpong') {
      cutoff = 4200 + tweak * 3000;
      panAmount = 0.85 * (0.4 + 0.6 * tweez);
    } else if (mode === 'lofi') {
      cutoff = 950 + tweak * 900;
      modDepth = 0.004 * tweez;
    }

    this.delayFilter.frequency.setTargetAtTime(cutoff, t, 0.02);
    this.delayLfoGain.gain.setTargetAtTime(modDepth, t, 0.02);
    this.delayPannerL.pan.setTargetAtTime(-panAmount, t, 0.02);
    this.delayPannerR.pan.setTargetAtTime(panAmount, t, 0.02);

    this.delayFeedback.gain.setTargetAtTime(enabled ? feedback : 0, t, 0.02);
    this.delayWet.gain.setTargetAtTime(enabled ? mix : 0, t, 0.02);
    this.delayDry.gain.setTargetAtTime(1, t, 0.02);
  }

  public setReverb(params: ReverbParams): void {
    const irChanged =
      Math.abs(params.decay - this.reverbParams.decay) > 0.1 ||
      params.mode !== this.reverbParams.mode;
    this.reverbParams = params;
    if (irChanged && this.ctx) {
      this.buildReverbIR(params.decay, params.mode, params.thing1);
    }
    this.applyReverbParams();
  }

  private applyReverbParams(): void {
    if (
      !this.ctx ||
      !this.reverbWet ||
      !this.reverbDry ||
      !this.reverbOutput ||
      !this.reverbPreDelay ||
      !this.reverbLowFilter ||
      !this.reverbHighFilter
    ) {
      return;
    }
    const t = this.ctx.currentTime;
    const { enabled, freeze, mix, output, low, high, thing1 } = this.reverbParams;

    this.reverbPreDelay.delayTime.setTargetAtTime(thing1 * 0.12, t, 0.02);
    this.reverbLowFilter.gain.setTargetAtTime(low, t, 0.02);
    this.reverbHighFilter.frequency.setTargetAtTime(high, t, 0.02);

    const wetMix = enabled ? (freeze ? 1.0 : mix) : 0;
    // True dry/wet crossfade + makeup gain so ConvolverNode reverb is lush & clearly audible
    const dryLevel = enabled ? (freeze ? 0.25 : 1 - wetMix * 0.85) : 1;
    const wetLevel = enabled ? (freeze ? 3.4 : wetMix * 2.6) : 0;

    this.reverbWet.gain.setTargetAtTime(wetLevel, t, 0.02);
    this.reverbDry.gain.setTargetAtTime(dryLevel, t, 0.02);
    this.reverbOutput.gain.setTargetAtTime(enabled ? output : 1, t, 0.02);
  }

  private buildJanusClipCurve(mode: JanusClipMode, driveNorm: number): void {
    if (!this.janusFuzzShaper) return;
    const n = 1024;
    const curve = new Float32Array(n);
    const k = 4 + driveNorm * 45;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      if (mode === 'asym') {
        curve[i] = x >= 0 ? Math.tanh(x * k) : Math.tanh(x * (k * 0.45));
      } else if (mode === 'octave') {
        curve[i] = Math.tanh(Math.abs(x) * k * 0.85) - 0.25;
      } else {
        curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
      }
    }
    this.janusFuzzShaper.curve = curve;
  }

  public setJanus(params: JanusParams): void {
    const curveChanged =
      params.mode !== this.janusParams.mode ||
      Math.abs(params.fuzzY - this.janusParams.fuzzY) > 0.05;
    this.janusParams = params;
    if (curveChanged && this.ctx) {
      this.buildJanusClipCurve(params.mode, params.fuzzY);
    }
    this.applyJanusParams();
  }

  private applyJanusParams(): void {
    if (
      !this.ctx ||
      !this.janusTremGain ||
      !this.janusTremLfo ||
      !this.janusTremLfoDepth ||
      !this.janusTremOut ||
      !this.janusFuzzDrive ||
      !this.janusFuzzTone ||
      !this.janusFuzzBass ||
      !this.janusFuzzDry ||
      !this.janusFuzzWet ||
      !this.janusFuzzOut
    ) {
      return;
    }
    const t = this.ctx.currentTime;
    const p = this.janusParams;

    // Tremolo section
    const tremRate = 0.8 + p.tremX * 13.2; // 0.8 Hz - 14 Hz
    const tremDepth = p.tremEnabled ? p.tremY * 0.48 : 0;
    const tremBaseGain = p.tremEnabled ? Math.max(0.45, 1 - tremDepth) : 1;
    this.janusTremLfo.frequency.setTargetAtTime(tremRate, t, 0.02);
    this.janusTremLfoDepth.gain.setTargetAtTime(tremDepth, t, 0.02);
    this.janusTremGain.gain.setTargetAtTime(tremBaseGain, t, 0.02);
    this.janusTremOut.gain.setTargetAtTime(p.tremEnabled ? p.tremLevel : 1, t, 0.02);

    // Fuzz section
    const drive = 1 + p.fuzzY * 4.5;
    const toneHz = 450 + p.fuzzX * 5500;
    this.janusFuzzDrive.gain.setTargetAtTime(drive, t, 0.02);
    this.janusFuzzTone.frequency.setTargetAtTime(toneHz, t, 0.02);
    this.janusFuzzBass.gain.setTargetAtTime(p.bassBoost ? 7 : 0, t, 0.02);

    if (p.fuzzEnabled) {
      this.janusFuzzWet.gain.setTargetAtTime(p.fuzzBlend * 0.55, t, 0.02);
      this.janusFuzzDry.gain.setTargetAtTime(1 - p.fuzzBlend * 0.75, t, 0.02);
      this.janusFuzzOut.gain.setTargetAtTime(p.fuzzLevel, t, 0.02);
    } else {
      this.janusFuzzWet.gain.setTargetAtTime(0, t, 0.02);
      this.janusFuzzDry.gain.setTargetAtTime(1, t, 0.02);
      this.janusFuzzOut.gain.setTargetAtTime(1, t, 0.02);
    }
  }

  public setMiniKaoss(
    active: boolean,
    x: number,
    y: number,
    fx: MiniKaossFx,
    mix = 0.85,
    output = 1.0
  ): void {
    if (
      !this.ctx ||
      !this.mkpFilter ||
      !this.mkpLfo ||
      !this.mkpLfoGain ||
      !this.mkpDry ||
      !this.mkpWet ||
      !this.mkpOutput
    ) {
      return;
    }
    const t = this.ctx.currentTime;
    const cx = Math.min(1, Math.max(0, x));
    const cy = Math.min(1, Math.max(0, y));

    if (!active) {
      this.mkpLfoGain.gain.setTargetAtTime(0, t, 0.025);
      this.mkpWet.gain.setTargetAtTime(0, t, 0.025);
      this.mkpDry.gain.setTargetAtTime(1, t, 0.025);
      this.mkpOutput.gain.setTargetAtTime(1, t, 0.025);
      return;
    }

    this.mkpFilter.type = fx === 'hpf' ? 'highpass' : fx === 'bpf' ? 'bandpass' : 'lowpass';

    // X controls LFO rate (0.3 Hz to 14 Hz), Y controls LFO depth + filter resonance
    const lfoRate = 0.3 * Math.pow(46, cx);
    const baseFreq = fx === 'hpf' ? 950 : fx === 'bpf' ? 1200 : 1800;
    const lfoDepth = 150 + cy * 1650;
    const q = 1.2 + cy * 9.5;

    this.mkpFilter.frequency.setTargetAtTime(baseFreq, t, 0.02);
    this.mkpFilter.Q.setTargetAtTime(q, t, 0.02);
    this.mkpLfo.frequency.setTargetAtTime(lfoRate, t, 0.02);
    this.mkpLfoGain.gain.setTargetAtTime(lfoDepth, t, 0.02);

    this.mkpWet.gain.setTargetAtTime(mix, t, 0.02);
    this.mkpDry.gain.setTargetAtTime(1 - mix * 0.9, t, 0.02);
    this.mkpOutput.gain.setTargetAtTime(output, t, 0.02);
  }

  public startKaoss(x: number, y: number, program: KaossProgram): void {
    const ctx = this.ensureContext();
    if (!this.masterGain) return;
    this.stopKaoss();

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type =
      program === 'acid'
        ? 'square'
        : program === 'pad'
          ? 'triangle'
          : program === 'pluck'
            ? 'sine'
            : 'sawtooth';

    filter.type = 'lowpass';
    filter.Q.setValueAtTime(program === 'acid' ? 12 : 4, t);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.28 * this.kaossOutputLevel, t + 0.02);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    this.kaossOsc = osc;
    this.kaossFilter = filter;
    this.kaossGain = gain;

    this.moveKaoss(x, y, program);
    osc.start(t);
  }

  public moveKaoss(x: number, y: number, program: KaossProgram): void {
    if (!this.ctx || !this.kaossOsc || !this.kaossFilter) return;
    const t = this.ctx.currentTime;
    const clampedX = Math.min(1, Math.max(0, x));
    const clampedY = Math.min(1, Math.max(0, y));

    // Quantize X to 2 octaves of pentatonic scale
    const step = Math.floor(clampedX * 11);
    const octave = Math.floor(step / PENTATONIC_INTERVALS.length);
    const semitone = PENTATONIC_INTERVALS[step % PENTATONIC_INTERVALS.length] + octave * 12;
    const midi = (program === 'acid' ? 36 : 48) + semitone;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);

    const cutoff = 250 + Math.pow(clampedY, 2) * 7500;

    this.kaossOsc.frequency.setTargetAtTime(freq, t, 0.015);
    this.kaossFilter.frequency.setTargetAtTime(cutoff, t, 0.015);
  }

  public setKaossOutput(level: number): void {
    this.kaossOutputLevel = level;
    if (this.ctx && this.kaossGain) {
      this.kaossGain.gain.setTargetAtTime(0.28 * level, this.ctx.currentTime, 0.02);
    }
  }

  public stopKaoss(): void {
    if (!this.ctx || !this.kaossOsc || !this.kaossGain) return;
    const t = this.ctx.currentTime;
    this.kaossGain.gain.setTargetAtTime(0.0001, t, 0.03);
    const oldOsc = this.kaossOsc;
    setTimeout(() => {
      try {
        oldOsc.stop();
        oldOsc.disconnect();
      } catch {
        // ignore already stopped
      }
    }, 120);
    this.kaossOsc = null;
    this.kaossFilter = null;
    this.kaossGain = null;
  }

  public setMasterMuted(muted: boolean): void {
    this.masterMuted = muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.65, this.ctx.currentTime, 0.015);
    }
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
      this.playNoise(ctx, t, 0.14, 1100, 0.2);
    } else {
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
