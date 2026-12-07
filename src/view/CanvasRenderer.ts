import { DIAMOND_PACKAGES } from '../core/ItemController';
import type { RectBoardModel } from '../core/RectBoardModel';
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

const DIR8_TO_RAD: Record<Dir8, number> = {
  R: 0,
  DR: Math.PI / 4,
  D: Math.PI / 2,
  DL: (3 * Math.PI) / 4,
  L: Math.PI,
  UL: -(3 * Math.PI) / 4,
  U: -Math.PI / 2,
  UR: -Math.PI / 4,
};

/**
 * 750×1334 竖屏五段式双模式（圆形 + 矩形）渲染器：
 * - 使用 Sprite Atlas 绘制全部 S/M/L 车辆贴图，含带白色方向箭头的矢量 fallback；
 * - 候车区与 VIP 专位不提供绿色自动发车指引，保留纯净玩家自主推理体验；
 * - 收集特效严格向内直飞实时车身，连击文字安全置中不压外圈；
 * - 停车场/候车槽/VIP专位/在轨车辆全程标示不挡箭头的 4/8/12 运输容量。
 */
export class CanvasRenderer {
  static readonly LOGICAL_W = 750;
  static readonly LOGICAL_H = 1334;

  private flyingFruits: FlyingFruitFx[] = [];
  private particles: ParticleFx[] = [];
  private floatTexts: FloatTextFx[] = [];
  private shakes = new Map<VehicleId, BlockedShakeFx>();
  private spawnerFlashes = new Map<number, number>();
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

