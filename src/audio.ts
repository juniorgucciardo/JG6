import { createAudio, type AudioManager } from '@pillowfort/web-kit/audio';
import type { MusicGenre } from './types';

const GENRE_TRACKS: Record<MusicGenre, string> = {
  eletronica: 'assets/audio/bgm_eletronica.mp3',
  rock: 'assets/audio/bgm_rock.mp3',
  hiphop: 'assets/audio/bgm_hiphop.mp3',
};

export const GENRE_LABELS: Record<MusicGenre, string> = {
  eletronica: 'ELETRÔNICA',
  rock: 'ROCK',
  hiphop: 'HIP-HOP',
};

export class RacingAudio {
  private manager: AudioManager;
  private genre: MusicGenre = 'eletronica';
  private loaded = false;
  private synthsReady = false;
  private bgmStarted = false;

  // Continuous synth nodes
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  private driftGain: GainNode | null = null;
  private driftFilter: BiquadFilterNode | null = null;

  private sirenOsc: OscillatorNode | null = null;
  private sirenGain: GainNode | null = null;
  private sirenPhase = 0;

  private heliRotorFilter: BiquadFilterNode | null = null;
  private heliRotorGain: GainNode | null = null;

  private wheelieScrapeFilter: BiquadFilterNode | null = null;
  private wheelieScrapeGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;

  constructor() {
    this.manager = createAudio({
      bgmVolume: 0.48,
      sfxVolume: 0.65,
      muteStorageKey: 'asfalto_quente_mute',
    });
  }

  public async preload(): Promise<void> {
    if (this.loaded) return;
    await this.manager.load(GENRE_TRACKS);
    this.loaded = true;
  }

  public unlock(): void {
    this.manager.unlock();
    if (!this.synthsReady && this.manager.context && this.manager.sfxGain) {
      this.initContinuousSynths(this.manager.context, this.manager.sfxGain);
    }
    if (!this.bgmStarted && this.loaded) {
      this.playCurrentGenre();
    }
  }

  public getGenre(): MusicGenre {
    return this.genre;
  }

  public setGenre(genre: MusicGenre): void {
    this.genre = genre;
    if (this.manager.context && this.loaded) {
      this.playCurrentGenre();
    }
  }

  public cycleGenre(): MusicGenre {
    const order: MusicGenre[] = ['eletronica', 'rock', 'hiphop'];
    const idx = (order.indexOf(this.genre) + 1) % order.length;
    this.setGenre(order[idx]);
    return this.genre;
  }

  private playCurrentGenre(): void {
    this.bgmStarted = true;
    this.manager.playBgm(this.genre, { loop: true, volume: 0.52, fadeMs: 350 });
  }

  public isMuted(): boolean {
    return this.manager.isMuted();
  }

  public toggleMute(): boolean {
    this.manager.toggleMute();
    return this.manager.isMuted();
  }

