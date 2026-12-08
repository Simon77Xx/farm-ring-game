import { DIAMOND_PACKAGES } from '../core/ItemController';
import { RectBoardModel } from '../core/RectBoardModel';
import {
  PolylineTrackPath,
  TRACK_IMG_CENTER_X,
  TRACK_IMG_CENTER_Y,
  TRACK_IMG_RADIUS,
  TRACK_IMG_ROAD_WIDTH,
} from '../core/TrackPath';
import { COLOR_HEX_MAP } from '../config/themeConfig';
import type { GameController } from '../core/GameController';
import type {
  BoardMode,
  Dir8,
  FruitColor,
  GridDir,
  ItemType,
  Vec2,
  VehicleColor,
  VehicleId,
  VehicleModel,
  VehicleSize,
} from '../core/types';
import type { AnimRegistry } from './AnimRegistry';
import type { AssetLoader } from './AssetLoader';

export interface HitRegion {
  id: string;
  kind:
    | 'hud_speed'
    | 'hud_settings'
    | 'hud_diamond_shop'
    | 'hud_mode'
    | 'item'
    | 'parking_slot'
    | 'vip_slot'
    | 'expand_slot'
    | 'dispatch_car'
    | 'modal_btn';
  x: number;
  y: number;
  w: number;
  h: number;
  vehicleId?: VehicleId;
  itemType?: ItemType;
  modeTarget?: BoardMode;
  action?: string;
}

export type ActiveModal =
  | { type: 'none' }
  | {
      type: 'unlock_prompt';
      purpose: 'expand_slot' | 'item_free' | 'item_diamond';
      method: 'ad' | 'share' | 'diamond';
      itemType?: ItemType;
      title: string;
      desc: string;
      costDiamonds?: number;
      watchingProgress?: number;
    }
  | { type: 'diamond_shop'; fromLabel?: string }
  | { type: 'settings' };

interface FlyingFruitFx {
  color: FruitColor;
  from: Vec2;
  vehicleId: VehicleId;
  fallbackTo: Vec2;
  elapsed: number;
  duration: number;
}

interface ParticleFx {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  elapsed: number;
  duration: number;
}

interface FloatTextFx {
  text: string;
  x: number;
  y: number;
  color: string;
  size: number;
  elapsed: number;
  duration: number;
}

interface BlockedShakeFx {
  vehicleId: VehicleId;
  dir: GridDir;
  elapsed: number;
  duration: number;
}

interface SpawnerFlashFx {
  laneIndex: number;
  elapsed: number;
  duration: number;
}

/**
 * 750×1334 竖屏双模式高清晰渲染器：
 * - 全部车模经图集绘制，大车数字角标与全界面字号全面放大，手机端一眼清晰；
 * - 圆形模式：多层同心环 + 严格径向直线下落 + 外圈续补储备显示；
 * - 矩形模式：三处 90° 拐弯 3 竖道蛇形道路 + 2.5D 多层不同色立体高摞果蔬柱 + 垂直下落 + 木框箭头金光弹出；
 * - 候车区纯净统一中性外观，无绿色发车指引。
 */
export class CanvasRenderer {
  static readonly LOGICAL_W = 750;
  static readonly LOGICAL_H = 1334;

  private flyingFruits: FlyingFruitFx[] = [];
  private particles: ParticleFx[] = [];
  private floatTexts: FloatTextFx[] = [];
  private shakes = new Map<VehicleId, BlockedShakeFx>();
  private spawnerFlashes = new Map<number, SpawnerFlashFx>();
  private bannerText = '';
  private bannerTimer = 0;
  private levelIntroText = '';
  private levelIntroSub = '';
  private levelIntroTimer = 0;
  private pulseClock = 0;
  private hitRegions: HitRegion[] = [];
  private activeModal: ActiveModal = { type: 'none' };

  constructor(
    private readonly assets: AssetLoader,
    private readonly animRegistry: AnimRegistry
  ) {}

  getHitRegions(): HitRegion[] {
    return this.hitRegions;
  }

  getActiveModal(): ActiveModal {
    return this.activeModal;
  }

  setActiveModal(modal: ActiveModal): void {
    this.activeModal = modal;
  }

  showLevelIntro(title: string, sub: string, sec = 2.1): void {
    this.levelIntroText = title;
    this.levelIntroSub = sub;
    this.levelIntroTimer = sec;
  }

  dismissLevelIntro(): void {
    if (this.levelIntroTimer > 0.25) {
      this.levelIntroTimer = 0.25;
    }
  }

  clearEffects(): void {
    this.flyingFruits = [];
    this.particles = [];
    this.floatTexts = [];
    this.shakes.clear();
    this.spawnerFlashes.clear();
    this.bannerText = '';
    this.bannerTimer = 0;
  }

  showBanner(text: string, sec = 1.8): void {
    this.bannerText = text;
    this.bannerTimer = sec;
  }

  triggerSpawnerFlash(laneIndex: number, spawnerPos: Vec2, color: FruitColor): void {
    this.spawnerFlashes.set(laneIndex, { laneIndex, elapsed: 0, duration: 0.48 });
    for (let i = 0; i < 4; i++) {
      const ang = (Math.PI * 2 * i) / 4 + Math.random() * 0.4;
      const spd = 24 + Math.random() * 28;
      this.particles.push({
        x: spawnerPos.x,
        y: spawnerPos.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color: i % 2 === 0 ? '#fde047' : COLOR_HEX_MAP[color],
        size: 3 + Math.random() * 2,
        elapsed: 0,
        duration: 0.28,
      });
    }
  }

  spawnFlyFruit(
    color: FruitColor,
    from: Vec2,
    vehicleId: VehicleId,
    fallbackTo: Vec2,
    combo: number,
    hubCenter: Vec2
  ): void {
    this.flyingFruits.push({
      color,
      from: { ...from },
      vehicleId,
      fallbackTo: { ...fallbackTo },
      elapsed: 0,
      duration: 0.17,
    });
    for (let i = 0; i < 4; i++) {
      const ang = (Math.PI * 2 * i) / 4 + Math.random() * 0.5;
      const spd = 22 + Math.random() * 32;
      this.particles.push({
        x: from.x,
        y: from.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color: COLOR_HEX_MAP[color],
        size: 3 + Math.random() * 2,
        elapsed: 0,
        duration: 0.22,
      });
    }
    if (combo >= 3 && combo % 2 === 1) {
      this.floatTexts = this.floatTexts.filter((t) => !t.text.startsWith('连击'));
      this.floatTexts.push({
        text: `连击 ×${combo}`,
        x: hubCenter.x,
        y: hubCenter.y - 28,
        color: '#fef08a',
        size: combo >= 10 ? 26 : 22,
        elapsed: 0,
        duration: 0.52,
      });
    }
  }

