import { COLOR_HEX_MAP } from '../../config/themeConfig';
import type { GameController } from '../../core/GameController';
import type { FruitColor, GridDir, Vec2, VehicleId } from '../../core/types';
import type { AssetLoader } from '../AssetLoader';
import { drawKeyIcon, roundRect } from './drawUtils';
import type {
  BlockedShakeFx,
  CarPopFx,
  FloatTextFx,
  FlyingFruitFx,
  ParticleFx,
  SpawnerFlashFx,
} from './types';

interface FlyingKeyFx {
  from: Vec2;
  to: Vec2;
  elapsed: number;
  duration: number;
}

export class FxRenderer {
  private flyingFruits: FlyingFruitFx[] = [];
  private flyingKeys: FlyingKeyFx[] = [];
  private particles: ParticleFx[] = [];
  private floatTexts: FloatTextFx[] = [];
  shakes = new Map<VehicleId, BlockedShakeFx>();
  spawnerFlashes = new Map<number, SpawnerFlashFx>();
  private carPops = new Map<VehicleId, CarPopFx>();

  bannerText = '';
  bannerTimer = 0;
  levelIntroText = '';
  levelIntroSub = '';
  levelIntroTimer = 0;
  screenShakeTimer = 0;
  screenShakeAmp = 0;

  clearAll(): void {
    this.flyingFruits = [];
    this.flyingKeys = [];
    this.particles = [];
    this.floatTexts = [];
    this.shakes.clear();
    this.spawnerFlashes.clear();
    this.carPops.clear();
    this.bannerText = '';
    this.bannerTimer = 0;
    this.screenShakeTimer = 0;
  }

  showBanner(text: string, sec = 1.8): void {
    this.bannerText = text;
    this.bannerTimer = sec;
  }

  showLevelIntro(title: string, sub: string, sec = 1.8): void {
    this.levelIntroText = title;
    this.levelIntroSub = sub;
    this.levelIntroTimer = sec;
  }

  dismissLevelIntro(): void {
    if (this.levelIntroTimer > 0.22) this.levelIntroTimer = 0.22;
  }

  triggerScreenShake(amp = 5, sec = 0.2): void {
    this.screenShakeAmp = Math.max(this.screenShakeAmp, amp);
    this.screenShakeTimer = Math.max(this.screenShakeTimer, sec);
  }

  triggerBlockedShake(vehicleId: VehicleId, dir: GridDir): void {
    this.shakes.set(vehicleId, { vehicleId, dir, elapsed: 0, duration: 0.24 });
    this.triggerScreenShake(3.2, 0.12);
  }

  getCarPopScale(vehicleId: VehicleId): { sx: number; sy: number } {
    const pop = this.carPops.get(vehicleId);
    if (!pop) return { sx: 1, sy: 1 };
    const p = Math.min(1, pop.elapsed / pop.duration);
    const wave = Math.sin(p * Math.PI);
    return { sx: 1 + wave * 0.2, sy: 1 - wave * 0.14 };
  }

  triggerSpawnerFlash(laneIndex: number, spawnerPos: Vec2, color: FruitColor): void {
    this.spawnerFlashes.set(laneIndex, { laneIndex, elapsed: 0, duration: 0.48 });
    for (let i = 0; i < 6; i++) {
      const ang = (Math.PI * 2 * i) / 6 + Math.random() * 0.4;
      const spd = 28 + Math.random() * 34;
      this.particles.push({
        x: spawnerPos.x,
        y: spawnerPos.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color: i % 2 === 0 ? '#fde047' : COLOR_HEX_MAP[color],
        size: 3.5 + Math.random() * 2,
        elapsed: 0,
        duration: 0.3,
      });
    }
  }

  spawnExhaust(x: number, y: number, isFever: boolean): void {
    this.particles.push({
      x: x + (Math.random() - 0.5) * 10,
      y: y + (Math.random() - 0.5) * 8,
      vx: (Math.random() - 0.5) * 26,
      vy: 14 + Math.random() * 18,
      color: isFever ? (Math.random() > 0.4 ? '#fb923c' : '#fef08a') : 'rgba(255,255,255,0.72)',
      size: isFever ? 4.5 + Math.random() * 3.5 : 3 + Math.random() * 2,
      elapsed: 0,
      duration: isFever ? 0.3 : 0.25,
    });
  }