  private initContinuousSynths(ctx: AudioContext, dest: GainNode): void {
    this.synthsReady = true;

    // Shared white noise buffer for drift & turbo whooshes
    const len = ctx.sampleRate * 2;
    this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // 1. Sportbike Engine (dual sawtooth/triangle through resonant lowpass)
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 320;
    this.engineFilter.Q.value = 3.2;

    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0.0001;

    this.engineOsc1 = ctx.createOscillator();
    this.engineOsc1.type = 'sawtooth';
    this.engineOsc1.frequency.value = 72;

    this.engineOsc2 = ctx.createOscillator();
    this.engineOsc2.type = 'triangle';
    this.engineOsc2.frequency.value = 144;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.55;

    this.engineOsc1.connect(this.engineFilter);
    this.engineOsc2.connect(subGain);
    subGain.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(dest);

    this.engineOsc1.start();
    this.engineOsc2.start();

    // 2. Tire Drift Screech
    const driftSrc = ctx.createBufferSource();
    driftSrc.buffer = this.noiseBuffer;
    driftSrc.loop = true;

    this.driftFilter = ctx.createBiquadFilter();
    this.driftFilter.type = 'bandpass';
    this.driftFilter.frequency.value = 1550;
    this.driftFilter.Q.value = 6.5;

    this.driftGain = ctx.createGain();
    this.driftGain.gain.value = 0.0001;

    driftSrc.connect(this.driftFilter);
    this.driftFilter.connect(this.driftGain);
    this.driftGain.connect(dest);
    driftSrc.start();

    // 3. Police Siren
    this.sirenOsc = ctx.createOscillator();
    this.sirenOsc.type = 'triangle';
    this.sirenOsc.frequency.value = 740;

    this.sirenGain = ctx.createGain();
    this.sirenGain.gain.value = 0.0001;

    this.sirenOsc.connect(this.sirenGain);
    this.sirenGain.connect(dest);
    this.sirenOsc.start();

    // 4. Subtle Helicopter Rotor Chop (filtered noise modulated by ~13 Hz blade LFO)
    const heliSrc = ctx.createBufferSource();
    heliSrc.buffer = this.noiseBuffer;
    heliSrc.loop = true;

    this.heliRotorFilter = ctx.createBiquadFilter();
    this.heliRotorFilter.type = 'lowpass';
    this.heliRotorFilter.frequency.value = 125;
    this.heliRotorFilter.Q.value = 2.4;

    const chopGain = ctx.createGain();
    chopGain.gain.value = 0.55;

    const chopLfo = ctx.createOscillator();
    chopLfo.type = 'sine';
    chopLfo.frequency.value = 13.2;
    const chopDepth = ctx.createGain();
    chopDepth.gain.value = 0.42;
    chopLfo.connect(chopDepth);
    chopDepth.connect(chopGain.gain);

    this.heliRotorGain = ctx.createGain();
    this.heliRotorGain.gain.value = 0.0001;

    heliSrc.connect(this.heliRotorFilter);
    this.heliRotorFilter.connect(chopGain);
    chopGain.connect(this.heliRotorGain);
    this.heliRotorGain.connect(dest);

    heliSrc.start();
    chopLfo.start();

    // 5. Subtle Wheelie Tail-Scrape (high bandpass-filtered noise, active only near flip limit on asphalt)
    const scrapeSrc = ctx.createBufferSource();
    scrapeSrc.buffer = this.noiseBuffer;
    scrapeSrc.loop = true;

    this.wheelieScrapeFilter = ctx.createBiquadFilter();
    this.wheelieScrapeFilter.type = 'bandpass';
    this.wheelieScrapeFilter.frequency.value = 2800;
    this.wheelieScrapeFilter.Q.value = 4.2;

    this.wheelieScrapeGain = ctx.createGain();
    this.wheelieScrapeGain.gain.value = 0.0001;

    scrapeSrc.connect(this.wheelieScrapeFilter);
    this.wheelieScrapeFilter.connect(this.wheelieScrapeGain);
    this.wheelieScrapeGain.connect(dest);
    scrapeSrc.start();
  }