  spawnBurst(x: number, y: number, color: string, count = 10): void {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 45 + Math.random() * 90;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 15,
        color,
        size: 3 + Math.random() * 3.5,
        elapsed: 0,
        duration: 0.36 + Math.random() * 0.2,
      });
    }
  }

  spawnFloatText(text: string, x: number, y: number, color = '#ffffff', size = 24): void {
    this.floatTexts.push({ text, x, y, color, size, elapsed: 0, duration: 0.85 });
  }

  triggerBlockedShake(vehicleId: VehicleId, dir: GridDir): void {
    this.shakes.set(vehicleId, { vehicleId, dir, elapsed: 0, duration: 0.24 });
  }

  updateVisuals(rawDt: number, scaledDt: number): void {
    this.pulseClock += rawDt;
    if (this.bannerTimer > 0) this.bannerTimer = Math.max(0, this.bannerTimer - rawDt);
    if (this.levelIntroTimer > 0) this.levelIntroTimer = Math.max(0, this.levelIntroTimer - rawDt);

    for (let i = this.flyingFruits.length - 1; i >= 0; i--) {
      const f = this.flyingFruits[i];
      f.elapsed += scaledDt > 0 ? scaledDt : rawDt;
      if (f.elapsed >= f.duration) this.flyingFruits.splice(i, 1);
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.elapsed += rawDt;
      p.x += p.vx * rawDt;
      p.y += p.vy * rawDt;
      if (p.elapsed >= p.duration) this.particles.splice(i, 1);
    }

    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      const t = this.floatTexts[i];
      t.elapsed += rawDt;
      t.y -= 28 * rawDt;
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
  }

  render(ctx: CanvasRenderingContext2D, gc: GameController, winAutoTimerSec = 0): void {
    this.hitRegions = [];
    const W = CanvasRenderer.LOGICAL_W;
    const H = CanvasRenderer.LOGICAL_H;
    ctx.clearRect(0, 0, W, H);

    this.drawBgLayer(ctx, gc, W, H);
    if (gc.getMode() === 'rect') {
      this.drawRectArenaAndTrack(ctx, gc);
      this.drawRectStacksLayer(ctx, gc);
      this.drawOnTrackVehicles(ctx, gc);
      this.drawRectTunnelCaps(ctx, gc);
      this.drawSideStatusCard(ctx, gc, true);
    } else {
      this.drawCircularTrackLayer(ctx, gc);
      this.drawCircularBoardLayer(ctx, gc);
      this.drawOnTrackVehicles(ctx, gc);
      this.drawSideStatusCard(ctx, gc, false);
    }
    this.drawVipDock(ctx, gc);
    this.drawParkingSlots(ctx, gc);
    this.drawParkingLot(ctx, gc);
    this.drawEffects(ctx, gc);
    this.drawHudAndItems(ctx, gc, W, H);
    this.drawOverlays(ctx, gc, W, H, winAutoTimerSec);
  }

  private drawCarFit(
    ctx: CanvasRenderingContext2D,
    size: VehicleSize,
    dir: Dir8,
    color: VehicleColor,
    cx: number,
    cy: number,
    maxW: number,
    maxH: number
  ): { drawW: number; drawH: number } {
    const fr = this.assets.getCarFrame(size, dir, color);
    if (fr) {
      const ratio = Math.min(maxW / fr.sw, maxH / fr.sh);
      const drawW = fr.sw * ratio;
      const drawH = fr.sh * ratio;
      ctx.drawImage(fr.image, fr.sx, fr.sy, fr.sw, fr.sh, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
      return { drawW, drawH };
    }
    this.roundRect(ctx, cx - maxW / 2, cy - maxH / 2, maxW, maxH, 8);
    ctx.fillStyle = COLOR_HEX_MAP[color];
    ctx.fill();
    return { drawW: maxW, drawH: maxH };
  }

  private drawBgLayer(ctx: CanvasRenderingContext2D, gc: GameController, W: number, H: number): void {
    const isRect = gc.getMode() === 'rect';
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    if (isRect) {
      grad.addColorStop(0, '#2c7744');
      grad.addColorStop(0.41, '#3b9056');
      grad.addColorStop(0.44, '#d6dee8');
      grad.addColorStop(1, '#c8d3df');
    } else {
      grad.addColorStop(0, '#cfe8d5');
      grad.addColorStop(0.42, '#e2efe5');
      grad.addColorStop(0.45, '#d6dee8');
      grad.addColorStop(1, '#c8d3df');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.strokeStyle = isRect ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1;
    for (let x = 25; x < W; x += 38) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 535);
      ctx.stroke();
    }
    for (let y = 30; y < 535; y += 38) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    if (!isRect) {
      const b = gc.getConfig().board;
      const outerR =
        (b.ringRadii[b.ringRadii.length - 1] ?? 260) +
        (b.ringTileSizes[b.ringTileSizes.length - 1] ?? 32) * 0.65;
      const innerR = Math.max(46, (b.ringRadii[0] ?? 120) - 20);
      if (b.arcStartDeg !== undefined && b.arcSpanDeg !== undefined) {
        const a0 = ((b.arcStartDeg - 2) * Math.PI) / 180;
        const a1 = ((b.arcStartDeg + b.arcSpanDeg + 2) * Math.PI) / 180;
        const midR = (outerR + innerR) / 2;
        const bandW = outerR - innerR;
        ctx.lineCap = 'round';
        ctx.shadowColor = 'rgba(15, 23, 42, 0.12)';
        ctx.shadowBlur = 16;
        ctx.shadowOffsetY = 4;
        ctx.beginPath();
        ctx.arc(b.centerX, b.centerY, midR, a0, a1);
        ctx.lineWidth = bandW + 6;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.stroke();
        ctx.shadowColor = 'transparent';
        ctx.lineWidth = bandW;
        ctx.strokeStyle = 'rgba(248, 251, 245, 0.88)';
        ctx.stroke();
        ctx.lineCap = 'butt';
      }
    }
    ctx.restore();
  }

  private drawCircularTrackLayer(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const b = gc.getConfig().board;
    const track = gc.getTrack();
    const snap = gc.buildSnapshot();
    ctx.save();

    const trackImg = this.assets.getTrack();
    const scale = b.trackRadius / TRACK_IMG_RADIUS;
    if (trackImg) {
      const drawW = trackImg.width * scale;
      const drawH = trackImg.height * scale;
      const dx = b.centerX - TRACK_IMG_CENTER_X * scale;
      const dy = b.centerY - TRACK_IMG_CENTER_Y * scale;
      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 4;
      ctx.drawImage(trackImg, dx, dy, drawW, drawH);
      ctx.restore();
    }

    ctx.beginPath();
    const samples = 48;
    for (let i = 0; i <= samples; i++) {
      const d = (track.totalLength * i) / samples;
      const p = track.sample(d).pos;
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.lineWidth = 2.6;
    ctx.setLineDash([10, 11]);
    ctx.lineDashOffset = -this.pulseClock * 36 * gc.getSpeedScale();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)';
    ctx.stroke();
    ctx.setLineDash([]);

    const roadHalfW = (TRACK_IMG_ROAD_WIDTH * scale) / 2;
    const hubR = Math.max(36, b.trackRadius - roadHalfW - 4);
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(b.centerX, b.centerY, hubR, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = snap.onTrackCount >= snap.maxOnTrack ? '#ef4444' : '#475569';
    ctx.stroke();

    ctx.fillStyle = snap.onTrackCount >= snap.maxOnTrack ? '#dc2626' : '#0f172a';
    ctx.font = '700 24px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${snap.onTrackCount}/${snap.maxOnTrack}`, b.centerX, b.centerY - 4);

    ctx.fillStyle = '#475569';
    ctx.font = '700 13px Microsoft YaHei, sans-serif';
    ctx.fillText('在轨', b.centerX, b.centerY + 16);
    ctx.restore();
  }

  /**
   * 矩形模式：三处 90° 拐弯 3 竖道蛇形立体灰道 + 左右木框三角入口箭头
   */
  private drawRectArenaAndTrack(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const board = gc.getBoard();
    const track = gc.getTrack();
    if (!(board instanceof RectBoardModel) || !(track instanceof PolylineTrackPath)) return;
    const cfg = board.config;
    const { frameX, frameY, frameW, frameH, wallThickness, roadWidth } = cfg;

    ctx.save();

    // 1. 立体木框/翠绿围栏底座（还原原图温润质感）
    this.roundRect(ctx, frameX - 8, frameY - 6, frameW + 16, frameH + 14, 20);
    ctx.fillStyle = '#b47a44';
    ctx.shadowColor = 'rgba(15, 23, 42, 0.34)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 5;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#e5b985';
    ctx.stroke();

    // 2. 内场底板（深暖灰地面，衬托灰蓝三弯道与鲜艳立体果蔬柱）
    this.roundRect(ctx, frameX, frameY, frameW, frameH, 14);
    ctx.fillStyle = '#e5dec9';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#8b572a';
    ctx.stroke();

    ctx.save();
    this.roundRect(ctx, frameX, frameY, frameW, frameH, 14);
    ctx.clip();

    // 3. 左右木纹入口边框条
    const leftGrad = ctx.createLinearGradient(frameX, 0, frameX + wallThickness, 0);
    leftGrad.addColorStop(0, '#c8915b');
    leftGrad.addColorStop(0.7, '#dfb17e');
    leftGrad.addColorStop(1, '#9c6233');
    ctx.fillStyle = leftGrad;
    ctx.fillRect(frameX, frameY, wallThickness, frameH);

    const rightGrad = ctx.createLinearGradient(frameX + frameW - wallThickness, 0, frameX + frameW, 0);
    rightGrad.addColorStop(0, '#9c6233');
    rightGrad.addColorStop(0.3, '#dfb17e');
    rightGrad.addColorStop(1, '#c8915b');
    ctx.fillStyle = rightGrad;
    ctx.fillRect(frameX + frameW - wallThickness, frameY, wallThickness, frameH);

    // 4. 三处 90° 拐弯的 3 竖道蛇形立体公路
    const pts = track.points;
    if (pts.length >= 2) {
      const tracePath = () => {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      };
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // 外路沿凹陷投影
      tracePath();
      ctx.lineWidth = roadWidth + 10;
      ctx.strokeStyle = 'rgba(71, 85, 105, 0.28)';
      ctx.stroke();

      // 路肩浅色边线
      tracePath();
      ctx.lineWidth = roadWidth + 4;
      ctx.strokeStyle = '#cbd5e1';
      ctx.stroke();

      // 主路面（标准冷灰公路）
      tracePath();
      ctx.lineWidth = roadWidth;
      ctx.strokeStyle = '#7c8798';
      ctx.stroke();

      // 路面内高光
      tracePath();
      ctx.lineWidth = roadWidth - 10;
      ctx.strokeStyle = '#929eb0';
      ctx.stroke();

      // 动态流动中心虚线（清晰展示 3 处拐弯走向）
      tracePath();
      ctx.lineWidth = 2.6;
      ctx.setLineDash([9, 11]);
      ctx.lineDashOffset = -this.pulseClock * 42 * gc.getSpeedScale();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.80)';
      ctx.stroke();
      ctx.setLineDash([]);

      // 在三条竖直通道中部各绘制一枚清晰方向箭头 (↑ / ↓ / ↑)
      for (const [wiA, wiB] of cfg.corridorWaypointRanges) {
        const dMid = ((track.waypointDist[wiA] ?? 0) + (track.waypointDist[wiB] ?? 0)) / 2;
        const pose = track.sample(dMid);
        ctx.save();
        ctx.translate(pose.pos.x, pose.pos.y);
        ctx.rotate((pose.tangentDeg * Math.PI) / 180);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-7, -8);
        ctx.lineTo(4, 0);
        ctx.lineTo(-7, 8);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 5. 绘制果蔬地面底托微格，让 4 组规整竖条带整齐划一
    ctx.strokeStyle = 'rgba(139, 107, 68, 0.20)';
    ctx.fillStyle = 'rgba(255, 251, 240, 0.42)';
    ctx.lineWidth = 1;
    for (const lane of cfg.lanes) {
      for (let d = 0; d < lane.visibleDepth; d++) {
        const p = board.computeSlotPos(d, lane.laneIndex);
        this.roundRect(ctx, p.x - cfg.tileSize * 0.48, p.y - cfg.tileSize * 0.48, cfg.tileSize * 0.96, cfg.tileSize * 0.96, 6);
        ctx.fill();
        ctx.stroke();
      }
    }

    // 6. 左右木墙上的三角形补充入口箭头（含金光弹出脉冲）
    for (const lane of cfg.lanes) {
      if (!lane.hasSpawner) continue;
      const remain = board.getSpawnerRemaining(lane.laneIndex);
      const flash = this.spawnerFlashes.get(lane.laneIndex);
      const flashRatio = flash ? Math.max(0, 1 - flash.elapsed / flash.duration) : 0;

      const ax = lane.spawnerPos.x;
      const ay = lane.spawnerPos.y;
      const dir = lane.pushDirX;
      const triSize = 8.5;

      ctx.save();
      if (flashRatio > 0) {
        ctx.shadowColor = '#facc15';
        ctx.shadowBlur = 16 * flashRatio;
      }
      ctx.beginPath();
      ctx.moveTo(ax + dir * triSize, ay);
      ctx.lineTo(ax - dir * (triSize * 0.72), ay - triSize * 0.88);
      ctx.lineTo(ax - dir * (triSize * 0.72), ay + triSize * 0.88);
      ctx.closePath();

      if (flashRatio > 0) {
        ctx.fillStyle = '#fef08a';
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2.5;
      } else if (remain > 0) {
        ctx.fillStyle = '#6b3a17';
        ctx.strokeStyle = '#f8dfba';
        ctx.lineWidth = 1.6;
      } else {
        ctx.fillStyle = 'rgba(107, 58, 23, 0.25)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
        ctx.lineWidth = 1;
      }
      ctx.fill();
      ctx.stroke();

      if (flashRatio > 0) {
        ctx.globalAlpha = flashRatio;
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(ax + dir * (triSize + 2), ay);
        ctx.lineTo(ax + dir * (triSize + 15), ay);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.restore(); // end clip
    ctx.restore();
  }

  /** 矩形模式：左下白色进场隧道门 + 右上顶部白色离场隧道门（复刻原图） */
  private drawRectTunnelCaps(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const board = gc.getBoard();
    if (!(board instanceof RectBoardModel)) return;
    const pts = board.config.roadWaypoints;
    const enterPt = pts[0];
    const exitPt = pts[pts.length - 1];

    // 左下进场隧道白门框
    if (enterPt) {
      ctx.save();
      this.roundRect(ctx, enterPt.x - 10, enterPt.y - 24, 18, 48, 6);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#64748b';
      ctx.stroke();
      ctx.restore();
    }

    // 右上顶部出口隧道拱罩（严丝合缝嵌于顶框内侧，与上方统计胶囊留足清晰呼吸间距）
    if (exitPt) {
      ctx.save();
      this.roundRect(ctx, exitPt.x - 24, exitPt.y - 6, 48, 16, 6);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#f8fafc';
      ctx.stroke();
      ctx.restore();
    }
  }

  /** 右侧大字状态卡（矩形显示 在轨 + 入口储备；圆形显示 外圈储备） */
  private drawSideStatusCard(ctx: CanvasRenderingContext2D, gc: GameController, isRect: boolean): void {
    const snap = gc.buildSnapshot();
    const x = 644;
    const y = isRect ? 404 : 434;
    const w = 98;
    const h = isRect ? 114 : 84;

    ctx.save();
    this.roundRect(ctx, x, y, w, h, 14);
    ctx.fillStyle = 'rgba(248, 250, 252, 0.94)';
    ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = isRect && snap.onTrackCount >= snap.maxOnTrack ? '#ef4444' : '#64748b';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (isRect) {
      ctx.fillStyle = '#475569';
      ctx.font = '700 13.5px Microsoft YaHei, sans-serif';
      ctx.fillText('在轨车辆', x + w / 2, y + 18);

      ctx.fillStyle = snap.onTrackCount >= snap.maxOnTrack ? '#dc2626' : '#0f172a';
      ctx.font = '700 24px GameNum, sans-serif';
      ctx.fillText(`${snap.onTrackCount}/${snap.maxOnTrack}`, x + w / 2, y + 43);

      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x + 10, y + 63);
      ctx.lineTo(x + w - 10, y + 63);
      ctx.stroke();

      ctx.fillStyle = '#92400e';
      ctx.font = '700 13px Microsoft YaHei, sans-serif';
      ctx.fillText('▶ 待补储备', x + w / 2, y + 79);

      ctx.fillStyle = '#b45309';
      ctx.font = '700 20px GameNum, sans-serif';
      ctx.fillText(String(snap.reserveTiles), x + w / 2, y + 100);
    } else {
      ctx.fillStyle = '#166534';
      ctx.font = '700 13.5px Microsoft YaHei, sans-serif';
      ctx.fillText('外圈待补', x + w / 2, y + 24);

      ctx.fillStyle = snap.reserveTiles > 0 ? '#15803d' : '#64748b';
      ctx.font = '700 24px GameNum, sans-serif';
      ctx.fillText(String(snap.reserveTiles), x + w / 2, y + 56);
    }
    ctx.restore();
  }

  private drawCircularBoardLayer(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const board = gc.getBoard();
    const tiles = board.allActiveTiles();
    tiles.sort((a, b) => b.ring - a.ring || a.slot - b.slot);

    for (const tile of tiles) {
      const animVis = this.animRegistry.getTileVisual(tile.id);
      if (animVis?.hidden) continue;
      const pos = animVis ? animVis.pos : tile.logicalPos;
      const sz = animVis ? animVis.size : tile.targetSize;

      ctx.save();
      ctx.fillStyle = 'rgba(20, 40, 20, 0.20)';
      ctx.beginPath();
      ctx.ellipse(pos.x, pos.y + sz * 0.40, sz * 0.40, sz * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();

      const img = this.assets.getFruit(tile.color);
      if (img) {
        ctx.drawImage(img, pos.x - sz * 0.50, pos.y - sz * 0.54, sz * 1.0, sz * 1.08);
      } else {
        ctx.fillStyle = COLOR_HEX_MAP[tile.color];
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, sz * 0.44, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /**
   * 矩形模式 2.5D 多层不同色立体果蔬柱渲染：
   * - 按 row 自上而下 -> 同格从最底层 z=0 到最顶层 z=height-1 严格画家顺序绘制；
   * - 下层边缘露出实际下层颜色并带轻微立体压暗，顶层明亮高光，并标示清晰层高角标（×2 / ×3 / ×4）；
   * - 消除顶层后，下层果蔬带垂直重力回弹动画清晰落定露出新颜色！
   */
  private drawRectStacksLayer(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const board = gc.getBoard();
    if (!(board instanceof RectBoardModel)) return;
    const cfg = board.config;

    // 收集所有非空格位，按地面 Y 坐标从上到下排序（前排遮挡后排顶部，符合 2.5D 透视）
    const cells: Array<{ laneIndex: number; depth: number; basePos: Vec2; ids: readonly number[] }> = [];
    for (let li = 0; li < cfg.lanes.length; li++) {
      const lc = cfg.lanes[li];
      for (let d = 0; d < lc.visibleDepth; d++) {
        const ids = board.getStackIds(d, li);
        if (ids.length === 0) continue;
        cells.push({ laneIndex: li, depth: d, basePos: board.computeSlotPos(d, li), ids });
      }
    }
    cells.sort((a, b) => a.basePos.y - b.basePos.y || a.basePos.x - b.basePos.x);

    for (const cell of cells) {
      const h = cell.ids.length;
      // 底层接触大阴影（越高的柱子阴影略深）
      ctx.save();
      ctx.fillStyle = `rgba(15, 23, 42, ${Math.min(0.32, 0.16 + h * 0.04)})`;
      ctx.beginPath();
      ctx.ellipse(
        cell.basePos.x,
        cell.basePos.y + cfg.tileSize * 0.42,
        cfg.tileSize * 0.46,
        cfg.tileSize * 0.19,
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
      ctx.restore();

      let topDrawPos: Vec2 | null = null;
      let topDrawSize = cfg.tileSize;

      for (let z = 0; z < h; z++) {
        const tile = board.getTileById(cell.ids[z]);
        if (!tile || tile.state === 'Removed') continue;
        const animVis = this.animRegistry.getTileVisual(tile.id);
        if (animVis?.hidden) continue;
        const pos = animVis ? animVis.pos : tile.logicalPos;
        const sz = animVis ? animVis.size : tile.targetSize;
        const isTop = z === h - 1;

        ctx.save();
        // 下层轻微透视暗度区分，让每一层不同颜色边界肉眼立即可辨
        if (!isTop) {
          ctx.filter = 'brightness(0.84)';
        }
        const img = this.assets.getFruit(tile.color);
        if (img) {
          ctx.drawImage(img, pos.x - sz * 0.50, pos.y - sz * 0.54, sz * 1.0, sz * 1.08);
        } else {
          ctx.fillStyle = COLOR_HEX_MAP[tile.color];
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, sz * 0.44, 0, Math.PI * 2);
          ctx.fill();
        }
        // 层间细轮廓增强立体堆叠感
        if (!isTop) {
          ctx.filter = 'none';
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
          ctx.lineWidth = 1;
          this.roundRect(ctx, pos.x - sz * 0.44, pos.y - sz * 0.44, sz * 0.88, sz * 0.88, 8);
          ctx.stroke();
        }
        ctx.restore();

        if (isTop) {
          topDrawPos = pos;
          topDrawSize = sz;
        }
      }

      // 层高 >= 2 时在顶层果蔬右下角绘制清晰小圆标（如 "4" / "2"），直观提示还堆了多少层！
      if (h >= 2 && topDrawPos) {
        const bx = topDrawPos.x + topDrawSize * 0.34;
        const by = topDrawPos.y + topDrawSize * 0.30;
        ctx.save();
        ctx.beginPath();
        ctx.arc(bx, by, 9.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.fillStyle = '#fef08a';
        ctx.font = '700 12px GameNum, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(h), bx, by + 0.5);
        ctx.restore();
      }
    }
  }

  private drawOnTrackVehicles(ctx: CanvasRenderingContext2D, gc: GameController): void {
    let roadWidth: number;
    if (gc.getMode() === 'rect' && gc.getConfig().rectBoard) {
      roadWidth = gc.getConfig().rectBoard!.roadWidth;
    } else {
      const b = gc.getConfig().board;
      roadWidth = TRACK_IMG_ROAD_WIDTH * (b.trackRadius / TRACK_IMG_RADIUS);
    }
    const maxCarSpan = Math.max(32, Math.round(roadWidth * 0.88));

    const vehicles = gc
      .getAllVehicles()
      .filter((v) => v.state === 'OnTrack' || v.state === 'ExitingFull' || v.state === 'EnteringParking');

    vehicles.sort((a, b) => a.worldPos.y - b.worldPos.y);

    for (const v of vehicles) {
      const sizeBoost = v.size === 'L' ? 1.12 : v.size === 'M' ? 0.98 : 0.86;
      const span = Math.round(maxCarSpan * sizeBoost);
      this.drawOnTrackCarSprite(ctx, v, v.worldPos.x, v.worldPos.y, span);
    }
  }

  private drawOnTrackCarSprite(
    ctx: CanvasRenderingContext2D,
    v: VehicleModel,
    cx: number,
    cy: number,
    targetSpan: number
  ): void {
    ctx.save();
    if (v.color === 'rainbow') {
      ctx.shadowColor = '#f472b6';
      ctx.shadowBlur = 10;
    } else {
      ctx.shadowColor = 'rgba(15, 23, 42, 0.30)';
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 3;
    }

    this.drawCarFit(ctx, v.size, v.dir8, v.color, cx, cy, targetSpan, targetSpan);
    ctx.shadowColor = 'transparent';

    // 在轨车顶大号高对比数字牌（36×23，15px 粗字）
    const pillW = 36;
    const pillH = 23;
    const by = cy - targetSpan * 0.52;
    this.roundRect(ctx, cx - pillW / 2, by - pillH / 2, pillW, pillH, 10);
    ctx.fillStyle = v.remaining <= 0 ? '#16a34a' : 'rgba(15, 23, 42, 0.92)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = v.isVip ? '#fde047' : '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 15px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(v.remaining <= 0 ? '满' : String(v.remaining), cx, by + 0.5);
    ctx.restore();
  }

  /**
   * 独立 VIP 专属车位（放大字号与数字牌，无绿色发车指引）
   */
  private drawVipDock(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const vipIds = gc.getVipSlotIds();
    const selMode = gc.getSelectionMode();
    const dockX = 8;
    const dockY = 434;
    const dockW = 98;
    const dockH = 84;

    ctx.save();
    this.roundRect(ctx, dockX, dockY, dockW, dockH, 14);
    ctx.fillStyle = vipIds.length > 0 ? 'rgba(254, 243, 199, 0.96)' : 'rgba(255, 251, 235, 0.88)';
    ctx.fill();
    ctx.lineWidth = vipIds.length > 0 ? 3 : 2.2;
    ctx.setLineDash(vipIds.length > 0 ? [] : [5, 4]);
    ctx.strokeStyle = '#f59e0b';
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#b45309';
    ctx.font = '700 13.5px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(vipIds.length > 0 ? `VIP (${vipIds.length})` : 'VIP 专位', dockX + dockW / 2, dockY + 15);

    if (vipIds.length === 0) {
      ctx.fillStyle = '#92400e';
      ctx.font = '700 12.5px Microsoft YaHei, sans-serif';
      ctx.fillText('空位待命', dockX + dockW / 2, dockY + 50);
      ctx.restore();
      return;
    }

    const frontVid = vipIds[0];
    const v = gc.getVehicle(frontVid);
    if (v && v.state === 'Parked') {
      let cx = dockX + dockW / 2;
      const cy = dockY + 45;
      const shake = this.shakes.get(v.id);
      if (shake) {
        const p = shake.elapsed / shake.duration;
        cx += Math.sin(p * Math.PI * 4) * (1 - p) * 6;
      }

      this.drawCarFit(ctx, v.size, 'U', v.color, cx, cy, 52, 38);

      // 放大 VIP 车辆数字牌
      this.roundRect(ctx, cx - 19, dockY + dockH - 21, 38, 21, 8);
      ctx.fillStyle = COLOR_HEX_MAP[v.color];
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 15px GameNum, sans-serif';
      ctx.fillText(String(v.remaining), cx, dockY + dockH - 10.5);

      if (selMode === 'rainbow' && v.color !== 'rainbow') {
        this.roundRect(ctx, cx - 34, dockY - 14, 68, 20, 10);
        ctx.fillStyle = '#db2777';
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 12px Microsoft YaHei, sans-serif';
        ctx.fillText('点变万能', cx, dockY - 4);
      }

      this.hitRegions.push({
        id: `vip_slot_${v.id}`,
        kind: 'vip_slot',
        x: dockX,
        y: dockY,
        w: dockW,
        h: dockH,
        vehicleId: v.id,
      });
    }
    ctx.restore();
  }

  /**
   * 候车槽渲染（纯净统一中性卡槽，大号高对比数字牌，绝无绿色发车指引）
   */
  private drawParkingSlots(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const slots = gc.getParkingSlots();
    const rects = gc.getLayoutRects();
    const maxSlots = slots.maxSlots;
    const totalW = rects.parkingSlotsWidth;
    const gap = 8;
    const boxW = (totalW - gap * (maxSlots - 1)) / maxSlots;
    const boxH = 74;
    const startX = (CanvasRenderer.LOGICAL_W - (boxW * maxSlots + gap * (maxSlots - 1))) / 2;
    const y = rects.parkingSlotsY - boxH / 2;

    ctx.save();
    this.roundRect(ctx, 20, y - 10, CanvasRenderer.LOGICAL_W - 40, boxH + 22, 18);
    ctx.fillStyle = '#6b7280';
    ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#9ca3af';
    ctx.stroke();

    const slotArr = slots.getSlotsReadonly();
    const selMode = gc.getSelectionMode();
    const pulse = 0.5 + 0.5 * Math.sin(this.pulseClock * 6);

    for (let i = 0; i < maxSlots; i++) {
      const bx = startX + i * (boxW + gap);
      const isLocked = i >= slots.slotCount;

      if (isLocked) {
        this.roundRect(ctx, bx, y, boxW, boxH, 12);
        ctx.fillStyle = '#4b5563';
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = '#fbbf24';
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#fde68a';
        ctx.font = '700 20px Microsoft YaHei, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🎬', bx + boxW / 2, y + boxH / 2 - 14);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 14px Microsoft YaHei, sans-serif';
        ctx.fillText('广告解锁', bx + boxW / 2, y + boxH / 2 + 14);

        this.hitRegions.push({
          id: `expand_slot_${i}`,
          kind: 'expand_slot',
          x: bx,
          y,
          w: boxW,
          h: boxH,
        });
        continue;
      }

      const vid = slotArr[i];
      const v = vid !== null ? gc.getVehicle(vid) : undefined;
      const canRainbowPick = v && v.state === 'Parked' && selMode === 'rainbow' && v.color !== 'rainbow';

      this.roundRect(ctx, bx, y, boxW, boxH, 12);
      ctx.fillStyle = canRainbowPick
        ? `rgba(244, 114, 182, ${0.42 + 0.25 * pulse})`
        : '#525b68';
      ctx.fill();
      ctx.lineWidth = canRainbowPick ? 2.8 : 1.8;
      ctx.strokeStyle = canRainbowPick ? '#ec4899' : '#d1d5db';
      ctx.stroke();

      if (v && v.state === 'Parked') {
        let cx = bx + boxW / 2;
        const cy = y + boxH / 2 - 6;
        const shake = this.shakes.get(v.id);
        if (shake) {
          const p = shake.elapsed / shake.duration;
          cx += Math.sin(p * Math.PI * 4) * (1 - p) * 6;
        }

        this.drawCarFit(ctx, v.size, 'U', v.color, cx, cy, boxW * 0.84, boxH * 0.68);

        if (canRainbowPick) {
          this.roundRect(ctx, cx - 32, y - 12, 64, 20, 10);
          ctx.fillStyle = '#db2777';
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.font = '700 12px Microsoft YaHei, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('点变万能', cx, y - 2);
        }

        // 候车槽放大同色剩余数大牌 (48×24，17px 粗字)
        const numW = 48;
        const numH = 24;
        this.roundRect(ctx, cx - numW / 2, y + boxH - numH + 3, numW, numH, 9);
        ctx.fillStyle = COLOR_HEX_MAP[v.color];
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 17px GameNum, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(v.remaining), cx, y + boxH - numH / 2 + 3.5);

        this.hitRegions.push({
          id: `slot_${i}`,
          kind: 'parking_slot',
          x: bx,
          y,
          w: boxW,
          h: boxH,
          vehicleId: v.id,
        });
      }
    }
    ctx.restore();
  }

  private drawParkingLot(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const src = gc.getDispatchSource();
    const rect = gc.getLayoutRects().parkingLot;
    const selMode = gc.getSelectionMode();

    ctx.save();
    this.roundRect(ctx, rect.x - 14, rect.y - 8, rect.w + 28, rect.h + 16, 20);
    ctx.fillStyle = '#e5e9f0';
    ctx.shadowColor = 'rgba(15, 23, 42, 0.16)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = selMode !== 'none' ? 4 : 2.5;
    ctx.strokeStyle = selMode === 'vip' ? '#f59e0b' : selMode === 'rainbow' ? '#ec4899' : '#cbd5e1';
    ctx.stroke();

    const cw = rect.w / src.cols;
    const ch = rect.h / src.rows;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    for (let r = 1; r < src.rows; r++) {
      ctx.beginPath();
      ctx.moveTo(rect.x, rect.y + r * ch);
      ctx.lineTo(rect.x + rect.w, rect.y + r * ch);
      ctx.stroke();
    }
    for (let c = 1; c < src.cols; c++) {
      ctx.beginPath();
      ctx.moveTo(rect.x + c * cw, rect.y);
      ctx.lineTo(rect.x + c * cw, rect.y + rect.h);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    const cars = src.listCars();
    cars.sort((a, b) => a.headRow - b.headRow || a.headCol - b.headCol);

    for (const lotCar of cars) {
      const v = gc.getVehicle(lotCar.vehicleId);
      if (!v) continue;

      let cx = v.state === 'ExitingDispatch' ? v.worldPos.x : src.getCarWorldCenter(lotCar, rect).x;
      let cy = v.state === 'ExitingDispatch' ? v.worldPos.y : src.getCarWorldCenter(lotCar, rect).y;

      const shake = this.shakes.get(v.id);
      if (shake) {
        const p = shake.elapsed / shake.duration;
        const offset = Math.sin(p * Math.PI * 3) * (1 - p) * 9;
        if (shake.dir === 'U') cy -= offset;
        else if (shake.dir === 'D') cy += offset;
        else if (shake.dir === 'L') cx -= offset;
        else cx += offset;
      }

      const isHorizontal = lotCar.dir === 'L' || lotCar.dir === 'R';
      const fp = lotCar.footprint.length;
      const maxW = isHorizontal ? cw * fp * 0.96 : cw * 0.95;
      const maxH = isHorizontal ? ch * 0.96 : ch * fp * 0.96;

      let rx = cx - maxW / 2;
      let ry = cy - maxH / 2;
      let rw = maxW;
      let rh = maxH;

      if (v.state === 'InDispatch') {
        rx = Math.min(...lotCar.footprint.map((f) => rect.x + f.col * cw));
        ry = Math.min(...lotCar.footprint.map((f) => rect.y + f.row * ch));
        rw = (isHorizontal ? fp : 1) * cw;
        rh = (isHorizontal ? 1 : fp) * ch;

        if (shake) {
          this.roundRect(ctx, rx + 2, ry + 2, rw - 4, rh - 4, 10);
          ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
          ctx.fill();
        }

        this.hitRegions.push({
          id: `dispatch_${v.id}`,
          kind: 'dispatch_car',
          x: rx,
          y: ry,
          w: rw,
          h: rh,
          vehicleId: v.id,
        });
      }

      ctx.save();
      ctx.shadowColor =
        selMode === 'vip'
          ? 'rgba(245, 158, 11, 0.45)'
          : selMode === 'rainbow'
          ? 'rgba(236, 72, 153, 0.45)'
          : 'rgba(15, 23, 42, 0.24)';
      ctx.shadowBlur = selMode !== 'none' ? 9 : 5;
      ctx.shadowOffsetY = 3;

      const { drawW, drawH } = this.drawCarFit(ctx, v.size, v.dir8, v.color, cx, cy, maxW, maxH);
      ctx.shadowColor = 'transparent';

      // 大号高清车辆数字徽章（28~34 × 22px，16px 加粗纯白数字 + 2px 亮白描边，不挡车顶大箭头！）
      if (v.state === 'InDispatch') {
        const isTwoDigit = v.remaining >= 10;
        const badgeW = isTwoDigit ? 34 : 28;
        const badgeH = 22;
        const bx = Math.min(rx + rw - badgeW - 1, cx + drawW * 0.50 - badgeW + 2);
        const by = Math.min(ry + rh - badgeH - 1, cy + drawH * 0.50 - badgeH + 2);

        this.roundRect(ctx, bx, by, badgeW, badgeH, 9);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 16px GameNum, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(v.remaining), bx + badgeW / 2, by + badgeH / 2 + 0.5);
      }
      ctx.restore();
    }

    // 停车场顶部大号图例/选车横幅
    if (selMode !== 'none') {
      this.roundRect(ctx, 105, rect.y - 26, 540, 32, 16);
      ctx.fillStyle = selMode === 'vip' ? '#b45309' : '#be185d';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#fde047';
      ctx.stroke();
      ctx.fillStyle = '#fef9c3';
      ctx.font = '700 16px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        selMode === 'vip'
          ? '✨ VIP 提车：点击任意被挡车辆立即提走'
          : '🌈 万能车变身：点击任意车辆升级为炫彩万能车',
        375,
        rect.y - 10
      );
    } else {
      this.roundRect(ctx, 195, rect.y - 24, 360, 26, 13);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 15px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('运输容量：小车 4 · 中车 8 · 大车 12', 375, rect.y - 11);
    }

    ctx.restore();
  }

  private drawEffects(ctx: CanvasRenderingContext2D, gc: GameController): void {
    for (const f of this.flyingFruits) {
      const t = Math.min(1, f.elapsed / f.duration);
      const liveTo = gc.getVehicle(f.vehicleId)?.worldPos ?? f.fallbackTo;
      const x = f.from.x + (liveTo.x - f.from.x) * t;
      const y = f.from.y + (liveTo.y - f.from.y) * t;
      const sz = 26 * (1 - 0.36 * t);
      const img = this.assets.getFruit(f.color);
      ctx.save();
      ctx.translate(x, y);
      if (img) ctx.drawImage(img, -sz / 2, -sz / 2, sz, sz);
      ctx.restore();
    }

    for (const p of this.particles) {
      const alpha = Math.max(0, 1 - p.elapsed / p.duration);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.5 + 0.5 * alpha), 0, Math.PI * 2);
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
      ctx.lineWidth = 4.5;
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
      this.roundRect(ctx, 115, 492, 520, 38, 19);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#fde047';
      ctx.stroke();
      ctx.fillStyle = '#fef9c3';
      ctx.font = '700 17px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.bannerText, 375, 511);
      ctx.restore();
    }

    if (this.levelIntroTimer > 0 && this.levelIntroText) {
      const alpha = Math.min(1, this.levelIntroTimer * 2.0);
      ctx.save();
      ctx.globalAlpha = alpha;
      this.roundRect(ctx, 115, 280, 520, 126, 24);
      const grad = ctx.createLinearGradient(115, 280, 635, 406);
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
      ctx.font = '700 34px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.levelIntroText, 375, 326);

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 18.5px Microsoft YaHei, sans-serif';
      ctx.fillText(this.levelIntroSub, 375, 374);
      ctx.restore();
    }
  }

  private drawHudAndItems(ctx: CanvasRenderingContext2D, gc: GameController, W: number, H: number): void {
    const snap = gc.buildSnapshot();
    const cfg = gc.getConfig();

    ctx.save();

    // ---------------- 第 1 排：超大高清晰主 HUD 栏 (y = 10..58，全员 19~24px 大字) ----------------
    // 1. 设置齿轮 (x=14..62)
    this.roundRect(ctx, 14, 10, 48, 48, 14);
    ctx.fillStyle = '#0ea5e9';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 24px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⚙', 38, 34);
    this.hitRegions.push({ id: 'btn_settings', kind: 'hud_settings', x: 14, y: 10, w: 48, h: 48 });

    // 2. 倍速按钮 (x=68..126)
    this.roundRect(ctx, 68, 10, 58, 48, 14);
    ctx.fillStyle = snap.speedScale > 1 ? '#ea580c' : '#475569';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 20px GameNum, sans-serif';
    ctx.fillText(`×${snap.speedScale}`, 97, 35);
    this.hitRegions.push({ id: 'btn_speed', kind: 'hud_speed', x: 68, y: 10, w: 58, h: 48 });

    // 3. 居中超大双模式切换胶囊：「◎ 圆形 | ⊞ 矩形」(x=134..406)
    const swX = 134;
    const swY = 10;
    const swW = 272;
    const swH = 48;
    const halfW = swW / 2;
    this.roundRect(ctx, swX, swY, swW, swH, 24);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();

    const isCirc = snap.mode === 'circular';
    this.roundRect(ctx, isCirc ? swX + 4 : swX + halfW + 1, swY + 4, halfW - 5, swH - 8, 20);
    ctx.fillStyle = isCirc ? '#16a34a' : '#d97706';
    ctx.fill();

    ctx.font = '700 19px Microsoft YaHei, sans-serif';
    ctx.fillStyle = isCirc ? '#ffffff' : '#cbd5e1';
    ctx.fillText('◎ 圆形', swX + halfW / 2, swY + 25);
    ctx.fillStyle = !isCirc ? '#ffffff' : '#cbd5e1';
    ctx.fillText('⊞ 矩形', swX + halfW * 1.5, swY + 25);

    this.hitRegions.push({
      id: 'btn_mode_circular',
      kind: 'hud_mode',
      modeTarget: 'circular',
      x: swX,
      y: swY,
      w: halfW,
      h: swH,
    });
    this.hitRegions.push({
      id: 'btn_mode_rect',
      kind: 'hud_mode',
      modeTarget: 'rect',
      x: swX + halfW,
      y: swY,
      w: halfW,
      h: swH,
    });

    // 4. 关号牌 (x=414..544)
    this.roundRect(ctx, 414, 10, 130, 48, 24);
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 20px Microsoft YaHei, sans-serif';
    ctx.fillText(cfg.name, 479, 35);

    // 5. 钻石商店余额 (x=552..736)
    const dmX = 552;
    const dmY = 10;
    const dmW = 184;
    const dmH = 48;
    this.roundRect(ctx, dmX, dmY, dmW, dmH, 24);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#38bdf8';
    ctx.stroke();
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '700 20px GameNum, Microsoft YaHei, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`💎 ${snap.diamonds}`, dmX + 14, dmY + 25);

    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(dmX + dmW - 23, dmY + 24, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 20px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('+', dmX + dmW - 23, dmY + 24.5);
    this.hitRegions.push({ id: 'btn_diamond_shop', kind: 'hud_diamond_shop', x: dmX, y: dmY, w: dmW, h: dmH });

    // ---------------- 第 2 排：清晰居中 1:1 实时余量信息胶囊 (y = 62..88，16px 清晰大字) ----------------
    const totalLeftCars =
      snap.remainingParkingCars + snap.parkedVehicles.length + snap.vipVehicles.length + snap.onTrackCount;
    this.roundRect(ctx, 138, 62, 474, 26, 13);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#64748b';
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 15.5px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    const statLabel =
      snap.reserveTiles > 0
        ? `🍎 剩余果蔬 ${snap.remainingTiles}（场上 ${snap.onBoardTiles} + 待补 ${snap.reserveTiles}） · 🚌 ${totalLeftCars} 辆`
        : `🍎 剩余果蔬 ${snap.remainingTiles} 颗  ·  🚌 剩余车辆 ${totalLeftCars} 辆`;
    ctx.fillText(statLabel, 375, 75.5);

    // ---------------- 底部并排 4 个金色道具按钮（全面放大标签与次数） ----------------
    const btnW = 152;
    const btnH = 88;
    const gap = 22;
    const startX = (W - (btnW * 4 + gap * 3)) / 2;
    const btnY = H - btnH - 12;

    const specs: Array<{ type: ItemType; title: string }> = [
      { type: 'Refresh', title: '刷新' },
      { type: 'VipRemove', title: '消除' },
      { type: 'Sort', title: '排序' },
      { type: 'RainbowCar', title: '万能车' },
    ];

    specs.forEach((sp, idx) => {
      const bx = startX + idx * (btnW + gap);
      const st = snap.itemStates[sp.type];
      const exhausted = st.usedInLevel >= st.maxPerLevel;
      const isSelected =
        (sp.type === 'VipRemove' && snap.selectionMode === 'vip') ||
        (sp.type === 'RainbowCar' && snap.selectionMode === 'rainbow');

      ctx.save();
      if (exhausted) ctx.globalAlpha = 0.52;

      ctx.font = '700 21px GameNum, Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4.6;
      ctx.strokeStyle = '#3f2e18';
      ctx.strokeText(`${st.usedInLevel}/${st.maxPerLevel}`, bx + btnW / 2, btnY - 12);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${st.usedInLevel}/${st.maxPerLevel}`, bx + btnW / 2, btnY - 12);

      this.roundRect(ctx, bx, btnY + 4, btnW, btnH - 2, 16);
      ctx.fillStyle = '#b45309';
      ctx.fill();

      this.roundRect(ctx, bx, btnY, btnW, btnH - 6, 16);
      const goldGrad = ctx.createLinearGradient(bx, btnY, bx, btnY + btnH);
      goldGrad.addColorStop(0, isSelected ? '#fef08a' : '#fde047');
      goldGrad.addColorStop(1, isSelected ? '#f59e0b' : '#eab308');
      ctx.fillStyle = goldGrad;
      ctx.fill();
      ctx.lineWidth = isSelected ? 4 : 3;
      ctx.strokeStyle = isSelected ? '#ef4444' : '#78350f';
      ctx.stroke();

      if (sp.type === 'Refresh') {
        this.drawCarFit(ctx, 'S', 'UR', 'red', bx + 78, btnY + 28, 72, 46);
        ctx.font = '700 28px Microsoft YaHei, sans-serif';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#14532d';
        ctx.strokeText('⟳', bx + 46, btnY + 32);
        ctx.fillStyle = '#4ade80';
        ctx.fillText('⟳', bx + 46, btnY + 32);
      } else if (sp.type === 'VipRemove') {
        this.drawCarFit(ctx, 'L', 'UL', 'blue', bx + 76, btnY + 26, 86, 50);
        ctx.font = '700 22px GameTitle, sans-serif';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#0f172a';
        ctx.strokeText('vip', bx + btnW / 2, btnY + 38);
        ctx.fillStyle = '#ffffff';
        ctx.fillText('vip', bx + btnW / 2, btnY + 38);
      } else if (sp.type === 'Sort') {
        const fruitA = this.assets.getFruit('orange');
        const fruitB = this.assets.getFruit('cyan');
        if (fruitA) ctx.drawImage(fruitA, bx + 80, btnY + 7, 32, 32);
        if (fruitB) ctx.drawImage(fruitB, bx + 95, btnY + 19, 32, 32);
        ctx.font = '700 26px Microsoft YaHei, sans-serif';
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = '#14532d';
        ctx.strokeText('⇄', bx + 50, btnY + 28);
        ctx.fillStyle = '#38bdf8';
        ctx.fillText('⇄', bx + 50, btnY + 28);
      } else {
        this.drawCarFit(ctx, 'M', 'UR', 'rainbow', bx + 76, btnY + 28, 80, 48);
        ctx.font = '700 20px Microsoft YaHei, sans-serif';
        ctx.fillStyle = '#fef08a';
        ctx.fillText('★', bx + 112, btnY + 20);
      }

      ctx.font = '700 24px Microsoft YaHei, sans-serif';
      ctx.lineWidth = 5.5;
      ctx.strokeStyle = '#451a03';
      ctx.strokeText(sp.title, bx + btnW / 2, btnY + btnH - 16);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(sp.title, bx + btnW / 2, btnY + btnH - 16);

      if (!exhausted) {
        const badgeX = bx + btnW - 5;
        const badgeY = btnY + 1;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, 16, 0, Math.PI * 2);
        if (st.charges > 0) ctx.fillStyle = '#16a34a';
        else if (!st.freeUnlockedInLevel) ctx.fillStyle = st.freeUnlockMethod === 'share' ? '#22c55e' : '#0ea5e9';
        else ctx.fillStyle = '#475569';
        ctx.fill();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 16px Microsoft YaHei, sans-serif';
        const tag =
          st.charges > 0
            ? String(st.charges)
            : !st.freeUnlockedInLevel
            ? st.freeUnlockMethod === 'share'
              ? '转'
              : '赏'
            : '+';
        ctx.fillText(tag, badgeX, badgeY + 1);
      }

      ctx.restore();

      this.hitRegions.push({
        id: `item_${sp.type}`,
        kind: 'item',
        x: bx,
        y: btnY - 14,
        w: btnW,
        h: btnH + 16,
        itemType: sp.type,
      });
    });

    ctx.restore();
  }

  private drawOverlays(
    ctx: CanvasRenderingContext2D,
    gc: GameController,
    W: number,
    H: number,
    winAutoTimerSec: number
  ): void {
    const status = gc.getStatus();
    const snap = gc.buildSnapshot();

    if (this.activeModal.type !== 'none') {
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.fillRect(0, 0, W, H);

      if (this.activeModal.type === 'unlock_prompt') {
        const m = this.activeModal;
        this.roundRect(ctx, 95, 415, 560, 410, 26);
        ctx.fillStyle = '#f8fafc';
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = m.method === 'share' ? '#22c55e' : m.method === 'ad' ? '#0ea5e9' : '#f59e0b';
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 30px Microsoft YaHei, sans-serif';
        ctx.fillText(m.title, 375, 478);

        ctx.fillStyle = '#475569';
        ctx.font = '600 19px Microsoft YaHei, sans-serif';
        ctx.fillText(m.desc, 375, 548);

        if (m.watchingProgress !== undefined) {
          this.roundRect(ctx, 165, 610, 420, 32, 16);
          ctx.fillStyle = '#e2e8f0';
          ctx.fill();
          this.roundRect(ctx, 167, 612, Math.max(24, 416 * m.watchingProgress), 28, 14);
          ctx.fillStyle = '#0ea5e9';
          ctx.fill();
          ctx.fillStyle = '#0f172a';
          ctx.font = '700 17px Microsoft YaHei, sans-serif';
          ctx.fillText('正在完成解锁验证...', 375, 676);
        } else {
          const okLabel =
            m.method === 'share'
              ? '📤 立即转发免费领'
              : m.method === 'ad'
              ? '🎬 模拟看广告解锁'
              : `💎 支付 ${m.costDiamonds ?? 60} 钻石解锁`;
          this.drawModalBtn(ctx, 150, 620, 450, 64, okLabel, '#16a34a', 'confirm_unlock');
          this.drawModalBtn(ctx, 220, 708, 310, 54, '暂不解锁', '#64748b', 'close_modal');
        }
      } else if (this.activeModal.type === 'diamond_shop') {
        this.roundRect(ctx, 70, 286, 610, 700, 26);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#38bdf8';
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#7dd3fc';
        ctx.font = '700 32px Microsoft YaHei, sans-serif';
        ctx.fillText('💎 钻石充值商店', 375, 342);

        ctx.fillStyle = '#cbd5e1';
        ctx.font = '600 18px Microsoft YaHei, sans-serif';
        const sub = this.activeModal.fromLabel
          ? `${this.activeModal.fromLabel} · 当前余额: 💎 ${snap.diamonds}`
          : `当前钻石余额: 💎 ${snap.diamonds}（道具多次使用需消耗钻石）`;
        ctx.fillText(sub, 375, 388);

        DIAMOND_PACKAGES.forEach((pkg, idx) => {
          const row = Math.floor(idx / 2);
          const col = idx % 2;
          const bx = 105 + col * 275;
          const by = 435 + row * 200;
          const bw = 256;
          const bh = 178;

          this.roundRect(ctx, bx, by, bw, bh, 18);
          ctx.fillStyle = '#1e293b';
          ctx.fill();
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = pkg.tag ? '#facc15' : '#475569';
          ctx.stroke();

          if (pkg.tag) {
            this.roundRect(ctx, bx + bw - 88, by - 11, 82, 24, 12);
            ctx.fillStyle = '#dc2626';
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.font = '700 14px Microsoft YaHei, sans-serif';
            ctx.fillText(pkg.tag, bx + bw - 47, by + 1);
          }

          ctx.fillStyle = '#7dd3fc';
          ctx.font = '700 30px GameNum, Microsoft YaHei, sans-serif';
          ctx.fillText(`💎 ${pkg.diamonds}`, bx + bw / 2, by + 54);
          ctx.fillStyle = '#cbd5e1';
          ctx.font = '700 16px Microsoft YaHei, sans-serif';
          ctx.fillText(pkg.title, bx + bw / 2, by + 94);

          this.drawModalBtn(
            ctx,
            bx + 20,
            by + 116,
            bw - 40,
            46,
            `¥${pkg.priceYuan} 模拟购买`,
            '#0284c7',
            `buy_pack:${pkg.id}`
          );
        });

        this.drawModalBtn(ctx, 230, 868, 290, 56, '关闭商店', '#475569', 'close_modal');
      } else if (this.activeModal.type === 'settings') {
        this.roundRect(ctx, 125, 376, 500, 500, 26);
        ctx.fillStyle = '#f8fafc';
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#64748b';
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 30px Microsoft YaHei, sans-serif';
        ctx.fillText('游戏设置', 375, 432);

        this.drawModalBtn(ctx, 180, 486, 390, 58, '继续游戏', '#16a34a', 'close_modal');
        this.drawModalBtn(ctx, 180, 560, 390, 58, '重新开始本关', '#f59e0b', 'restart');
        this.drawModalBtn(ctx, 180, 634, 188, 56, '本地存档', '#0284c7', 'save_game');
        this.drawModalBtn(ctx, 382, 634, 188, 56, '读取存档', '#475569', 'load_game');
        this.drawModalBtn(ctx, 180, 708, 390, 56, '切换音效 开/关', '#6366f1', 'toggle_sound');
      }

      ctx.restore();
      return;
    }

    if (status === 'Running') return;

    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
    ctx.fillRect(0, 0, W, H);

    this.roundRect(ctx, 88, 405, 574, 430, 28);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = status === 'Won' ? '#22c55e' : '#ef4444';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 34px Microsoft YaHei, sans-serif';

    const modeTitle = snap.mode === 'rect' ? '矩形模式' : '圆形模式';
    if (status === 'Won') {
      ctx.fillText(`🎉 ${modeTitle} · 第 ${snap.modeLevelIndex} 关 通关！`, 375, 486);
      ctx.fillStyle = '#15803d';
      ctx.font = '700 22px Microsoft YaHei, sans-serif';
      ctx.fillText('果蔬 0 剩余 · 车辆 0 剩余（1:1 全部清空）', 375, 554);

      const remainAuto = Math.max(0.1, winAutoTimerSec).toFixed(1);
      ctx.fillStyle = '#ea580c';
      ctx.font = '700 20px Microsoft YaHei, sans-serif';
      ctx.fillText(
        snap.modeLevelIndex === 1
          ? `即将自动进入第 2 关（难度飙升）... ${remainAuto}s`
          : `即将自动进入第 ${snap.modeLevelIndex + 1} 关... ${remainAuto}s`,
        375,
        618
      );
      this.drawModalBtn(ctx, 180, 682, 390, 64, '立即进入下一关', '#16a34a', 'next_level');
    } else if (status === 'Lost') {
      ctx.fillText('😅 候车槽满啦！', 375, 484);
      ctx.fillStyle = '#475569';
      ctx.font = '700 20px Microsoft YaHei, sans-serif';
      ctx.fillText('可解锁额外候车槽或使用 VIP消除 / 万能车 翻盘', 375, 548);
      if (snap.parkingSlotCount < snap.parkingMaxSlots) {
        this.drawModalBtn(ctx, 145, 610, 460, 60, '🎬 看广告解锁额外候车槽 +1', '#0284c7', 'revive_expand_slot');
      } else {
        this.drawModalBtn(ctx, 145, 610, 460, 60, '🔄 免费重置本关再次挑战', '#f59e0b', 'restart');
      }
      this.drawModalBtn(ctx, 210, 690, 330, 56, '重新挑战本关', '#64748b', 'restart');
    } else {
      ctx.fillText('游戏已暂停', 375, 495);
      this.drawModalBtn(ctx, 190, 580, 370, 64, '继续游戏', '#16a34a', 'resume');
      this.drawModalBtn(ctx, 190, 670, 370, 58, '重新开始本关', '#475569', 'restart');
    }
    ctx.restore();
  }

  private drawModalBtn(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    bg: string,
    action: string
  ): void {
    this.roundRect(ctx, x, y, w, h, 14);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = 'rgba(255,255,255,0.72)';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 21px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h / 2 + 1);

    this.hitRegions.push({ id: `modal_${action}`, kind: 'modal_btn', x, y, w, h, action });
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }
}