  spawnFlyFruit(
    color: FruitColor,
    from: Vec2,
    vehicleId: VehicleId,
    fallbackTo: Vec2,
    combo: number,
    hubCenter: Vec2,
    isFever = false
  ): void {
    this.flyingFruits.push({
      color,
      from: { ...from },
      vehicleId,
      fallbackTo: { ...fallbackTo },
      elapsed: 0,
      duration: isFever ? 0.14 : 0.19,
    });
    this.carPops.set(vehicleId, { vehicleId, elapsed: 0, duration: 0.18 });

    // 鲜艳果汁溅射粒子（带轻重力下坠，提升多汁手感）
    const juiceCount = isFever ? 9 : 6;
    for (let i = 0; i < juiceCount; i++) {
      const ang = (Math.PI * 2 * i) / juiceCount + Math.random() * 0.45;
      const spd = 36 + Math.random() * 68;
      this.particles.push({
        x: from.x,
        y: from.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 24,
        color: i === 0 && isFever ? '#fef08a' : COLOR_HEX_MAP[color],
        size: 3 + Math.random() * 3.2,
        gravity: 150,
        elapsed: 0,
        duration: 0.28 + Math.random() * 0.14,
      });
    }

    if (combo >= 3 && combo % 2 === 1) {
      this.floatTexts = this.floatTexts.filter((t) => !t.text.startsWith('连击') && !t.text.startsWith('🔥 狂飙连击'));
      this.floatTexts.push({
        text: isFever ? `🔥 狂飙连击 ×${combo}` : `连击 ×${combo}`,
        x: hubCenter.x,
        y: hubCenter.y - 82,
        color: isFever ? '#fde047' : '#fef9c3',
        size: combo >= 10 ? 27 : 23,
        elapsed: 0,
        duration: 0.56,
      });
    }
  }

