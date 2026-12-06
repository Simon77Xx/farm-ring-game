/**
 * 纯 WebAudio API 合成休闲音效模块（零外部音频依赖，离线可用，支持一键静音）
 */
export class SoundFX {
  private ctx: AudioContext | null = null;
  enabled = true;

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'sine',
    gainPeak = 0.14,
    delay = 0
  ): void {
    const ctx = this.ensureContext();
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
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playDispatch(): void {
    this.playTone(340, 560, 0.11, 'triangle', 0.14);
  }

  playBlocked(): void {
    this.playTone(170, 95, 0.12, 'sawtooth', 0.09);
    this.playTone(130, 80, 0.10, 'triangle', 0.08, 0.08);
  }

  playCollect(combo: number): void {
    // 五声音阶上行连击反馈
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.5];
    const f = scale[Math.min(scale.length - 1, Math.max(0, (combo - 1) % scale.length))];
    this.playTone(f, f * 1.18, 0.10, 'sine', 0.14);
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

  playWin(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
    notes.forEach((f, i) => {
      this.playTone(f, f, i === 5 ? 0.35 : 0.14, 'triangle', 0.15, i * 0.09);
    });
  }

  playLose(): void {
    [392, 349.23, 311.13, 261.63].forEach((f, i) => {
      this.playTone(f, f * 0.96, 0.18, 'sine', 0.12, i * 0.12);
    });
  }
}
