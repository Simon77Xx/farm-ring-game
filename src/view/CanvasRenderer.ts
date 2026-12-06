import { DIAMOND_PACKAGES } from '../core/ItemController';
import {
  TRACK_IMG_CENTER_X,
  TRACK_IMG_CENTER_Y,
  TRACK_IMG_RADIUS,
  TRACK_IMG_ROAD_WIDTH,
} from '../core/TrackPath';
import { COLOR_HEX_MAP } from '../config/themeConfig';
import type { GameController } from '../core/GameController';
import type {
  FruitColor,
  GridDir,
  ItemType,
  Vec2,
  VehicleId,
  VehicleModel,
} from '../core/types';
import type { AnimRegistry } from './AnimRegistry';
import type { AssetLoader } from './AssetLoader';

export interface HitRegion {
  id: string;
  kind:
    | 'hud_speed'
    | 'hud_settings'
    | 'hud_diamond_shop'
    | 'item'
    | 'parking_slot'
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
  to: Vec2;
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

/**
 * 750×1334 竖屏五段式精雕渲染器：
 * 顶栏 HUD -> 马蹄形果蔬环 & Ω 轨道 -> 中间 5+2 候车区 -> 大容量无提示框停车场 -> 底部刷新/消除VIP/排序金道具栏
 */
export class CanvasRenderer {
  static readonly LOGICAL_W = 750;
  static readonly LOGICAL_H = 1334;

  private flyingFruits: FlyingFruitFx[] = [];
  private particles: ParticleFx[] = [];
  private floatTexts: FloatTextFx[] = [];
  private shakes = new Map<VehicleId, BlockedShakeFx>();
  private bannerText = '';
  private bannerTimer = 0;
  private levelIntroText = '';
  private levelIntroSub = '';
  private levelIntroTimer = 0;
  private pulseClock = 0;
  private hitRegions: HitRegion[] = [];
  private activeModal: ActiveModal = { type: 'none' };
  private showTutorialHint = true;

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

  setTutorialHint(show: boolean): void {
    this.showTutorialHint = show;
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
    this.bannerText = '';
    this.bannerTimer = 0;
  }

  showBanner(text: string, sec = 2.0): void {
    this.bannerText = text;
    this.bannerTimer = sec;
  }

  spawnFlyFruit(color: FruitColor, from: Vec2, to: Vec2, combo: number): void {
    this.flyingFruits.push({ color, from: { ...from }, to: { ...to }, elapsed: 0, duration: 0.22 });
    this.spawnBurst(from.x, from.y, COLOR_HEX_MAP[color], 6);
    if (combo >= 3 && combo % 2 === 1) {
      this.floatTexts.push({
        text: `连击 ×${combo}`,
        x: from.x,
        y: from.y - 16,
        color: '#fef08a',
        size: combo >= 8 ? 26 : 22,
        elapsed: 0,
        duration: 0.65,
      });
    }
  }

