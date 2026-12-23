/**
 * 升级版纯 WebAudio 音频引擎（零外部音频文件依赖，支持独立 BGM/SFX 开关与触感震动）。
 * - BGM：温柔循环田园五声音阶木琴拨弦 + 柔和低音律动，不刺耳、极小内存；
 * - SFX：派车、阻挡、五声音阶递增连击、满载冲刺、Fever 爆发、复活、胜利、失败等完整音效。
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private bgmTimer: ReturnType<typeof setInterval> | null = null;
  private bgmStep = 0;

  bgmEnabled = true;
  sfxEnabled = true;
  hapticEnabled = true;

  get enabled(): boolean {
    return this.sfxEnabled;
  }
  set enabled(v: boolean) {
    this.sfxEnabled = v;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  unlockAndStartBgm(): void {
    this.ensureContext();
    this.startBgm();
  }

  setBgmEnabled(enabled: boolean): void {
    this.bgmEnabled = enabled;
    if (enabled) {
      this.startBgm();
    } else {
      this.stopBgm();
    }
  }

  setSfxEnabled(enabled: boolean): void {
    this.sfxEnabled = enabled;
  }

  setHapticEnabled(enabled: boolean): void {
    this.hapticEnabled = enabled;
  }

  startBgm(): void {
    if (!this.bgmEnabled || this.bgmTimer !== null || typeof window === 'undefined') return;
    // 轻快田园 C 大调五声循环（每拍 310ms，温柔木琴音色）
    const melody = [
      523.25, 0, 659.25, 587.33, 523.25, 0, 440.0, 0,
      392.0, 0, 440.0, 523.25, 659.25, 0, 587.33, 0,
      523.25, 659.25, 783.99, 0, 659.25, 587.33, 523.25, 0,
      440.0, 392.0, 440.0, 0, 523.25, 0, 0, 0,
    ];
    const bass = [261.63, 261.63, 196.0, 196.0, 220.0, 220.0, 196.0, 196.0];
    this.bgmTimer = setInterval(() => {
      if (!this.bgmEnabled || !this.ctx || this.ctx.state !== 'running') return;
      const step = this.bgmStep++ % melody.length;
      const mFreq = melody[step];
      if (mFreq > 0) {
        this.playRawTone(mFreq, mFreq * 0.995, 0.24, 'triangle', 0.026, 0);
      }
      if (step % 4 === 0) {
        const bFreq = bass[Math.floor(step / 4) % bass.length];
        this.playRawTone(bFreq, bFreq, 0.42, 'sine', 0.024, 0);
      }
    }, 310);
  }

  stopBgm(): void {
    if (this.bgmTimer !== null) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  private playRawTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'sine',
    gainPeak = 0.14,
    delay = 0
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'sine',
    gainPeak = 0.14,
    delay = 0
  ): void {
    if (!this.sfxEnabled) return;
    if (!this.ensureContext()) return;
    this.playRawTone(freqStart, freqEnd, duration, type, gainPeak, delay);
  }

  playClick(): void {
    this.playTone(620, 780, 0.055, 'sine', 0.08);
  }

  playDispatch(): void {
    this.playTone(340, 580, 0.11, 'triangle', 0.14);
    this.playTone(510, 680, 0.07, 'sine', 0.06, 0.03);
  }

  playBlocked(): void {
    this.playTone(170, 95, 0.12, 'sawtooth', 0.085);
    this.playTone(130, 80, 0.10, 'triangle', 0.075, 0.08);
  }

  playCollect(combo: number, isFever = false): void {
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.5, 1567.98];
    const f = scale[Math.min(scale.length - 1, Math.max(0, (combo - 1) % scale.length))];
    const boost = isFever ? 1.12 : 1;
    this.playTone(f * boost, f * 1.2 * boost, 0.10, 'sine', 0.13);
    if (isFever) {
      this.playTone(f * 1.5, f * 1.6, 0.08, 'triangle', 0.05, 0.02);
    }
  }

  playFeverStart(): void {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
      this.playTone(f, f * 1.06, 0.22, 'triangle', 0.14, i * 0.05);
    });
  }

  playFullExit(): void {
    this.playTone(523.25, 659.25, 0.10, 'triangle', 0.13, 0);
    this.playTone(659.25, 783.99, 0.12, 'triangle', 0.13, 0.07);
    this.playTone(783.99, 1046.5, 0.18, 'sine', 0.15, 0.14);
  }

  playMerge(): void {
    [440, 554.37, 659.25, 880].forEach((f, i) => {
      this.playTone(f, f * 1.05, 0.18, 'triangle', 0.13, i * 0.055);
    });
  }

  playRainbow(): void {
    [523.25, 659.25, 783.99, 987.77, 1318.5].forEach((f, i) => {
      this.playTone(f, f * 1.08, 0.16, 'sine', 0.12, i * 0.045);
    });
  }

  playItem(): void {
    this.playTone(460, 740, 0.14, 'triangle', 0.13);
  }

  playRevive(): void {
    [392, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this.playTone(f, f * 1.03, 0.2, 'sine', 0.14, i * 0.06);
    });
  }

  playWin(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
    notes.forEach((f, i) => {
      this.playTone(f, f, i === 5 ? 0.38 : 0.14, 'triangle', 0.15, i * 0.09);
    });
  }

  playLose(): void {
    [392, 349.23, 311.13, 261.63].forEach((f, i) => {
      this.playTone(f, f * 0.96, 0.18, 'sine', 0.12, i * 0.12);
    });
  }

  playUnlockChain(): void {
    [660, 880, 1174.66, 1567.98].forEach((f, i) => {
      this.playTone(f, f * 1.05, 0.14, 'triangle', 0.13, i * 0.045);
    });
  }

  playIceCrack(): void {
    this.playTone(1380, 640, 0.09, 'triangle', 0.11, 0);
    this.playTone(1760, 920, 0.08, 'sine', 0.08, 0.03);
  }

  playMysteryReveal(): void {
    [587.33, 783.99, 1046.5].forEach((f, i) => {
      this.playTone(f, f * 1.08, 0.14, 'sine', 0.12, i * 0.04);
    });
  }
}