  spawnBurst(x: number, y: number, color: string, count = 12): void {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 50 + Math.random() * 105;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 28,
        color,
        size: 3.5 + Math.random() * 3.8,
        gravity: 120,
        elapsed: 0,
        duration: 0.38 + Math.random() * 0.24,
      });
    }
  }

  spawnFloatText(text: string, x: number, y: number, color = '#ffffff', size = 24): void {
    this.floatTexts.push({ text, x, y, color, size, elapsed: 0, duration: 0.9 });
  }

  spawnKeyFly(from: Vec2, to: Vec2): void {
    this.flyingKeys.push({ from: { ...from }, to: { ...to }, elapsed: 0, duration: 0.52 });
    this.spawnBurst(from.x, from.y, '#facc15', 14);
  }

  spawnIceBreak(x: number, y: number): void {
    for (let i = 0; i < 12; i++) {
      const ang = (Math.PI * 2 * i) / 12 + Math.random() * 0.4;
      const spd = 45 + Math.random() * 85;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 20,
        color: i % 2 === 0 ? '#e0f2fe' : '#38bdf8',
        size: 3.5 + Math.random() * 3.5,
        gravity: 160,
        elapsed: 0,
        duration: 0.36 + Math.random() * 0.16,
      });
    }
  }

  getScreenShakeOffset(): Vec2 {
    if (this.screenShakeTimer <= 0) return { x: 0, y: 0 };
    const amp = this.screenShakeAmp * Math.min(1, this.screenShakeTimer * 6);
    return {
      x: (Math.random() - 0.5) * 2 * amp,
      y: (Math.random() - 0.5) * 2 * amp,
    };
  }

  update(rawDt: number, scaledDt: number): void {
    if (this.bannerTimer > 0) this.bannerTimer = Math.max(0, this.bannerTimer - rawDt);
    if (this.levelIntroTimer > 0) this.levelIntroTimer = Math.max(0, this.levelIntroTimer - rawDt);
    if (this.screenShakeTimer > 0) {
      this.screenShakeTimer = Math.max(0, this.screenShakeTimer - rawDt);
      if (this.screenShakeTimer === 0) this.screenShakeAmp = 0;
    }

    for (let i = this.flyingFruits.length - 1; i >= 0; i--) {
      const f = this.flyingFruits[i];
      f.elapsed += scaledDt > 0 ? scaledDt : rawDt;
      if (f.elapsed >= f.duration) this.flyingFruits.splice(i, 1);
    }

    for (let i = this.flyingKeys.length - 1; i >= 0; i--) {
      const fk = this.flyingKeys[i];
      fk.elapsed += rawDt;
      if (fk.elapsed >= fk.duration) {
        this.spawnBurst(fk.to.x, fk.to.y, '#fde047', 18);
        this.flyingKeys.splice(i, 1);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.elapsed += rawDt;
      if (p.gravity) p.vy += p.gravity * rawDt;
      p.x += p.vx * rawDt;
      p.y += p.vy * rawDt;
      if (p.elapsed >= p.duration) this.particles.splice(i, 1);
    }

    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      const t = this.floatTexts[i];
      t.elapsed += rawDt;
      t.y -= 30 * rawDt;
      if (t.elapsed >= t.duration) this.floatTexts.splice(i, 1);
    }

    for (const [vid, s] of Array.from(this.shakes.entries())) {
      s.elapsed += rawDt;
      if (s.elapsed >= s.duration) this.shakes.delete(vid);
    }

    for (const [li, fl] of Array.from(this.spawnerFlashes.entries())) {
      fl.elapsed += rawDt;
      if (fl.elapsed >= fl.duration) this.spawnerFlashes.delete(li);
    }

    for (const [vid, cp] of Array.from(this.carPops.entries())) {
      cp.elapsed += rawDt;
      if (cp.elapsed >= cp.duration) this.carPops.delete(vid);
    }
  }

  render(ctx: CanvasRenderingContext2D, gc: GameController, assets: AssetLoader): void {
    // 抛物线飞果（带弧度高度和微旋转，不再干巴巴直线飘）
    for (const f of this.flyingFruits) {
      const t = Math.min(1, f.elapsed / f.duration);
      const liveTo = gc.getVehicle(f.vehicleId)?.worldPos ?? f.fallbackTo;
      const x = f.from.x + (liveTo.x - f.from.x) * t;
      const arcLift = Math.sin(t * Math.PI) * 34;
      const y = f.from.y + (liveTo.y - f.from.y) * t - arcLift;
      const sz = 29 * (1 - 0.34 * t) + Math.sin(t * Math.PI) * 6;
      const img = assets.getFruit(f.color);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(t * Math.PI * 0.9);
      if (img) ctx.drawImage(img, -sz / 2, -sz / 2, sz, sz);
      ctx.restore();
    }

    // 跨盘面飞行的金色解锁钥匙（钥匙果 -> 锁链车）
    for (const fk of this.flyingKeys) {
      const t = Math.min(1, fk.elapsed / fk.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      const x = fk.from.x + (fk.to.x - fk.from.x) * ease;
      const y = fk.from.y + (fk.to.y - fk.from.y) * ease - Math.sin(t * Math.PI) * 58;
      ctx.save();
      ctx.shadowColor = '#facc15';
      ctx.shadowBlur = 18;
      ctx.translate(x, y);
      ctx.rotate(t * Math.PI * 2);
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.fillStyle = '#facc15';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#78350f';
      ctx.stroke();
      drawKeyIcon(ctx, 0, 0, 15, '#78350f');
      ctx.restore();
    }

    for (const p of this.particles) {
      const alpha = Math.max(0, 1 - p.elapsed / p.duration);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.45 + 0.55 * alpha), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const t of this.floatTexts) {
      const alpha = Math.max(0, 1 - t.elapsed / t.duration);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `700 ${t.size}px GameTitle, GameNum, Microsoft YaHei, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4.6;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.strokeText(t.text, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
      ctx.restore();
    }

    if (this.bannerTimer > 0 && this.bannerText) {
      const alpha = Math.min(1, this.bannerTimer * 2.5);
      ctx.save();
      ctx.globalAlpha = alpha;
      roundRect(ctx, 100, 692, 550, 38, 19);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#fde047';
      ctx.stroke();
      ctx.fillStyle = '#fef9c3';
      ctx.font = '700 16.5px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.bannerText, 375, 711);
      ctx.restore();
    }

    if (this.levelIntroTimer > 0 && this.levelIntroText) {
      const alpha = Math.min(1, this.levelIntroTimer * 2.0);
      ctx.save();
      ctx.globalAlpha = alpha;
      roundRect(ctx, 105, 344, 540, 126, 24);
      const grad = ctx.createLinearGradient(105, 344, 645, 470);
      grad.addColorStop(0, '#b91c1c');
      grad.addColorStop(1, '#ea580c');
      ctx.fillStyle = grad;
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 24;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#fef08a';
      ctx.stroke();

      ctx.fillStyle = '#fef08a';
      ctx.font = '700 32px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.levelIntroText, 375, 390);

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 18px Microsoft YaHei, sans-serif';
      ctx.fillText(this.levelIntroSub, 375, 438);
      ctx.restore();
    }
  }
}