  spawnBurst(x: number, y: number, color: string, count = 12): void {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 65 + Math.random() * 140;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 25,
        color,
        size: 3.5 + Math.random() * 4.5,
        elapsed: 0,
        duration: 0.42 + Math.random() * 0.25,
      });
    }
  }

  spawnFloatText(text: string, x: number, y: number, color = '#ffffff', size = 24): void {
    this.floatTexts.push({ text, x, y, color, size, elapsed: 0, duration: 0.95 });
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
      if (f.elapsed >= f.duration) {
        this.spawnBurst(f.to.x, f.to.y, COLOR_HEX_MAP[f.color], 4);
        this.flyingFruits.splice(i, 1);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.elapsed += rawDt;
      p.x += p.vx * rawDt;
      p.y += p.vy * rawDt;
      p.vy += 240 * rawDt;
      if (p.elapsed >= p.duration) this.particles.splice(i, 1);
    }

    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      const t = this.floatTexts[i];
      t.elapsed += rawDt;
      t.y -= 48 * rawDt;
      if (t.elapsed >= t.duration) this.floatTexts.splice(i, 1);
    }

    for (const [vid, s] of Array.from(this.shakes.entries())) {
      s.elapsed += rawDt;
      if (s.elapsed >= s.duration) this.shakes.delete(vid);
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
    this.drawParkingSlots(ctx, gc);
    this.drawParkingLot(ctx, gc);
    this.drawEffects(ctx);
    this.drawHudAndItems(ctx, gc, W, H);
    this.drawOverlays(ctx, gc, W, H, winAutoTimerSec);
  }

  private drawBgLayer(ctx: CanvasRenderingContext2D, gc: GameController, W: number, H: number): void {
    // 爽朗干净的马卡龙浅青绿渐变背景（上方果园清新，下方停车场清爽高对比）
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#cfe8d5');
    grad.addColorStop(0.42, '#e2efe5');
    grad.addColorStop(0.45, '#d6dee8');
    grad.addColorStop(1, '#c8d3df');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // 淡网格广场地砖纹理（上半区果园地坪）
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

    // 柔和圆润马蹄形奶油白托盘底板
    const b = gc.getConfig().board;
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
    ctx.restore();
  }

  private drawTrackLayer(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const b = gc.getConfig().board;
    const track = gc.getTrack();
    const snap = gc.buildSnapshot();
    ctx.save();

    // 1. 精确对齐绘制官方 Ω 路线图（严格以实测中心 (697.5, 271.0) 与中心半径 207.0 缩放）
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

    // 2. 沿实际行车中心线绘制精致流动白色导引虚线（仅在拱段与斜道，绝不封口画出道路外）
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

    // 3. 中央圆岛精致在轨车辆小立牌（绝对收缩在内部白岛内，零遮挡路面）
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

  private drawBoardLayer(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const board = gc.getBoard();
    const tiles = board.allActiveTiles();
    tiles.sort((a, b) => b.ring - a.ring || a.slot - b.slot);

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

  private drawOnTrackVehicles(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const b = gc.getConfig().board;
    const roadWidth = TRACK_IMG_ROAD_WIDTH * (b.trackRadius / TRACK_IMG_RADIUS);
    // 严格约束车身渲染最大跨度 <= 路宽 * 0.84，使得在轨车身宽度仅为路宽的 ~48%，100% 居中不压边不碰水果！
    const maxCarSpan = Math.max(30, Math.round(roadWidth * 0.84));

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
    const img = this.assets.getCar(v.size, v.dir8, v.color);
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.30)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 3;

    if (img) {
      const scale = targetSpan / Math.max(img.width, img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
    } else {
      this.roundRect(ctx, cx - targetSpan / 2, cy - targetSpan * 0.32, targetSpan, targetSpan * 0.64, 8);
      ctx.fillStyle = COLOR_HEX_MAP[v.color];
      ctx.fill();
    }
    ctx.shadowColor = 'transparent';

    // 车顶小巧剩余座位数小气泡
    const pillW = 24;
    const pillH = 16;
    const by = cy - targetSpan * 0.44;
    this.roundRect(ctx, cx - pillW / 2, by - pillH / 2, pillW, pillH, 8);
    ctx.fillStyle = v.remaining <= 0 ? '#16a34a' : 'rgba(15, 23, 42, 0.86)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 11px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(v.remaining <= 0 ? '满' : String(v.remaining), cx, by + 0.5);
    ctx.restore();
  }

  private drawParkingSlots(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const slots = gc.getParkingSlots();
    const rects = gc.getLayoutRects();
    const maxSlots = slots.maxSlots; // 7 槽位：5 基础 + 2 广告临时解锁
    const totalW = rects.parkingSlotsWidth;
    const gap = 8;
    const boxW = (totalW - gap * (maxSlots - 1)) / maxSlots;
    const boxH = 74;
    const startX = (CanvasRenderer.LOGICAL_W - (boxW * maxSlots + gap * (maxSlots - 1))) / 2;
    const y = rects.parkingSlotsY - boxH / 2;

    // 候车区深灰柏油站台底条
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
    const innerColors = new Set(gc.getBoard().innerRingIdleColors());
    const pulse = 0.5 + 0.5 * Math.sin(this.pulseClock * 6);

    for (let i = 0; i < maxSlots; i++) {
      const bx = startX + i * (boxW + gap);
      const isLocked = i >= slots.slotCount;

      if (isLocked) {
        // 右侧带锁临时扩容槽（本关有效，点击看广告解锁）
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
      const canMatchNow = v && v.state === 'Parked' && innerColors.has(v.color);

      this.roundRect(ctx, bx, y, boxW, boxH, 12);
      ctx.fillStyle = canMatchNow ? `rgba(167, 243, 208, ${0.42 + 0.25 * pulse})` : '#525b68';
      ctx.fill();
      ctx.lineWidth = canMatchNow ? 2.5 : 1.8;
      ctx.strokeStyle = canMatchNow ? '#34d399' : '#d1d5db';
      ctx.stroke();

      if (v && v.state === 'Parked') {
        const cx = bx + boxW / 2;
        const cy = y + boxH / 2 - 4;
        const img = this.assets.getCar(v.size, 'U', v.color);
        if (img) {
          const ratio = Math.min((boxW * 0.84) / img.width, (boxH * 0.72) / img.height);
          ctx.drawImage(img, cx - (img.width * ratio) / 2, cy - (img.height * ratio) / 2, img.width * ratio, img.height * ratio);
        }

        // 底部同色圆角数字牌（参考抖音同款设计）
        const numW = 34;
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
    const isVip = gc.isVipSelecting();

    ctx.save();
    // 简洁清爽浅灰柏油停车场地面（绝无绿色/蓝色提示外框！）
    this.roundRect(ctx, rect.x - 14, rect.y - 10, rect.w + 28, rect.h + 20, 20);
    ctx.fillStyle = '#e5e9f0';
    ctx.shadowColor = 'rgba(15, 23, 42, 0.16)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = isVip ? 4 : 2.5;
    ctx.strokeStyle = isVip ? '#f59e0b' : '#cbd5e1';
    ctx.stroke();

    // 淡色车位分隔线
    const cw = rect.w / src.cols;
    const ch = rect.h / src.rows;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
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
    // 按 Y 坐标从上到下绘制，立体遮挡更真实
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
      // 适当留出格隙，使得 9x10 高密停车清晰饱满且互不挤压
      const maxW = isHorizontal ? cw * fp * 0.96 : cw * 0.94;
      const maxH = isHorizontal ? ch * 1.04 : ch * fp * 0.96;

      if (v.state === 'InDispatch') {
        const rx = Math.min(...lotCar.footprint.map((f) => rect.x + f.col * cw));
        const ry = Math.min(...lotCar.footprint.map((f) => rect.y + f.row * ch));
        const rw = (isHorizontal ? fp : 1) * cw;
        const rh = (isHorizontal ? 1 : fp) * ch;

        // 受阻震动时给瞬间轻红提示；平时完全纯净无任何绿框蓝框！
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

      const img = this.assets.getCar(v.size, v.dir8, v.color);
      ctx.save();
      ctx.shadowColor = isVip ? 'rgba(245, 158, 11, 0.48)' : 'rgba(15, 23, 42, 0.24)';
      ctx.shadowBlur = isVip ? 10 : 5;
      ctx.shadowOffsetY = 3;

      if (img) {
        const ratio = Math.min(maxW / img.width, maxH / img.height);
        const dw = img.width * ratio;
        const dh = img.height * ratio;
        ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
      } else {
        this.roundRect(ctx, cx - maxW / 2, cy - maxH / 2, maxW, maxH, 8);
        ctx.fillStyle = COLOR_HEX_MAP[v.color];
        ctx.fill();
      }
      ctx.restore();
    }

    // VIP 选车态底部条提示
    if (isVip) {
      this.roundRect(ctx, 135, rect.y - 22, 480, 32, 16);
      ctx.fillStyle = '#b45309';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fde047';
      ctx.stroke();
      ctx.fillStyle = '#fef9c3';
      ctx.font = '700 15px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('✨ VIP 消除：点击任意被挡车辆直接吸果清空', 375, rect.y - 6);
    } else if (this.showTutorialHint && gc.getConfig().isTutorial) {
      // 第 1 关新手简洁引导气泡（置于 Ω 轨道开口正下方空旷草地处，绝不遮挡任何车辆与底部 0/3）
      this.roundRect(ctx, 125, 482, 500, 34, 17);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#fde047';
      ctx.stroke();
      ctx.fillStyle = '#fde68a';
      ctx.font = '700 14.5px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('👆 点击外围无阻挡车辆，按车顶箭头驶出收果蔬', 375, 499);
    }

    ctx.restore();
  }

  private drawEffects(ctx: CanvasRenderingContext2D): void {
    for (const f of this.flyingFruits) {
      const t = Math.min(1, f.elapsed / f.duration);
      const x = f.from.x + (f.to.x - f.from.x) * t;
      const y = f.from.y + (f.to.y - f.from.y) * t - Math.sin(t * Math.PI) * 58;
      const sz = 32 * (1 - 0.35 * t);
      const img = this.assets.getFruit(f.color);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(t * Math.PI);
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
      // 提示横幅放在候车区上方柔和区域，避免压住第 2 关顶部最外环草莓
      this.roundRect(ctx, 145, 496, 460, 34, 17);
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

    // 关卡切换震撼提示（“第2关 · 难度飙升！”）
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

    // 左上角：设置齿轮 + 倍速开关
    const setX = 18;
    const setY = 14;
    this.roundRect(ctx, setX, setY, 44, 44, 14);
    ctx.fillStyle = '#0ea5e9';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 22px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⚙', setX + 22, setY + 22);
    this.hitRegions.push({ id: 'btn_settings', kind: 'hud_settings', x: setX, y: setY, w: 44, h: 44 });

    const spdX = 70;
    const spdY = 14;
    this.roundRect(ctx, spdX, spdY, 54, 44, 14);
    ctx.fillStyle = snap.speedScale > 1 ? '#ea580c' : '#475569';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 17px GameNum, sans-serif';
    ctx.fillText(`×${snap.speedScale}`, spdX + 27, spdY + 23);
    this.hitRegions.push({ id: 'btn_speed', kind: 'hud_speed', x: spdX, y: spdY, w: 54, h: 44 });

    // 左上信息胶囊：剩余果蔬 & 剩余车辆（直观展现 1:1 同步归零！）
    this.roundRect(ctx, 132, 14, 138, 44, 14);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#94a3b8';
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 13px Microsoft YaHei, sans-serif';
    ctx.fillText(`🍎 ${snap.remainingTiles}  🚌 ${snap.remainingParkingCars + snap.parkedVehicles.length + snap.onTrackCount}`, 201, 37);

    // 居中关卡牌（第 1 关 / 第 2 关）
    this.roundRect(ctx, 294, 12, 162, 46, 23);
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 22px Microsoft YaHei, sans-serif';
    ctx.fillText(cfg.name, 375, 36);

    // 右侧：钻石余额与 + 充值商店按钮
    const dmX = 562;
    const dmY = 14;
    const dmW = 168;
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

    // 右侧绿色小 + 圈
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(dmX + dmW - 22, dmY + 22, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 18px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('+', dmX + dmW - 22, dmY + 22.5);
    this.hitRegions.push({ id: 'btn_diamond_shop', kind: 'hud_diamond_shop', x: dmX, y: dmY, w: dmW, h: dmH });

    // ---------------- 底部 3 个金色道具按钮（精准还原图 4：刷新 / 消除(VIP) / 排序 + 0/3 + 角标） ----------------
    const btnW = 160;
    const btnH = 88;
    const gap = 46;
    const startX = (W - (btnW * 3 + gap * 2)) / 2;
    const btnY = H - btnH - 14;

    const specs: Array<{ type: ItemType; title: string }> = [
      { type: 'Refresh', title: '刷新' },
      { type: 'VipRemove', title: '消除' },
      { type: 'Sort', title: '排序' },
    ];

    specs.forEach((sp, idx) => {
      const bx = startX + idx * (btnW + gap);
      const st = snap.itemStates[sp.type];
      const exhausted = st.usedInLevel >= st.maxPerLevel;
      const isVipActive = sp.type === 'VipRemove' && snap.vipSelecting;

      ctx.save();
      if (exhausted) ctx.globalAlpha = 0.52;

      // 上方计数文字 0/3
      ctx.font = '700 19px GameNum, Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4.5;
      ctx.strokeStyle = '#3f2e18';
      ctx.strokeText(`${st.usedInLevel}/${st.maxPerLevel}`, bx + btnW / 2, btnY - 12);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${st.usedInLevel}/${st.maxPerLevel}`, bx + btnW / 2, btnY - 12);

      // 暖金色立体圆角底框
      this.roundRect(ctx, bx, btnY + 4, btnW, btnH - 2, 16);
      ctx.fillStyle = '#b45309';
      ctx.fill();

      this.roundRect(ctx, bx, btnY, btnW, btnH - 6, 16);
      const goldGrad = ctx.createLinearGradient(bx, btnY, bx, btnY + btnH);
      goldGrad.addColorStop(0, isVipActive ? '#fef08a' : '#fde047');
      goldGrad.addColorStop(1, isVipActive ? '#f59e0b' : '#eab308');
      ctx.fillStyle = goldGrad;
      ctx.fill();
      ctx.lineWidth = isVipActive ? 4 : 3;
      ctx.strokeStyle = isVipActive ? '#ef4444' : '#78350f';
      ctx.stroke();

      // 内部还原图 4 经典图标
      if (sp.type === 'Refresh') {
        const redCar = this.assets.getCar('S', 'UR', 'red');
        if (redCar) ctx.drawImage(redCar, bx + 42, btnY + 4, 80, 50);
        ctx.font = '700 28px Microsoft YaHei, sans-serif';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#14532d';
        ctx.strokeText('⟳', bx + 52, btnY + 34);
        ctx.fillStyle = '#4ade80';
        ctx.fillText('⟳', bx + 52, btnY + 34);
      } else if (sp.type === 'VipRemove') {
        const blueBus = this.assets.getCar('L', 'UL', 'blue');
        if (blueBus) ctx.drawImage(blueBus, bx + 36, btnY + 2, 88, 52);
        ctx.font = '700 22px GameTitle, sans-serif';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#0f172a';
        ctx.strokeText('vip', bx + btnW / 2, btnY + 40);
        ctx.fillStyle = '#ffffff';
        ctx.fillText('vip', bx + btnW / 2, btnY + 40);
      } else {
        const fruitA = this.assets.getFruit('orange');
        const fruitB = this.assets.getFruit('blue');
        if (fruitA) ctx.drawImage(fruitA, bx + 84, btnY + 8, 34, 34);
        if (fruitB) ctx.drawImage(fruitB, bx + 98, btnY + 22, 34, 34);
        ctx.font = '700 26px Microsoft YaHei, sans-serif';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#14532d';
        ctx.strokeText('⇄', bx + 58, btnY + 30);
        ctx.fillStyle = '#38bdf8';
        ctx.fillText('⇄', bx + 58, btnY + 30);
      }

      // 底部白描边中文字（刷新 / 消除 / 排序）
      ctx.font = '700 23px Microsoft YaHei, sans-serif';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#451a03';
      ctx.strokeText(sp.title, bx + btnW / 2, btnY + btnH - 16);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(sp.title, bx + btnW / 2, btnY + btnH - 16);

      // 右上角圆圈角标（有剩余已解锁次数显数字；无次数时首次显分享/广告角标，其后显+）
      if (!exhausted) {
        const badgeX = bx + btnW - 6;
        const badgeY = btnY + 2;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, 15, 0, Math.PI * 2);
        if (st.charges > 0) {
          ctx.fillStyle = '#16a34a';
        } else if (!st.freeUnlockedInLevel) {
          ctx.fillStyle = st.freeUnlockMethod === 'share' ? '#22c55e' : '#0ea5e9';
        } else {
          ctx.fillStyle = '#475569';
        }
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 15px Microsoft YaHei, sans-serif';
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

    // 1. 优先绘制游戏内商业化/设置弹窗（钻石商店 / 广告与转发解锁 / 设置）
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
          // 模拟广告/转发读条中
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

    // 2. 胜负自动转场弹窗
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
      ctx.fillText(`🎉 第 ${snap.levelId} 关 完美通关！`, 375, 486);
      ctx.fillStyle = '#15803d';
      ctx.font = '700 20px Microsoft YaHei, sans-serif';
      ctx.fillText('果蔬 0 剩余 · 车辆 0 剩余（1:1 全部清空）', 375, 554);

      const remainAuto = Math.max(0.1, winAutoTimerSec).toFixed(1);
      ctx.fillStyle = '#ea580c';
      ctx.font = '700 18px Microsoft YaHei, sans-serif';
      ctx.fillText(
        snap.levelId === 1
          ? `即将自动进入第 2 关（难度飙升）... ${remainAuto}s`
          : `即将自动进入第 ${snap.levelId + 1} 关... ${remainAuto}s`,
        375,
        616
      );
      this.drawModalBtn(ctx, 185, 678, 380, 62, '立即进入下一关', '#16a34a', 'next_level');
    } else if (status === 'Lost') {
      ctx.fillText('😅 候车槽满啦！', 375, 484);
      ctx.fillStyle = '#475569';
      ctx.font = '600 18px Microsoft YaHei, sans-serif';
      ctx.fillText('可使用 VIP消除 / 排序 / 解锁候车槽 逆转翻盘', 375, 548);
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
