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
 * 750×1334 竖屏双模式渲染器：
 * - 全部车型统一经 AssetLoader 图集绘制，彻底根治 L 号大巴丢图；
 * - 支持圆形同心环轨道与矩形 Z 字折线轨道 + 两侧木框三角箭头入口金光弹出；
 * - 彻底移除候车区绿色发车提示与绿框，保持简洁直觉玩法；
 * - 顶部 HUD 集成「圆形 / 矩形」双模式切换胶囊与实时 1:1 统计。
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

  /** 矩形模式：入口箭头弹出果蔬时点亮金光脉冲与微粒子 */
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

  /** 临路果蔬直飞实时车厢（杜绝飞向外圈视觉假象） */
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
        size: 2.8 + Math.random() * 2,
        elapsed: 0,
        duration: 0.22,
      });
    }
    if (combo >= 3 && combo % 2 === 1) {
      this.floatTexts = this.floatTexts.filter((t) => !t.text.startsWith('连击'));
      this.floatTexts.push({
        text: `连击 ×${combo}`,
        x: hubCenter.x,
        y: hubCenter.y - 32,
        color: '#fef08a',
        size: combo >= 10 ? 23 : 19,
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

  spawnFloatText(text: string, x: number, y: number, color = '#ffffff', size = 22): void {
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
      this.drawBoardLayer(ctx, gc);
      this.drawOnTrackVehicles(ctx, gc);
      this.drawRectTunnelCap(ctx, gc);
      this.drawRectSideHud(ctx, gc);
    } else {
      this.drawCircularTrackLayer(ctx, gc);
      this.drawBoardLayer(ctx, gc);
      this.drawOnTrackVehicles(ctx, gc);
    }
    this.drawVipDock(ctx, gc);
    this.drawParkingSlots(ctx, gc);
    this.drawParkingLot(ctx, gc);
    this.drawEffects(ctx, gc);
    this.drawHudAndItems(ctx, gc, W, H);
    this.drawOverlays(ctx, gc, W, H, winAutoTimerSec);
  }

  /** 统一车模精灵绘制（图集帧按纵横比居中适配，返回绘制尺寸） */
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
    // 兜底占位（正常图集就绪时永不触发）
    this.roundRect(ctx, cx - maxW / 2, cy - maxH / 2, maxW, maxH, 8);
    ctx.fillStyle = COLOR_HEX_MAP[color];
    ctx.fill();
    return { drawW: maxW, drawH: maxH };
  }

  private drawBgLayer(ctx: CanvasRenderingContext2D, gc: GameController, W: number, H: number): void {
    const isRect = gc.getMode() === 'rect';
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    if (isRect) {
      grad.addColorStop(0, '#2e7d47');
      grad.addColorStop(0.41, '#3b9255');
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
      } else {
        ctx.fillStyle = 'rgba(248, 251, 245, 0.88)';
        ctx.beginPath();
        ctx.arc(b.centerX, b.centerY, outerR, 0, Math.PI * 2);
        ctx.fill();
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
    ctx.lineWidth = 2.4;
    ctx.setLineDash([10, 11]);
    ctx.lineDashOffset = -this.pulseClock * 36 * gc.getSpeedScale();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.stroke();
    ctx.setLineDash([]);

    const roadHalfW = (TRACK_IMG_ROAD_WIDTH * scale) / 2;
    const hubR = Math.max(30, b.trackRadius - roadHalfW - 8);
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(b.centerX, b.centerY, hubR, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = snap.onTrackCount >= snap.maxOnTrack ? '#ef4444' : '#64748b';
    ctx.stroke();

    ctx.fillStyle = snap.onTrackCount >= snap.maxOnTrack ? '#dc2626' : '#1e293b';
    ctx.font = `700 ${hubR >= 44 ? 22 : 18}px GameNum, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${snap.onTrackCount}/${snap.maxOnTrack}`, b.centerX, b.centerY - 3);

    ctx.fillStyle = '#64748b';
    ctx.font = '600 10.5px Microsoft YaHei, sans-serif';
    ctx.fillText('在轨', b.centerX, b.centerY + 14);
    ctx.restore();
  }

  /**
   * 矩形 / Z 字折线模式场地、木框三角入口箭头与立体道路渲染
   */
  private drawRectArenaAndTrack(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const board = gc.getBoard();
    const track = gc.getTrack();
    if (!(board instanceof RectBoardModel) || !(track instanceof PolylineTrackPath)) return;
    const cfg = board.config;
    const { frameX, frameY, frameW, frameH, wallThickness, roadWidth } = cfg;

    ctx.save();

    // 1. 翠绿草坪立体外围框
    this.roundRect(ctx, frameX - 8, frameY - 6, frameW + 16, frameH + 14, 22);
    ctx.fillStyle = '#73c053';
    ctx.shadowColor = 'rgba(15, 23, 42, 0.34)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 5;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#a7e37e';
    ctx.stroke();

    // 2. 暖米色果蔬沙地底板（高对比突出 9 色果蔬与折线灰路）
    this.roundRect(ctx, frameX, frameY, frameW, frameH, 16);
    ctx.fillStyle = '#f3e5be';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#5a9940';
    ctx.stroke();

    // 3. 左右两侧木纹色入口墙条（贴合图 4 经典木框三角箭头）
    ctx.save();
    this.roundRect(ctx, frameX, frameY, frameW, frameH, 16);
    ctx.clip();

    // 左木墙
    const leftGrad = ctx.createLinearGradient(frameX, 0, frameX + wallThickness, 0);
    leftGrad.addColorStop(0, '#c8915b');
    leftGrad.addColorStop(0.7, '#dfb17e');
    leftGrad.addColorStop(1, '#9c6233');
    ctx.fillStyle = leftGrad;
    ctx.fillRect(frameX, frameY, wallThickness, frameH);

    // 右木墙
    const rightGrad = ctx.createLinearGradient(frameX + frameW - wallThickness, 0, frameX + frameW, 0);
    rightGrad.addColorStop(0, '#9c6233');
    rightGrad.addColorStop(0.3, '#dfb17e');
    rightGrad.addColorStop(1, '#c8915b');
    ctx.fillStyle = rightGrad;
    ctx.fillRect(frameX + frameW - wallThickness, frameY, wallThickness, frameH);

    // 淡色网格线，突出规整等大果蔬列
    ctx.strokeStyle = 'rgba(161, 134, 88, 0.16)';
    ctx.lineWidth = 1;
    for (const lane of cfg.lanes) {
      for (let d = 0; d < lane.visibleDepth; d++) {
        const p = board.computeSlotPos(d, lane.laneIndex);
        ctx.strokeRect(
          p.x - cfg.stepX / 2,
          p.y - cfg.stepY / 2,
          cfg.stepX,
          cfg.stepY
        );
      }
    }

    // 4. 绘制立体 Z 字圆角折线道路
    const pts = track.points;
    if (pts.length >= 2) {
      const tracePath = () => {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      };

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // 外路沿阴影
      tracePath();
      ctx.lineWidth = roadWidth + 10;
      ctx.strokeStyle = 'rgba(100, 86, 62, 0.30)';
      ctx.stroke();

      // 路肩白灰边
      tracePath();
      ctx.lineWidth = roadWidth + 5;
      ctx.strokeStyle = '#d6d3c4';
      ctx.stroke();

      // 主路面（温润灰褐路面，清晰衬托所有 9 色车辆）
      tracePath();
      ctx.lineWidth = roadWidth;
      ctx.strokeStyle = '#9aa4b2';
      ctx.stroke();

      // 内道浅灰高光带
      tracePath();
      ctx.lineWidth = roadWidth - 10;
      ctx.strokeStyle = '#b4becb';
      ctx.stroke();

      // 动态流动中心虚线（提示从右下 -> 左拐 -> 右上的行车方向）
      tracePath();
      ctx.lineWidth = 2.6;
      ctx.setLineDash([10, 12]);
      ctx.lineDashOffset = -this.pulseClock * 40 * gc.getSpeedScale();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.80)';
      ctx.stroke();
      ctx.setLineDash([]);

      // 沿路面绘制若干方向小三角标
      const chevCount = 5;
      for (let c = 1; c <= chevCount; c++) {
        const d = track.entryLength + (track.ringLength * c) / (chevCount + 1);
        const pose = track.sample(d);
        ctx.save();
        ctx.translate(pose.pos.x, pose.pos.y);
        ctx.rotate((pose.tangentDeg * Math.PI) / 180);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(-6, -7);
        ctx.lineTo(3, 0);
        ctx.lineTo(-6, 7);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 5. 绘制每条通道墙边的三角形补充入口箭头（含弹出金光特效）
    for (const lane of cfg.lanes) {
      if (!lane.hasSpawner) continue;
      const remain = board.getSpawnerRemaining(lane.laneIndex);
      const flash = this.spawnerFlashes.get(lane.laneIndex);
      const flashRatio = flash ? Math.max(0, 1 - flash.elapsed / flash.duration) : 0;

      const ax = lane.spawnerPos.x;
      const ay = lane.spawnerPos.y;
      const dir = lane.pushDirX; // +1 右指 ▶，-1 左指 ◀
      const triSize = 8.5;

      ctx.save();
      if (flashRatio > 0) {
        ctx.shadowColor = '#facc15';
        ctx.shadowBlur = 14 * flashRatio;
      }
      ctx.beginPath();
      ctx.moveTo(ax + dir * triSize, ay);
      ctx.lineTo(ax - dir * (triSize * 0.72), ay - triSize * 0.85);
      ctx.lineTo(ax - dir * (triSize * 0.72), ay + triSize * 0.85);
      ctx.closePath();

      if (flashRatio > 0) {
        ctx.fillStyle = '#fef08a';
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2.5;
      } else if (remain > 0) {
        ctx.fillStyle = '#6b3a17';
        ctx.strokeStyle = '#f8dfba';
        ctx.lineWidth = 1.5;
      } else {
        ctx.fillStyle = 'rgba(107, 58, 23, 0.25)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
        ctx.lineWidth = 1;
      }
      ctx.fill();
      ctx.stroke();

      // 若仍在弹出金光中，画向内扩散的金色短流线（图 4 步骤 4 视觉提示）
      if (flashRatio > 0) {
        ctx.globalAlpha = flashRatio;
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(ax + dir * (triSize + 2), ay);
        ctx.lineTo(ax + dir * (triSize + 14), ay);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.restore(); // end clip
    ctx.restore();
  }

  /** 矩形模式右上角白色拱形隧道门罩（覆于离场车辆之上，严格沿道路切线贴合右上出口） */
  private drawRectTunnelCap(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const board = gc.getBoard();
    if (!(board instanceof RectBoardModel)) return;
    const pts = board.config.roadWaypoints;
    const prevPt = pts[pts.length - 2];
    const exitPt = pts[pts.length - 1];
    if (!prevPt || !exitPt) return;

    const dirRad = Math.atan2(exitPt.y - prevPt.y, exitPt.x - prevPt.x);
    ctx.save();
    ctx.translate(exitPt.x - 10, exitPt.y + 8);
    ctx.rotate(dirRad + Math.PI / 2);

    // 隧道洞口深色内壁
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(0, 0, 21, Math.PI, 0);
    ctx.lineTo(21, 9);
    ctx.lineTo(-21, 9);
    ctx.closePath();
    ctx.fill();

    // 立体白色拱门外框
    ctx.lineWidth = 6.5;
    ctx.strokeStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(0, 0, 23, Math.PI, 0);
    ctx.stroke();

    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#64748b';
    ctx.beginPath();
    ctx.arc(0, 0, 26.5, Math.PI, 0);
    ctx.stroke();
    ctx.restore();
  }

  /** 矩形模式右侧对称状态牌（显示在轨车辆数与入口箭头储备果蔬数） */
  private drawRectSideHud(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const snap = gc.buildSnapshot();
    const x = 644;
    const y = 416;
    const w = 94;
    const h = 104;

    ctx.save();
    this.roundRect(ctx, x, y, w, h, 14);
    ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
    ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = snap.onTrackCount >= snap.maxOnTrack ? '#ef4444' : '#64748b';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#64748b';
    ctx.font = '700 11px Microsoft YaHei, sans-serif';
    ctx.fillText('在轨车辆', x + w / 2, y + 18);

    ctx.fillStyle = snap.onTrackCount >= snap.maxOnTrack ? '#dc2626' : '#0f172a';
    ctx.font = '700 22px GameNum, sans-serif';
    ctx.fillText(`${snap.onTrackCount}/${snap.maxOnTrack}`, x + w / 2, y + 40);

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 12, y + 58);
    ctx.lineTo(x + w - 12, y + 58);
    ctx.stroke();

    ctx.fillStyle = '#92400e';
    ctx.font = '700 10.5px Microsoft YaHei, sans-serif';
    ctx.fillText('▶ 入口储备', x + w / 2, y + 73);

    ctx.fillStyle = '#b45309';
    ctx.font = '700 16px GameNum, sans-serif';
    ctx.fillText(String(snap.reserveTiles), x + w / 2, y + 91);
    ctx.restore();
  }

  private drawBoardLayer(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const board = gc.getBoard();
    const tiles = board.allActiveTiles();
    if (gc.getMode() === 'rect') {
      tiles.sort((a, b) => a.logicalPos.y - b.logicalPos.y || b.ring - a.ring);
    } else {
      tiles.sort((a, b) => b.ring - a.ring || a.slot - b.slot);
    }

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

  private drawOnTrackVehicles(ctx: CanvasRenderingContext2D, gc: GameController): void {
    let roadWidth: number;
    if (gc.getMode() === 'rect' && gc.getConfig().rectBoard) {
      roadWidth = gc.getConfig().rectBoard!.roadWidth;
    } else {
      const b = gc.getConfig().board;
      roadWidth = TRACK_IMG_ROAD_WIDTH * (b.trackRadius / TRACK_IMG_RADIUS);
    }
    const maxCarSpan = Math.max(30, Math.round(roadWidth * 0.86));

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

    const pillW = 26;
    const pillH = 16;
    const by = cy - targetSpan * 0.46;
    this.roundRect(ctx, cx - pillW / 2, by - pillH / 2, pillW, pillH, 8);
    ctx.fillStyle = v.remaining <= 0 ? '#16a34a' : 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = v.isVip ? '#fde047' : '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 11px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(v.remaining <= 0 ? '满' : String(v.remaining), cx, by + 0.5);
    ctx.restore();
  }

  /**
   * 独立 VIP 专属车位（位于左下空区，不占下方基础候车槽，无绿色发车指引）
   */
  private drawVipDock(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const vipIds = gc.getVipSlotIds();
    const selMode = gc.getSelectionMode();
    const dockX = 12;
    const dockY = 454;
    const dockW = 92;
    const dockH = 66;

    ctx.save();
    this.roundRect(ctx, dockX, dockY, dockW, dockH, 13);
    ctx.fillStyle = vipIds.length > 0 ? 'rgba(254, 243, 199, 0.96)' : 'rgba(255, 251, 235, 0.82)';
    ctx.fill();
    ctx.lineWidth = vipIds.length > 0 ? 3 : 2;
    ctx.setLineDash(vipIds.length > 0 ? [] : [5, 4]);
    ctx.strokeStyle = '#f59e0b';
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#b45309';
    ctx.font = '700 10.5px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(vipIds.length > 0 ? `VIP 专位 (${vipIds.length})` : 'VIP 专位', dockX + dockW / 2, dockY + 11);

    if (vipIds.length === 0) {
      ctx.fillStyle = '#92400e';
      ctx.font = '600 9.5px Microsoft YaHei, sans-serif';
      ctx.fillText('空位待命', dockX + dockW / 2, dockY + 38);
      ctx.restore();
      return;
    }

    const frontVid = vipIds[0];
    const v = gc.getVehicle(frontVid);
    if (v && v.state === 'Parked') {
      let cx = dockX + dockW / 2;
      const cy = dockY + 37;
      const shake = this.shakes.get(v.id);
      if (shake) {
        const p = shake.elapsed / shake.duration;
        cx += Math.sin(p * Math.PI * 4) * (1 - p) * 6;
      }

      this.drawCarFit(ctx, v.size, 'U', v.color, cx, cy, 48, 34);

      this.roundRect(ctx, cx - 15, dockY + dockH - 16, 30, 15, 6);
      ctx.fillStyle = COLOR_HEX_MAP[v.color];
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 11px GameNum, sans-serif';
      ctx.fillText(String(v.remaining), cx, dockY + dockH - 8.5);

      // 仅在玩家主动开启「万能车」选车道具时显示变身提示，常规状态不显示任何绿色指引
      if (selMode === 'rainbow' && v.color !== 'rainbow') {
        this.roundRect(ctx, cx - 30, dockY - 12, 60, 16, 8);
        ctx.fillStyle = '#db2777';
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 10px Microsoft YaHei, sans-serif';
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
   * 候车槽渲染（纯净统一中性卡槽，彻底去除绿色底光/绿框/"点击发车"指引，让玩家自主领悟玩法）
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
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = '#fbbf24';
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#fde68a';
        ctx.font = '700 18px Microsoft YaHei, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🎬', bx + boxW / 2, y + boxH / 2 - 12);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 11px Microsoft YaHei, sans-serif';
        ctx.fillText('广告解锁', bx + boxW / 2, y + boxH / 2 + 12);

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
        const cy = y + boxH / 2 - 4;
        const shake = this.shakes.get(v.id);
        if (shake) {
          const p = shake.elapsed / shake.duration;
          cx += Math.sin(p * Math.PI * 4) * (1 - p) * 6;
        }

        this.drawCarFit(ctx, v.size, 'U', v.color, cx, cy, boxW * 0.84, boxH * 0.72);

        if (canRainbowPick) {
          this.roundRect(ctx, cx - 28, y - 10, 56, 17, 8.5);
          ctx.fillStyle = '#db2777';
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.font = '700 10px Microsoft YaHei, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('点变万能', cx, y - 1.5);
        }

        // 底部同色圆角剩余运输数量牌
        const numW = 36;
        const numH = 18;
        this.roundRect(ctx, cx - numW / 2, y + boxH - numH + 2, numW, numH, 7);
        ctx.fillStyle = COLOR_HEX_MAP[v.color];
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 13px GameNum, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(v.remaining), cx, y + boxH - numH / 2 + 2.5);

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
    this.roundRect(ctx, rect.x - 14, rect.y - 10, rect.w + 28, rect.h + 20, 20);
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
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.26)';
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
      // 保持饱满且严格不溢出第 0 行上沿，避免与上方图例胶囊贴边
      const maxW = isHorizontal ? cw * fp * 0.96 : cw * 0.96;
      const maxH = isHorizontal ? ch * 1.00 : ch * fp * 0.96;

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

      // 每辆车右下角精巧数字角标（4 / 8 / 12），绝不遮挡车顶白色方向箭头
      if (v.state === 'InDispatch') {
        const badgeW = 21;
        const badgeH = 14;
        const bx = cx + drawW * 0.48 - badgeW;
        const by = cy + drawH * 0.46 - badgeH;
        this.roundRect(ctx, bx, by, badgeW, badgeH, 6);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 10.5px GameNum, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(v.remaining), bx + badgeW / 2, by + badgeH / 2 + 0.5);
      }
      ctx.restore();
    }

    if (selMode !== 'none') {
      this.roundRect(ctx, 115, rect.y - 20, 520, 30, 15);
      ctx.fillStyle = selMode === 'vip' ? '#b45309' : '#be185d';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fde047';
      ctx.stroke();
      ctx.fillStyle = '#fef9c3';
      ctx.font = '700 14.5px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        selMode === 'vip'
          ? '✨ VIP 提车：点击任意被挡车辆立即提走'
          : '🌈 万能车变身：点击任意车辆升级为炫彩万能车',
        375,
        rect.y - 5
      );
    } else {
      this.roundRect(ctx, 225, rect.y - 21, 300, 20, 10);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.88)';
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 11px Microsoft YaHei, sans-serif';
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
      const sz = 24 * (1 - 0.38 * t);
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
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.strokeText(t.text, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
      ctx.restore();
    }

    if (this.bannerTimer > 0 && this.bannerText) {
      const alpha = Math.min(1, this.bannerTimer * 2.5);
      ctx.save();
      ctx.globalAlpha = alpha;
      this.roundRect(ctx, 130, 496, 490, 34, 17);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fde047';
      ctx.stroke();
      ctx.fillStyle = '#fef9c3';
      ctx.font = '700 14.5px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.bannerText, 375, 513);
      ctx.restore();
    }

    if (this.levelIntroTimer > 0 && this.levelIntroText) {
      const alpha = Math.min(1, this.levelIntroTimer * 2.0);
      ctx.save();
      ctx.globalAlpha = alpha;
      this.roundRect(ctx, 135, 286, 480, 118, 24);
      const grad = ctx.createLinearGradient(135, 286, 615, 404);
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
      ctx.fillText(this.levelIntroText, 375, 328);

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 17px Microsoft YaHei, sans-serif';
      ctx.fillText(this.levelIntroSub, 375, 372);
      ctx.restore();
    }
  }

  private drawHudAndItems(ctx: CanvasRenderingContext2D, gc: GameController, W: number, H: number): void {
    const snap = gc.buildSnapshot();
    const cfg = gc.getConfig();

    ctx.save();

    // 1. 设置齿轮 (x=14..54)
    this.roundRect(ctx, 14, 14, 40, 42, 13);
    ctx.fillStyle = '#0ea5e9';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 20px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⚙', 34, 35);
    this.hitRegions.push({ id: 'btn_settings', kind: 'hud_settings', x: 14, y: 14, w: 40, h: 42 });

    // 2. 倍速按钮 (x=60..106)
    this.roundRect(ctx, 60, 14, 46, 42, 13);
    ctx.fillStyle = snap.speedScale > 1 ? '#ea580c' : '#475569';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 16px GameNum, sans-serif';
    ctx.fillText(`×${snap.speedScale}`, 83, 36);
    this.hitRegions.push({ id: 'btn_speed', kind: 'hud_speed', x: 60, y: 14, w: 46, h: 42 });

    // 3. 1:1 实时余量胶囊 (x=112..244)
    const totalLeftCars =
      snap.remainingParkingCars + snap.parkedVehicles.length + snap.vipVehicles.length + snap.onTrackCount;
    this.roundRect(ctx, 112, 14, 132, 42, 13);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#94a3b8';
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 13px Microsoft YaHei, sans-serif';
    ctx.fillText(`🍎 ${snap.remainingTiles}  🚌 ${totalLeftCars}`, 178, 36);

    // 4. 方案 A 顶部双模式切换胶囊：「圆形 | 矩形」(x=252..446)
    const swX = 252;
    const swY = 14;
    const swW = 194;
    const swH = 42;
    const halfW = swW / 2;
    this.roundRect(ctx, swX, swY, swW, swH, 21);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();

    const isCirc = snap.mode === 'circular';
    // 激活态高亮药丸
    this.roundRect(ctx, isCirc ? swX + 3 : swX + halfW + 1, swY + 3, halfW - 4, swH - 6, 18);
    ctx.fillStyle = isCirc ? '#16a34a' : '#d97706';
    ctx.fill();

    ctx.font = '700 14px Microsoft YaHei, sans-serif';
    ctx.fillStyle = isCirc ? '#ffffff' : '#cbd5e1';
    ctx.fillText('◎ 圆形', swX + halfW / 2, swY + 21.5);
    ctx.fillStyle = !isCirc ? '#ffffff' : '#cbd5e1';
    ctx.fillText('⊞ 矩形', swX + halfW * 1.5, swY + 21.5);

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

    // 5. 当前模式关号牌 (x=454..552)
    this.roundRect(ctx, 454, 14, 98, 42, 21);
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 17px Microsoft YaHei, sans-serif';
    ctx.fillText(cfg.name, 503, 35.5);

    // 6. 右侧钻石商店余额 (x=560..736)
    const dmX = 560;
    const dmY = 14;
    const dmW = 176;
    const dmH = 42;
    this.roundRect(ctx, dmX, dmY, dmW, dmH, 21);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#38bdf8';
    ctx.stroke();
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '700 17px GameNum, Microsoft YaHei, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`💎 ${snap.diamonds}`, dmX + 14, dmY + 22);

    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(dmX + dmW - 21, dmY + 21, 12.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 17px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('+', dmX + dmW - 21, dmY + 21.5);
    this.hitRegions.push({ id: 'btn_diamond_shop', kind: 'hud_diamond_shop', x: dmX, y: dmY, w: dmW, h: dmH });

    // ---------------- 底部并排 4 个金色道具按钮：刷新 / 消除(VIP) / 排序 / 万能车 ----------------
    const btnW = 148;
    const btnH = 86;
    const gap = 24;
    const startX = (W - (btnW * 4 + gap * 3)) / 2;
    const btnY = H - btnH - 14;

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

      ctx.font = '700 18px GameNum, Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4.2;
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
        this.drawCarFit(ctx, 'S', 'UR', 'red', bx + 76, btnY + 28, 72, 46);
        ctx.font = '700 26px Microsoft YaHei, sans-serif';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#14532d';
        ctx.strokeText('⟳', bx + 46, btnY + 32);
        ctx.fillStyle = '#4ade80';
        ctx.fillText('⟳', bx + 46, btnY + 32);
      } else if (sp.type === 'VipRemove') {
        this.drawCarFit(ctx, 'L', 'UL', 'blue', bx + 74, btnY + 27, 84, 50);
        ctx.font = '700 20px GameTitle, sans-serif';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#0f172a';
        ctx.strokeText('vip', bx + btnW / 2, btnY + 38);
        ctx.fillStyle = '#ffffff';
        ctx.fillText('vip', bx + btnW / 2, btnY + 38);
      } else if (sp.type === 'Sort') {
        const fruitA = this.assets.getFruit('orange');
        const fruitB = this.assets.getFruit('cyan');
        if (fruitA) ctx.drawImage(fruitA, bx + 78, btnY + 8, 32, 32);
        if (fruitB) ctx.drawImage(fruitB, bx + 92, btnY + 20, 32, 32);
        ctx.font = '700 24px Microsoft YaHei, sans-serif';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#14532d';
        ctx.strokeText('⇄', bx + 50, btnY + 28);
        ctx.fillStyle = '#38bdf8';
        ctx.fillText('⇄', bx + 50, btnY + 28);
      } else {
        this.drawCarFit(ctx, 'M', 'UR', 'rainbow', bx + 74, btnY + 28, 78, 48);
        ctx.font = '700 18px Microsoft YaHei, sans-serif';
        ctx.fillStyle = '#fef08a';
        ctx.fillText('★', bx + 108, btnY + 20);
      }

      ctx.font = '700 21px Microsoft YaHei, sans-serif';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#451a03';
      ctx.strokeText(sp.title, bx + btnW / 2, btnY + btnH - 16);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(sp.title, bx + btnW / 2, btnY + btnH - 16);

      if (!exhausted) {
        const badgeX = bx + btnW - 6;
        const badgeY = btnY + 2;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, 14, 0, Math.PI * 2);
        if (st.charges > 0) ctx.fillStyle = '#16a34a';
        else if (!st.freeUnlockedInLevel) ctx.fillStyle = st.freeUnlockMethod === 'share' ? '#22c55e' : '#0ea5e9';
        else ctx.fillStyle = '#475569';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 14px Microsoft YaHei, sans-serif';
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
        y: btnY - 12,
        w: btnW,
        h: btnH + 14,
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
        this.roundRect(ctx, 105, 420, 540, 400, 26);
        ctx.fillStyle = '#f8fafc';
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = m.method === 'share' ? '#22c55e' : m.method === 'ad' ? '#0ea5e9' : '#f59e0b';
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 28px Microsoft YaHei, sans-serif';
        ctx.fillText(m.title, 375, 480);

        ctx.fillStyle = '#475569';
        ctx.font = '600 18px Microsoft YaHei, sans-serif';
        ctx.fillText(m.desc, 375, 548);

        if (m.watchingProgress !== undefined) {
          this.roundRect(ctx, 165, 610, 420, 30, 15);
          ctx.fillStyle = '#e2e8f0';
          ctx.fill();
          this.roundRect(ctx, 167, 612, Math.max(24, 416 * m.watchingProgress), 26, 13);
          ctx.fillStyle = '#0ea5e9';
          ctx.fill();
          ctx.fillStyle = '#0f172a';
          ctx.font = '700 15px Microsoft YaHei, sans-serif';
          ctx.fillText('正在完成解锁验证...', 375, 672);
        } else {
          const okLabel =
            m.method === 'share'
              ? '📤 立即转发免费领'
              : m.method === 'ad'
              ? '🎬 模拟看广告解锁'
              : `💎 支付 ${m.costDiamonds ?? 60} 钻石解锁`;
          this.drawModalBtn(ctx, 155, 620, 440, 62, okLabel, '#16a34a', 'confirm_unlock');
          this.drawModalBtn(ctx, 225, 706, 300, 52, '暂不解锁', '#64748b', 'close_modal');
        }
      } else if (this.activeModal.type === 'diamond_shop') {
        this.roundRect(ctx, 75, 290, 600, 690, 26);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#38bdf8';
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#7dd3fc';
        ctx.font = '700 30px Microsoft YaHei, sans-serif';
        ctx.fillText('💎 钻石充值商店', 375, 344);

        ctx.fillStyle = '#cbd5e1';
        ctx.font = '600 16px Microsoft YaHei, sans-serif';
        const sub = this.activeModal.fromLabel
          ? `${this.activeModal.fromLabel} · 当前余额: 💎 ${snap.diamonds}`
          : `当前钻石余额: 💎 ${snap.diamonds}（道具多次使用需消耗钻石）`;
        ctx.fillText(sub, 375, 388);

        DIAMOND_PACKAGES.forEach((pkg, idx) => {
          const row = Math.floor(idx / 2);
          const col = idx % 2;
          const bx = 110 + col * 270;
          const by = 435 + row * 200;
          const bw = 250;
          const bh = 175;

          this.roundRect(ctx, bx, by, bw, bh, 18);
          ctx.fillStyle = '#1e293b';
          ctx.fill();
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = pkg.tag ? '#facc15' : '#475569';
          ctx.stroke();

          if (pkg.tag) {
            this.roundRect(ctx, bx + bw - 82, by - 10, 76, 22, 11);
            ctx.fillStyle = '#dc2626';
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.font = '700 12px Microsoft YaHei, sans-serif';
            ctx.fillText(pkg.tag, bx + bw - 44, by + 1);
          }

          ctx.fillStyle = '#7dd3fc';
          ctx.font = '700 28px GameNum, Microsoft YaHei, sans-serif';
          ctx.fillText(`💎 ${pkg.diamonds}`, bx + bw / 2, by + 54);
          ctx.fillStyle = '#cbd5e1';
          ctx.font = '600 14px Microsoft YaHei, sans-serif';
          ctx.fillText(pkg.title, bx + bw / 2, by + 92);

          this.drawModalBtn(
            ctx,
            bx + 24,
            by + 114,
            bw - 48,
            44,
            `¥${pkg.priceYuan} 模拟购买`,
            '#0284c7',
            `buy_pack:${pkg.id}`
          );
        });

        this.drawModalBtn(ctx, 235, 862, 280, 54, '关闭商店', '#475569', 'close_modal');
      } else if (this.activeModal.type === 'settings') {
        this.roundRect(ctx, 130, 380, 490, 490, 26);
        ctx.fillStyle = '#f8fafc';
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#64748b';
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 28px Microsoft YaHei, sans-serif';
        ctx.fillText('游戏设置', 375, 434);

        this.drawModalBtn(ctx, 185, 486, 380, 56, '继续游戏', '#16a34a', 'close_modal');
        this.drawModalBtn(ctx, 185, 558, 380, 56, '重新开始本关', '#f59e0b', 'restart');
        this.drawModalBtn(ctx, 185, 630, 182, 54, '本地存档', '#0284c7', 'save_game');
        this.drawModalBtn(ctx, 383, 630, 182, 54, '读取存档', '#475569', 'load_game');
        this.drawModalBtn(ctx, 185, 702, 380, 54, '切换音效 开/关', '#6366f1', 'toggle_sound');
      }

      ctx.restore();
      return;
    }

    if (status === 'Running') return;

    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
    ctx.fillRect(0, 0, W, H);

    this.roundRect(ctx, 95, 410, 560, 420, 28);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = status === 'Won' ? '#22c55e' : '#ef4444';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 32px Microsoft YaHei, sans-serif';

    const modeTitle = snap.mode === 'rect' ? '矩形模式' : '圆形模式';
    if (status === 'Won') {
      ctx.fillText(`🎉 ${modeTitle} · 第 ${snap.modeLevelIndex} 关 通关！`, 375, 486);
      ctx.fillStyle = '#15803d';
      ctx.font = '700 20px Microsoft YaHei, sans-serif';
      ctx.fillText('果蔬 0 剩余 · 车辆 0 剩余（1:1 全部清空）', 375, 554);

      const remainAuto = Math.max(0.1, winAutoTimerSec).toFixed(1);
      ctx.fillStyle = '#ea580c';
      ctx.font = '700 18px Microsoft YaHei, sans-serif';
      ctx.fillText(
        snap.modeLevelIndex === 1
          ? `即将自动进入第 2 关（难度飙升）... ${remainAuto}s`
          : `即将自动进入第 ${snap.modeLevelIndex + 1} 关... ${remainAuto}s`,
        375,
        616
      );
      this.drawModalBtn(ctx, 185, 678, 380, 62, '立即进入下一关', '#16a34a', 'next_level');
    } else if (status === 'Lost') {
      ctx.fillText('😅 候车槽满啦！', 375, 484);
      ctx.fillStyle = '#475569';
      ctx.font = '600 18px Microsoft YaHei, sans-serif';
      ctx.fillText('可解锁额外候车槽或使用 VIP消除 / 万能车 翻盘', 375, 548);
      if (snap.parkingSlotCount < snap.parkingMaxSlots) {
        this.drawModalBtn(ctx, 155, 608, 440, 58, '🎬 看广告解锁额外候车槽 +1', '#0284c7', 'revive_expand_slot');
      } else {
        this.drawModalBtn(ctx, 155, 608, 440, 58, '🔄 免费重置本关再次挑战', '#f59e0b', 'restart');
      }
      this.drawModalBtn(ctx, 215, 686, 320, 54, '重新挑战本关', '#64748b', 'restart');
    } else {
      ctx.fillText('游戏已暂停', 375, 495);
      this.drawModalBtn(ctx, 195, 580, 360, 64, '继续游戏', '#16a34a', 'resume');
      this.drawModalBtn(ctx, 195, 670, 360, 56, '重新开始本关', '#475569', 'restart');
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
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 19px Microsoft YaHei, sans-serif';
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