  public stopWheelieScrape(): void {
    const ctx = this.manager.context;
    if (!ctx || !this.wheelieScrapeGain) return;
    this.wheelieScrapeGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.02);
  }

  public updateContinuous(
    dt: number,
    active: boolean,
    speedNorm: number,
    drifting: boolean,
    turboActive: boolean,
    policeProximity: number,
    tunnelMix = 0,
    heliLevel = 0,
    wheelieScrape = 0
  ): void {
    const ctx = this.manager.context;
    if (!ctx || !this.synthsReady || !this.engineGain || !this.engineOsc1 || !this.engineOsc2 || !this.engineFilter) {
      return;
    }

    const now = ctx.currentTime;
    if (!active) {
      this.engineGain.gain.setTargetAtTime(0.0001, now, 0.08);
      this.driftGain?.gain.setTargetAtTime(0.0001, now, 0.05);
      this.sirenGain?.gain.setTargetAtTime(0.0001, now, 0.08);
      this.heliRotorGain?.gain.setTargetAtTime(0.0001, now, 0.08);
      this.wheelieScrapeGain?.gain.setTargetAtTime(0.0001, now, 0.02);
      return;
    }

    const tMix = Math.max(0, Math.min(1, tunnelMix));

    // Simulate 5-gear RPM sawtooth curve; slightly deeper & muffled with tunnel resonance when inside a tunnel
    const gearPos = (speedNorm * 4.4) % 1.0;
    const rawFreq = 68 + speedNorm * 135 + gearPos * 55 + (turboActive ? 45 : 0);
    const baseFreq = rawFreq * (1 - tMix * 0.085);
    this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.04);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.99, now, 0.04);
    const rawCutoff = 280 + speedNorm * 1200 + (turboActive ? 900 : 0);
    this.engineFilter.frequency.setTargetAtTime(rawCutoff * (1 - tMix * 0.44), now, 0.06);
    this.engineFilter.Q.setTargetAtTime(3.2 + tMix * 2.4, now, 0.08);
    this.engineGain.gain.setTargetAtTime(
      0.065 + speedNorm * 0.075 + (turboActive ? 0.04 : 0),
      now,
      0.05
    );

    // Drift screech
    if (this.driftGain && this.driftFilter) {
      const targetDrift = drifting && speedNorm > 0.25 ? 0.095 : 0.0001;
      this.driftGain.gain.setTargetAtTime(targetDrift, now, 0.04);
      this.driftFilter.frequency.setTargetAtTime(1400 + speedNorm * 480, now, 0.05);
    }

    // Police siren wail
    if (this.sirenOsc && this.sirenGain) {
      this.sirenPhase += dt * 4.2;
      const wail = 690 + Math.sin(this.sirenPhase) * 240;
      this.sirenOsc.frequency.setTargetAtTime(wail, now, 0.03);
      const targetSiren = policeProximity > 0.05 ? policeProximity * 0.055 : 0.0001;
      this.sirenGain.gain.setTargetAtTime(targetSiren, now, 0.08);
    }

    // Helicopter rotor audio (muffled & lowered inside tunnels, restored smoothly on exit)
    if (this.heliRotorGain && this.heliRotorFilter) {
      const hLvl = Math.max(0, Math.min(1, heliLevel));
      const targetHeliGain = hLvl > 0.01 ? hLvl * 0.045 : 0.0001;
      this.heliRotorGain.gain.setTargetAtTime(targetHeliGain, now, 0.12);
      this.heliRotorFilter.frequency.setTargetAtTime(130 - tMix * 75, now, 0.12);
    }

    // Wheelie tail-scrape audio (high bandpass-filtered noise scaling near flip limit)
    if (this.wheelieScrapeGain && this.wheelieScrapeFilter) {
      const sc = Math.max(0, Math.min(1, wheelieScrape));
      if (sc > 0.01) {
        const targetScrape = 0.02 + sc * 0.055;
        this.wheelieScrapeGain.gain.setTargetAtTime(targetScrape, now, 0.03);
        this.wheelieScrapeFilter.frequency.setTargetAtTime(2400 + sc * 1500, now, 0.03);
      } else {
        this.wheelieScrapeGain.gain.setTargetAtTime(0.0001, now, 0.02);
      }
    }
  }

  public playTurboBurst(): void {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest || !this.noiseBuffer) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(2200, now + 0.35);
    filter.Q.value = 1.8;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + 0.58);
  }

  public playPickup(): void {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest) return;

    const now = ctx.currentTime;
    const notes = [587.33, 880, 1174.66];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.045);
      g.gain.setValueAtTime(0.14, now + i * 0.045);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.045 + 0.16);
      osc.connect(g);
      g.connect(dest);
      osc.start(now + i * 0.045);
      osc.stop(now + i * 0.045 + 0.18);
    });
  }

  public playPerfectLand(): void {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.04);
      g.gain.setValueAtTime(0.16, now + i * 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.04 + 0.24);
      osc.connect(g);
      g.connect(dest);
      osc.start(now + i * 0.04);
      osc.stop(now + i * 0.04 + 0.26);
    });
  }

  public playNearMiss(): void {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest || !this.noiseBuffer) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.22);
    filter.Q.value = 3.0;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + 0.26);
  }

  public playBounce(): void {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.14);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playGraze(): void {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest || !this.noiseBuffer) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 1800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + 0.22);
  }

  public playCrash(): void {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.38);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.45);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.26, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      src.connect(ng);
      ng.connect(dest);
      src.start(now);
      src.stop(now + 0.36);
    }
  }

  public playCountdownBeep(isGo: boolean): void {
    const ctx = this.manager.context;
    const dest = this.manager.sfxGain;
    if (!ctx || !dest) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = isGo ? 'sawtooth' : 'triangle';
    const freq = isGo ? 880 : 440;
    const dur = isGo ? 0.36 : 0.16;
    osc.frequency.setValueAtTime(freq, now);
    if (isGo) {
      osc.frequency.exponentialRampToValueAtTime(1174.66, now + 0.08);
    }
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(isGo ? 0.2 : 0.15, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  public dispose(): void {
    this.manager.dispose();
  }
}