  flashSpawner(laneIndex: number, sec = 0.55): void {
    this.spawnerFlashes.set(laneIndex, sec);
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

  showBanner(text: string, sec = 2.0): void {
    this.bannerText = text;
    this.bannerTimer = sec;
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
      duration: 0.18,
    });
    for (let i = 0; i < 4; i++) {
      const ang = (Math.PI * 2 * i) / 4 + Math.random() * 0.5;
      const spd = 25 + Math.random() * 35;
      this.particles.push({
        x: from.x,
        y: from.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color: COLOR_HEX_MAP[color],
        size: 3 + Math.random() * 2,
        elapsed: 0,
        duration: 0.24,
      });
    }
    if (combo >= 3 && combo % 2 === 1) {
      this.floatTexts = this.floatTexts.filter((t) => !t.text.startsWith('连击'));
      this.floatTexts.push({
        text: `连击 ×${combo}`,
        x: hubCenter.x,
        y: hubCenter.y - 44,
        color: '#fef08a',
        size: combo >= 10 ? 24 : 20,
        elapsed: 0,
        duration: 0.55,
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
    this.shakes.set(vehicleId, { vehicleId, dir, elapsed: 0, duration: 0.26 });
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

    for (const [li, rem] of Array.from(this.spawnerFlashes.entries())) {
      const next = rem - rawDt;
      if (next <= 0) this.spawnerFlashes.delete(li);
      else this.spawnerFlashes.set(li, next);
    }
  }

  render(ctx: CanvasRenderingContext2D, gc: GameController, winAutoTimerSec = 0): void {
    this.hitRegions = [];
    const W = CanvasRenderer.LOGICAL_W;
    const H = CanvasRenderer.LOGICAL_H;
    ctx.clearRect(0, 0, W, H);

    this.drawBgLayer(ctx, gc, W, H);
    this.drawTrackLayer(ctx, gc);
    this.drawBoardLayer(ctx, gc);
    this.drawOnTrackVehicles(ctx, gc);
    this.drawVipDock(ctx, gc);
    this.drawParkingSlots(ctx, gc);
    this.drawParkingLot(ctx, gc);
    this.drawEffects(ctx, gc);
    this.drawHudAndItems(ctx, gc, W, H);
    this.drawOverlays(ctx, gc, W, H, winAutoTimerSec);
  }

  private drawCarSpriteOrFallback(
    ctx: CanvasRenderingContext2D,
    size: VehicleSize,
    dir8: Dir8,
    color: VehicleColor,
    cx: number,
    cy: number,
    maxW: number,
    maxH: number
  ): { drawW: number; drawH: number } {
    const sp = this.assets.getCar(size, dir8, color);
    if (sp) {
      const ratio = Math.min(maxW / sp.sw, maxH / sp.sh);
      const drawW = sp.sw * ratio;
      const drawH = sp.sh * ratio;
      ctx.drawImage(sp.img, sp.sx, sp.sy, sp.sw, sp.sh, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
      return { drawW, drawH };
    }

    // 矢量 Fallback（带白色黑边方向箭头，绝不出现无箭头色块）
    const drawW = maxW * 0.92;
    const drawH = maxH * 0.92;
    this.roundRect(ctx, cx - drawW / 2, cy - drawH / 2, drawW, drawH, 10);
    ctx.fillStyle = COLOR_HEX_MAP[color];
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.5)';
    ctx.stroke();

    const arrowLen = Math.min(drawW, drawH) * 0.34;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(DIR8_TO_RAD[dir8] + Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(0, -arrowLen);
    ctx.lineTo(arrowLen * 0.72, arrowLen * 0.05);
    ctx.lineTo(arrowLen * 0.28, arrowLen * 0.05);
    ctx.lineTo(arrowLen * 0.28, arrowLen * 0.85);
    ctx.lineTo(-arrowLen * 0.28, arrowLen * 0.85);
    ctx.lineTo(-arrowLen * 0.28, arrowLen * 0.05);
    ctx.lineTo(-arrowLen * 0.72, arrowLen * 0.05);
    ctx.closePath();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();

    return { drawW, drawH };
  }

  private drawBgLayer(ctx: CanvasRenderingContext2D, gc: GameController, W: number, H: number): void {
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#cfe8d5');
    grad.addColorStop(0.42, '#e2efe5');
    grad.addColorStop(0.45, '#d6dee8');
    grad.addColorStop(1, '#c8d3df');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1;
    for (let x = 25; x < W; x += 38) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 540);
      ctx.stroke();
    }
    for (let y = 30; y < 540; y += 38) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    const cfg = gc.getConfig();
    if (cfg.boardMode === 'rect' && cfg.rectBoard) {
      const rb = cfg.rectBoard;
      const bw = rb.cols * rb.cellSize;
      const bh = rb.rows * rb.cellSize;
      // 暖木质外框
      ctx.shadowColor = 'rgba(15, 23, 42, 0.20)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 5;
      this.roundRect(ctx, rb.originX - 14, rb.originY - 12, bw + 28, bh + 24, 18);
      ctx.fillStyle = '#a86430';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#6c3b17';
      ctx.stroke();

      // 棋盘米色内底
      this.roundRect(ctx, rb.originX - 2, rb.originY - 2, bw + 4, bh + 4, 10);
      ctx.fillStyle = '#f8f0da';
      ctx.fill();

      // 细格线
      ctx.strokeStyle = 'rgba(180, 148, 104, 0.24)';
      ctx.lineWidth = 1;
      for (let c = 1; c < rb.cols; c++) {
        ctx.beginPath();
        ctx.moveTo(rb.originX + c * rb.cellSize, rb.originY);
        ctx.lineTo(rb.originX + c * rb.cellSize, rb.originY + bh);
        ctx.stroke();
      }
      for (let r = 1; r < rb.rows; r++) {
        ctx.beginPath();
        ctx.moveTo(rb.originX, rb.originY + r * rb.cellSize);
        ctx.lineTo(rb.originX + bw, rb.originY + r * rb.cellSize);
        ctx.stroke();
      }
    } else {
      const b = cfg.board;
      const outerR = (b.ringRadii[b.ringRadii.length - 1] ?? 260) + (b.ringTileSizes[b.ringTileSizes.length - 1] ?? 32) * 0.65;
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

  private drawTrackLayer(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const cfg = gc.getConfig();
    const track = gc.getTrack();
    const snap = gc.buildSnapshot();

    if (cfg.boardMode === 'rect' && cfg.rectBoard && track instanceof PolylineTrackPath) {
      this.drawRectTrackLayer(ctx, cfg.rectBoard, track, snap, gc.getSpeedScale());
      return;
    }

    const b = cfg.board;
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

  private drawRectTrackLayer(
    ctx: CanvasRenderingContext2D,
    rb: NonNullable<GameController['getConfig'] extends () => infer C ? C : never>['rectBoard'] & object,
    track: PolylineTrackPath,
    snap: ReturnType<GameController['buildSnapshot']>,
    speedScale: number
  ): void {
    const pts = track.getCenterlinePoints();
    if (pts.length < 2) return;
    const { entryEnd, exitStart } = track.getRingEndpoints();

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const tracePath = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    };

    // 路缘白边
    ctx.shadowColor = 'rgba(15, 23, 42, 0.24)';
    ctx.shadowBlur = 8;
    tracePath();
    ctx.lineWidth = rb.roadWidth + 8;
    ctx.strokeStyle = '#cbd5e1';
    ctx.stroke();
    ctx.shadowColor = 'transparent';

    // 路面主沥青色
    tracePath();
    ctx.lineWidth = rb.roadWidth;
    ctx.strokeStyle = '#738296';
    ctx.stroke();

    // 中心流动虚线
    tracePath();
    ctx.lineWidth = 2.4;
    ctx.setLineDash([10, 12]);
    ctx.lineDashOffset = -this.pulseClock * 36 * speedScale;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)';
    ctx.stroke();
    ctx.setLineDash([]);

    // 沿折线静态路面导引小箭头
    for (let frac of [0.22, 0.5, 0.78]) {
      const d = track.entryLength + track.ringLength * frac;
      const pose = track.sample(d);
      ctx.save();
      ctx.translate(pose.pos.x, pose.pos.y);
      ctx.rotate((pose.tangentDeg * Math.PI) / 180);
      ctx.fillStyle = 'rgba(255,255,255,0.42)';
      ctx.beginPath();
      ctx.moveTo(7, 0);
      ctx.lineTo(-4, -5);
      ctx.lineTo(-4, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 顶部离场隧道拱门
    const tunW = rb.roadWidth + 14;
    const tunY = exitStart.y - 26;
    this.roundRect(ctx, exitStart.x - tunW / 2, tunY, tunW, 24, 12);
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    this.roundRect(ctx, exitStart.x - rb.roadWidth * 0.36, tunY + 6, rb.roadWidth * 0.72, 16, 8);
    ctx.fill();

    // 底部进场入口徽记
    ctx.fillStyle = '#475569';
    this.roundRect(ctx, entryEnd.x - 18, rb.originY + rb.rows * rb.cellSize + 10, 36, 18, 8);
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 10px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('▲', entryEnd.x, rb.originY + rb.rows * rb.cellSize + 19.5);

    // 左侧安全草地留给木框箭头，将“在轨 X/5”置于右下空白区（与左下 VIP 专位对称）绝不挨到木墙箭头数字！
    const hubX = 692;
    const hubY = 491;
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(hubX, hubY, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = snap.onTrackCount >= snap.maxOnTrack ? '#ef4444' : '#64748b';
    ctx.stroke();

    ctx.fillStyle = snap.onTrackCount >= snap.maxOnTrack ? '#dc2626' : '#1e293b';
    ctx.font = '700 17px GameNum, sans-serif';
    ctx.fillText(`${snap.onTrackCount}/${snap.maxOnTrack}`, hubX, hubY - 5);
    ctx.fillStyle = '#64748b';
    ctx.font = '600 10px Microsoft YaHei, sans-serif';
    ctx.fillText('在轨', hubX, hubY + 12);

    ctx.restore();
  }

  private drawBoardLayer(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const board = gc.getBoard();
    const tiles = board.allActiveTiles();

    if (board.mode === 'rect') {
      tiles.sort((a, b) => a.ring - b.ring || a.slot - b.slot);
      this.drawRectSpawners(ctx, board as RectBoardModel);
    } else {
      tiles.sort((a, b) => b.ring - a.ring || a.slot - b.slot);
    }

    for (const tile of tiles) {
      const animVis = this.animRegistry.getTileVisual(tile.id);
      const pos = animVis ? animVis.pos : tile.logicalPos;
      const sz = animVis ? animVis.size : tile.targetSize;

      ctx.save();
      ctx.fillStyle = 'rgba(20, 40, 20, 0.18)';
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

  private drawRectSpawners(ctx: CanvasRenderingContext2D, board: RectBoardModel): void {
    const rb = board.config;
    const laneCfgs = board.getLaneConfigs();
    for (const lane of laneCfgs) {
      if (!lane.hasSpawner) continue;
      const rem = board.getReserveCount(lane.laneIndex);
      const flashRem = this.spawnerFlashes.get(lane.laneIndex) ?? 0;
      const cy = rb.originY + (lane.row + 0.5) * rb.cellSize;
      const isLeft = lane.side === 'left';
      const wallX = isLeft ? rb.originX - 8 : rb.originX + rb.cols * rb.cellSize + 8;
      const dirSign = isLeft ? 1 : -1;
      const sz = flashRem > 0 ? 12 : 9.5;

      ctx.save();
      if (flashRem > 0) {
        ctx.shadowColor = '#fde047';
        ctx.shadowBlur = 12;
      }
      ctx.beginPath();
      ctx.moveTo(wallX + dirSign * sz, cy);
      ctx.lineTo(wallX - dirSign * (sz * 0.65), cy - sz * 0.72);
      ctx.lineTo(wallX - dirSign * (sz * 0.65), cy + sz * 0.72);
      ctx.closePath();
      ctx.fillStyle = rem > 0 ? (flashRem > 0 ? '#fef08a' : '#f59e0b') : '#64748b';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = rem > 0 ? '#451a03' : '#334155';
      ctx.stroke();

      if (rem > 0) {
        const badgeX = wallX - dirSign * 17;
        ctx.font = '700 10.5px GameNum, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#1e293b';
        ctx.strokeText(String(rem), badgeX, cy);
        ctx.fillStyle = '#fef3c7';
        ctx.fillText(String(rem), badgeX, cy);
      }
      ctx.restore();
    }
  }

  private drawOnTrackVehicles(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const cfg = gc.getConfig();
    const roadWidth =
      cfg.boardMode === 'rect' && cfg.rectBoard
        ? cfg.rectBoard.roadWidth
        : TRACK_IMG_ROAD_WIDTH * (cfg.board.trackRadius / TRACK_IMG_RADIUS);
    const maxCarSpan = Math.max(28, Math.round(roadWidth * 0.82));

    const vehicles = gc
      .getAllVehicles()
      .filter((v) => v.state === 'OnTrack' || v.state === 'ExitingFull' || v.state === 'EnteringParking');

    vehicles.sort((a, b) => a.worldPos.y - b.worldPos.y);

    for (const v of vehicles) {
      const sizeBoost = v.size === 'L' ? 1.06 : v.size === 'M' ? 0.96 : 0.86;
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

    this.drawCarSpriteOrFallback(ctx, v.size, v.dir8, v.color, cx, cy, targetSpan, targetSpan);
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

  private drawVipDock(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const vipIds = gc.getVipSlotIds();
    const selMode = gc.getSelectionMode();
    const dockX = 12;
    const dockY = 458;
    const dockW = 92;
    const dockH = 66;

    ctx.save();
    this.roundRect(ctx, dockX, dockY, dockW, dockH, 13);
    ctx.fillStyle = vipIds.length > 0 ? 'rgba(254, 243, 199, 0.96)' : 'rgba(255, 251, 235, 0.80)';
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
      const cx = dockX + dockW / 2;
      const cy = dockY + 37;
      this.drawCarSpriteOrFallback(ctx, v.size, 'U', v.color, cx, cy, 48, 34);

      this.roundRect(ctx, cx - 15, dockY + dockH - 16, 30, 15, 6);
      ctx.fillStyle = COLOR_HEX_MAP[v.color];
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 11px GameNum, sans-serif';
      ctx.fillText(String(v.remaining), cx, dockY + dockH - 8.5);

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
        const cx = bx + boxW / 2;
        const cy = y + boxH / 2 - 4;
        this.drawCarSpriteOrFallback(ctx, v.size, 'U', v.color, cx, cy, boxW * 0.84, boxH * 0.72);

        // 仅在主动使用「万能车」道具时显示粉色变身标，平素无绿色自动/发车指引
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
      const maxW = isHorizontal ? cw * fp * 0.96 : cw * 0.94;
      const maxH = isHorizontal ? ch * 1.04 : ch * fp * 0.96;

      if (v.state === 'InDispatch') {
        const rx = Math.min(...lotCar.footprint.map((f) => rect.x + f.col * cw));
        const ry = Math.min(...lotCar.footprint.map((f) => rect.y + f.row * ch));
        const rw = (isHorizontal ? fp : 1) * cw;
        const rh = (isHorizontal ? 1 : fp) * ch;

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

      const { drawW, drawH } = this.drawCarSpriteOrFallback(
        ctx,
        v.size,
        v.dir8,
        v.color,
        cx,
        cy,
        maxW,
        maxH
      );
      ctx.shadowColor = 'transparent';

      if (v.state === 'InDispatch') {
        const badgeW = 20;
        const badgeH = 14;
        const bx = cx + drawW * 0.48 - badgeW;
        const by = cy + drawH * 0.46 - badgeH;
        this.roundRect(ctx, bx, by, badgeW, badgeH, 6);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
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
          ? '✨ VIP 提车：点击停车场任意车辆立即提走（只收临路前排或入 VIP 专位）'
          : '🌈 万能车变身：点击任意车辆升级为炫彩万能车，全色可收！',
        375,
        rect.y - 5
      );
    } else {
      this.roundRect(ctx, 225, rect.y - 16, 300, 22, 11);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.86)';
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 11.5px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('运输容量：小车 4 · 中车 8 · 大车 12', 375, rect.y - 5);
    }

    ctx.restore();
  }

  private drawEffects(ctx: CanvasRenderingContext2D, gc: GameController): void {
    for (const f of this.flyingFruits) {
      const t = Math.min(1, f.elapsed / f.duration);
      const liveTo = gc.getVehicle(f.vehicleId)?.worldPos ?? f.fallbackTo;
      const x = f.from.x + (liveTo.x - f.from.x) * t;
      const y = f.from.y + (liveTo.y - f.from.y) * t;
      const sz = 24 * (1 - 0.4 * t);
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
      this.roundRect(ctx, 135, 310, 480, 118, 24);
      const grad = ctx.createLinearGradient(135, 310, 615, 428);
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
      ctx.fillText(this.levelIntroText, 375, 352);

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 17px Microsoft YaHei, sans-serif';
      ctx.fillText(this.levelIntroSub, 375, 396);
      ctx.restore();
    }
  }

  private drawHudAndItems(ctx: CanvasRenderingContext2D, gc: GameController, W: number, H: number): void {
    const snap = gc.buildSnapshot();
    const cfg = gc.getConfig();

    ctx.save();

    // 1) 设置按钮 (x=16..58)
    this.roundRect(ctx, 16, 14, 42, 44, 13);
    ctx.fillStyle = '#0ea5e9';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 21px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⚙', 37, 36);
    this.hitRegions.push({ id: 'btn_settings', kind: 'hud_settings', x: 16, y: 14, w: 42, h: 44 });

    // 2) 倍速按钮 (x=64..108)
    this.roundRect(ctx, 64, 14, 44, 44, 13);
    ctx.fillStyle = snap.speedScale > 1 ? '#ea580c' : '#475569';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 16px GameNum, sans-serif';
    ctx.fillText(`×${snap.speedScale}`, 86, 37);
    this.hitRegions.push({ id: 'btn_speed', kind: 'hud_speed', x: 64, y: 14, w: 44, h: 44 });

    // 3) 1:1 余量胶囊 (x=114..248)
    const totalLeftCars =
      snap.remainingParkingCars + snap.parkedVehicles.length + snap.vipVehicles.length + snap.onTrackCount;
    this.roundRect(ctx, 114, 14, 134, 44, 13);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#94a3b8';
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 12.5px Microsoft YaHei, sans-serif';
    ctx.fillText(`🍎 ${snap.remainingTiles}  🚌 ${totalLeftCars}`, 181, 37);

    // 4) 圆形 | 矩形 双模式分段切换胶囊 (x=254..416)
    const segX = 254;
    const segY = 14;
    const segW = 162;
    const segH = 44;
    this.roundRect(ctx, segX, segY, segW, segH, 22);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#cbd5e1';
    ctx.stroke();

    const modes: Array<{ mode: BoardMode; label: string; rx: number }> = [
      { mode: 'circular', label: '圆形', rx: segX + 4 },
      { mode: 'rect', label: '矩形', rx: segX + segW / 2 + 1 },
    ];
    const halfW = segW / 2 - 5;
    for (const item of modes) {
      const active = snap.boardMode === item.mode;
      if (active) {
        this.roundRect(ctx, item.rx, segY + 4, halfW, segH - 8, 18);
        ctx.fillStyle = '#0d9488';
        ctx.fill();
      }
      ctx.fillStyle = active ? '#ffffff' : '#cbd5e1';
      ctx.font = '700 15px Microsoft YaHei, sans-serif';
      ctx.fillText(item.label, item.rx + halfW / 2, segY + segH / 2 + 0.5);
      this.hitRegions.push({
        id: `hud_mode_${item.mode}`,
        kind: 'hud_mode',
        x: item.rx,
        y: segY,
        w: halfW,
        h: segH,
        action: item.mode,
      });
    }

    // 5) 关卡牌 (x=422..542)
    this.roundRect(ctx, 422, 14, 120, 44, 22);
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 19px Microsoft YaHei, sans-serif';
    ctx.fillText(cfg.name, 482, 36.5);

    // 6) 右侧钻石商店余额 (x=548..734)
    const dmX = 548;
    const dmY = 14;
    const dmW = 186;
    const dmH = 44;
    this.roundRect(ctx, dmX, dmY, dmW, dmH, 22);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#38bdf8';
    ctx.stroke();
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '700 18px GameNum, Microsoft YaHei, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`💎 ${snap.diamonds}`, dmX + 16, dmY + 23);

    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(dmX + dmW - 22, dmY + 22, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 18px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('+', dmX + dmW - 22, dmY + 22.5);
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
        this.drawCarSpriteOrFallback(ctx, 'S', 'UR', 'red', bx + 74, btnY + 28, 76, 48);
        ctx.font = '700 26px Microsoft YaHei, sans-serif';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#14532d';
        ctx.strokeText('⟳', bx + 46, btnY + 32);
        ctx.fillStyle = '#4ade80';
        ctx.fillText('⟳', bx + 46, btnY + 32);
      } else if (sp.type === 'VipRemove') {
        this.drawCarSpriteOrFallback(ctx, 'L', 'UL', 'blue', bx + 74, btnY + 27, 84, 50);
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
        this.drawCarSpriteOrFallback(ctx, 'M', 'UR', 'rainbow', bx + 74, btnY + 27, 80, 48);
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
    const cfg = gc.getConfig();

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

    if (status === 'Won') {
      const modeLabel = snap.boardMode === 'rect' ? '矩形模式' : '圆形模式';
      const displayLv = snap.levelId >= 100 ? snap.levelId - 100 : snap.levelId;
      ctx.fillText(`🎉 ${modeLabel} ${cfg.name} 完美通关！`, 375, 486);
      ctx.fillStyle = '#15803d';
      ctx.font = '700 20px Microsoft YaHei, sans-serif';
      ctx.fillText('果蔬 0 剩余 · 车辆 0 剩余（1:1 全部清空）', 375, 554);

      const remainAuto = Math.max(0.1, winAutoTimerSec).toFixed(1);
      ctx.fillStyle = '#ea580c';
      ctx.font = '700 18px Microsoft YaHei, sans-serif';
      ctx.fillText(
        displayLv === 1
          ? `即将自动进入第 2 关（难度飙升）... ${remainAuto}s`
          : `即将自动进入第 ${displayLv + 1} 关... ${remainAuto}s`,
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
