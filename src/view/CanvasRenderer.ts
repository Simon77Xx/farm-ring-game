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
  kind: 'hud_speed' | 'hud_pause' | 'item' | 'parking_slot' | 'expand_slot' | 'dispatch_car' | 'modal_btn';
  x: number;
  y: number;
  w: number;
  h: number;
  vehicleId?: VehicleId;
  itemType?: ItemType;
  action?: string;
}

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
 * 上线级 7 层渲染管线（7 层职责分离渲染架构）：
 * Z=0 BgLayer -> Z=1 TrackLayer -> Z=2 BoardLayer -> Z=3 VehicleLayer
 * -> Z=4 ParkingLayer -> Z=5 EffectLayer -> Z=6 UILayer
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
  private pulseClock = 0;
  private hitRegions: HitRegion[] = [];

  constructor(
    private readonly assets: AssetLoader,
    private readonly animRegistry: AnimRegistry
  ) {}

  getHitRegions(): HitRegion[] {
    return this.hitRegions;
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
    this.flyingFruits.push({ color, from: { ...from }, to: { ...to }, elapsed: 0, duration: 0.24 });
    this.spawnBurst(from.x, from.y, COLOR_HEX_MAP[color], 7);
    if (combo >= 2) {
      this.floatTexts.push({
        text: `×${combo}!`,
        x: from.x,
        y: from.y - 16,
        color: '#fef08a',
        size: combo >= 5 ? 30 : 24,
        elapsed: 0,
        duration: 0.75,
      });
    }
  }

  spawnBurst(x: number, y: number, color: string, count = 14): void {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 70 + Math.random() * 145;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 30,
        color,
        size: 4 + Math.random() * 5,
        elapsed: 0,
        duration: 0.45 + Math.random() * 0.28,
      });
    }
  }

  spawnFloatText(text: string, x: number, y: number, color = '#ffffff', size = 26): void {
    this.floatTexts.push({ text, x, y, color, size, elapsed: 0, duration: 1.0 });
  }

  triggerBlockedShake(vehicleId: VehicleId, dir: GridDir): void {
    this.shakes.set(vehicleId, { vehicleId, dir, elapsed: 0, duration: 0.26 });
  }

  updateVisuals(rawDt: number, scaledDt: number): void {
    this.pulseClock += rawDt;
    if (this.bannerTimer > 0) this.bannerTimer = Math.max(0, this.bannerTimer - rawDt);

    for (let i = this.flyingFruits.length - 1; i >= 0; i--) {
      const f = this.flyingFruits[i];
      f.elapsed += scaledDt > 0 ? scaledDt : rawDt;
      if (f.elapsed >= f.duration) {
        this.spawnBurst(f.to.x, f.to.y, COLOR_HEX_MAP[f.color], 5);
        this.flyingFruits.splice(i, 1);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.elapsed += rawDt;
      p.x += p.vx * rawDt;
      p.y += p.vy * rawDt;
      p.vy += 260 * rawDt;
      if (p.elapsed >= p.duration) this.particles.splice(i, 1);
    }

    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      const t = this.floatTexts[i];
      t.elapsed += rawDt;
      t.y -= 52 * rawDt;
      if (t.elapsed >= t.duration) this.floatTexts.splice(i, 1);
    }

    for (const [vid, s] of Array.from(this.shakes.entries())) {
      s.elapsed += rawDt;
      if (s.elapsed >= s.duration) this.shakes.delete(vid);
    }
  }

  render(ctx: CanvasRenderingContext2D, gc: GameController): void {
    this.hitRegions = [];
    const W = CanvasRenderer.LOGICAL_W;
    const H = CanvasRenderer.LOGICAL_H;
    ctx.clearRect(0, 0, W, H);

    // Z=0 BgLayer
    this.drawBgLayer(ctx, gc, W, H);
    // Z=1 TrackLayer
    this.drawTrackLayer(ctx, gc);
    // Z=2 BoardLayer
    this.drawBoardLayer(ctx, gc);
    // Z=3 VehicleLayer (在轨 & 离场)
    this.drawOnTrackVehicles(ctx, gc);
    // Z=4 ParkingLayer (候车槽 + 停车场挪车区)
    this.drawParkingSlots(ctx, gc);
    this.drawParkingLot(ctx, gc);
    // Z=5 EffectLayer
    this.drawEffects(ctx);
    // Z=6 UILayer (顶 HUD + 底部 3 道具 + 弹窗)
    this.drawHudAndItems(ctx, gc, W, H);
    this.drawOverlays(ctx, gc, W, H);
  }

  private drawBgLayer(ctx: CanvasRenderingContext2D, gc: GameController, W: number, H: number): void {
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#9be15d');
    grad.addColorStop(0.45, '#78c850');
    grad.addColorStop(1, '#58a846');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // 柔和草地装饰纹
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    const patches = [
      [110, 140, 62], [650, 150, 74], [90, 680, 56], [670, 670, 64],
      [120, 1220, 70], [640, 1230, 80],
    ];
    for (const [x, y, r] of patches) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 圆形果园柔和浅奶油托盘底板
    const b = gc.getConfig().board;
    const outerR = (b.ringRadii[b.ringRadii.length - 1] ?? 260) + (b.ringTileSizes[b.ringTileSizes.length - 1] ?? 48) * 0.62;
    ctx.shadowColor = 'rgba(24, 64, 24, 0.22)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = 'rgba(247, 250, 232, 0.92)';
    ctx.beginPath();
    ctx.arc(b.centerX, b.centerY, outerR, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';

    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.stroke();

    // 环层淡引导线
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(120, 155, 95, 0.18)';
    for (const r of b.ringRadii) {
      ctx.beginPath();
      ctx.arc(b.centerX, b.centerY, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawTrackLayer(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const b = gc.getConfig().board;
    const snap = gc.buildSnapshot();
    ctx.save();

    // 使用官方 `路线.png` 作为中心 Ω 环形道路底图（按 trackRadius 精准缩放对齐）
    const trackImg = this.assets.getTrack();
    if (trackImg) {
      // 官方 路线.png (1414x658) 中中心圆环的像素中心约在 (707, 258)，半径约 186px
      const scale = b.trackRadius / 186;
      const drawW = trackImg.width * scale;
      const drawH = trackImg.height * scale;
      const dx = b.centerX - 707 * scale;
      const dy = b.centerY - 258 * scale;
      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.25)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 4;
      ctx.drawImage(trackImg, dx, dy, drawW, drawH);
      ctx.restore();
    }

    // 闭合环形道路补齐段 + 流动白色虚线（确保 360° 道路视觉连贯）
    ctx.beginPath();
    ctx.arc(b.centerX, b.centerY, b.trackRadius, 0, Math.PI * 2);
    ctx.lineWidth = 42;
    ctx.strokeStyle = '#7b8aa6';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(b.centerX, b.centerY, b.trackRadius, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 12]);
    ctx.lineDashOffset = -this.pulseClock * 36 * gc.getSpeedScale();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.stroke();
    ctx.setLineDash([]);

    // 圆环中央小岛与实时在轨计数牌（如 2/5）
    const hubR = Math.max(42, b.trackRadius - 26);
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(b.centerX, b.centerY, hubR, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = snap.onTrackCount >= snap.maxOnTrack ? '#ef4444' : '#65a30d';
    ctx.stroke();

    ctx.fillStyle = snap.onTrackCount >= snap.maxOnTrack ? '#dc2626' : '#1e293b';
    ctx.font = `700 ${hubR > 50 ? 28 : 23}px GameNum, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${snap.onTrackCount}/${snap.maxOnTrack}`, b.centerX, b.centerY - 4);

    ctx.fillStyle = '#64748b';
    ctx.font = '600 12px Microsoft YaHei, sans-serif';
    ctx.fillText('在轨车辆', b.centerX, b.centerY + 18);

    ctx.restore();
  }

  private drawBoardLayer(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const board = gc.getBoard();
    const tiles = board.allActiveTiles();
    // 外圈先画、内圈后画，视觉层级自然
    tiles.sort((a, b) => b.ring - a.ring || a.slot - b.slot);

    for (const tile of tiles) {
      const animVis = this.animRegistry.getTileVisual(tile.id);
      const pos = animVis ? animVis.pos : tile.logicalPos;
      const sz = animVis ? animVis.size : tile.targetSize;

      ctx.save();
      // 柔和地面接触阴影
      ctx.fillStyle = 'rgba(30, 50, 20, 0.22)';
      ctx.beginPath();
      ctx.ellipse(pos.x, pos.y + sz * 0.42, sz * 0.42, sz * 0.18, 0, 0, Math.PI * 2);
      ctx.fill();

      // 最内圈 Idle 水果带微弱暖白可收集光环
      if (tile.ring === 0 && tile.state === 'Idle') {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, sz * 0.52, 0, Math.PI * 2);
        ctx.stroke();
      }

      const img = this.assets.getFruit(tile.color);
      if (img) {
        ctx.drawImage(img, pos.x - sz * 0.52, pos.y - sz * 0.56, sz * 1.04, sz * 1.12);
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
    const vehicles = gc
      .getAllVehicles()
      .filter((v) => v.state === 'OnTrack' || v.state === 'ExitingFull' || v.state === 'EnteringParking');

    // 按 Y 坐标排序画遮挡，符合伪 3D 透视
    vehicles.sort((a, b) => a.worldPos.y - b.worldPos.y);

    for (const v of vehicles) {
      this.drawVehicleSprite(ctx, v, v.worldPos.x, v.worldPos.y, v.size === 'L' ? 84 : v.size === 'M' ? 74 : 64, false);
    }
  }

  private drawParkingSlots(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const slots = gc.getParkingSlots();
    const rects = gc.getLayoutRects();
    const innerColors = new Set(gc.getBoard().innerRingIdleColors());
    const count = slots.slotCount;
    const showPlusLock = slots.canExpand();
    const totalBoxes = count + (showPlusLock ? 1 : 0);
    const totalW = rects.parkingSlotsWidth;
    const gap = 10;
    const boxW = Math.min(106, (totalW - gap * (totalBoxes - 1)) / totalBoxes);
    const boxH = 82;
    const startX = (CanvasRenderer.LOGICAL_W - (boxW * totalBoxes + gap * (totalBoxes - 1))) / 2;
    const y = rects.parkingSlotsY - boxH / 2;

    // 候车区木质托盘底框
    ctx.save();
    this.roundRect(ctx, 32, y - 12, 686, boxH + 24, 20);
    ctx.fillStyle = 'rgba(255, 251, 235, 0.92)';
    ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#d97706';
    ctx.stroke();

    const slotArr = slots.getSlotsReadonly();
    const pulse = 0.5 + 0.5 * Math.sin(this.pulseClock * 6.5);

    for (let i = 0; i < count; i++) {
      const bx = startX + i * (boxW + gap);
      const vid = slotArr[i];
      const v = vid !== null ? gc.getVehicle(vid) : undefined;
      const canMatchNow =
        v && v.state === 'Parked' && (v.color === 'rainbow' || innerColors.has(v.color));

      this.roundRect(ctx, bx, y, boxW, boxH, 14);
      ctx.fillStyle = canMatchNow ? `rgba(220, 252, 231, ${0.75 + 0.25 * pulse})` : '#e2e8f0';
      ctx.fill();
      ctx.lineWidth = canMatchNow ? 3.5 : 2;
      ctx.strokeStyle = canMatchNow ? '#16a34a' : '#94a3b8';
      ctx.stroke();

      if (v && v.state === 'Parked') {
        const cx = bx + boxW / 2;
        const cy = y + boxH / 2 + 2;
        this.drawVehicleSprite(ctx, v, cx, cy, Math.min(boxW * 0.86, 68), Boolean(canMatchNow));

        if (canMatchNow) {
          // 醒目可点发车微标签
          this.roundRect(ctx, cx - 32, y - 10, 64, 20, 10);
          ctx.fillStyle = '#16a34a';
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.font = '700 11px Microsoft YaHei, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('点我发车', cx, y);
        }

        this.hitRegions.push({
          id: `slot_${i}`,
          kind: 'parking_slot',
          x: bx,
          y,
          w: boxW,
          h: boxH,
          vehicleId: v.id,
        });
      } else {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '700 13px GameNum, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`P${i + 1}`, bx + boxW / 2, y + boxH / 2);
      }
    }

    // 右侧第 6 扩位加号槽
    if (showPlusLock) {
      const px = startX + count * (boxW + gap);
      this.roundRect(ctx, px, y, boxW, boxH, 14);
      ctx.fillStyle = '#e0f2fe';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = '#0284c7';
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#0284c7';
      ctx.font = '700 30px GameNum, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('+', px + boxW / 2, y + boxH / 2 - 8);
      ctx.font = '700 11px Microsoft YaHei, sans-serif';
      ctx.fillText('扩位', px + boxW / 2, y + boxH / 2 + 19);

      this.hitRegions.push({
        id: 'expand_slot_pad',
        kind: 'expand_slot',
        x: px,
        y,
        w: boxW,
        h: boxH,
      });
    }
    ctx.restore();
  }

  private drawParkingLot(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const src = gc.getDispatchSource();
    const rect = gc.getLayoutRects().parkingLot;
    const innerColors = new Set(gc.getBoard().innerRingIdleColors());

    ctx.save();
    // 停车场石板底盘
    this.roundRect(ctx, rect.x - 14, rect.y - 12, rect.w + 28, rect.h + 24, 22);
    ctx.fillStyle = 'rgba(241, 245, 249, 0.94)';
    ctx.shadowColor = 'rgba(15, 23, 42, 0.24)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#cbd5e1';
    ctx.stroke();

    // 淡灰网格线
    const cw = rect.w / src.cols;
    const ch = rect.h / src.rows;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 5]);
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

    // 渲染每辆停车场内车辆（含正在直线驶出的车辆）
    const cars = src.listCars();
    for (const lotCar of cars) {
      const v = gc.getVehicle(lotCar.vehicleId);
      if (!v) continue;

      let cx = v.state === 'ExitingDispatch' ? v.worldPos.x : src.getCarWorldCenter(lotCar, rect).x;
      let cy = v.state === 'ExitingDispatch' ? v.worldPos.y : src.getCarWorldCenter(lotCar, rect).y;

      // 受阻撞击回弹抖动偏移
      const shake = this.shakes.get(v.id);
      let isShaking = false;
      if (shake) {
        isShaking = true;
        const p = shake.elapsed / shake.duration;
        const offset = Math.sin(p * Math.PI * 3) * (1 - p) * 10;
        if (shake.dir === 'U') cy -= offset;
        else if (shake.dir === 'D') cy += offset;
        else if (shake.dir === 'L') cx -= offset;
        else cx += offset;
      }

      const check = v.state === 'InDispatch' ? src.checkClearPath(v.id, rect) : { ok: false };
      const isMatch = v.color === 'rainbow' || innerColors.has(v.color);
      const isHorizontal = lotCar.dir === 'L' || lotCar.dir === 'R';
      const fp = lotCar.footprint.length;
      const maxW = isHorizontal ? cw * fp * 0.96 : cw * 1.06;
      const maxH = isHorizontal ? ch * 1.18 : ch * fp * 0.96;

      // 可出库且匹配内圈的车辆给一层柔和绿底高亮，不匹配但可挪出给微蓝提示
      if (v.state === 'InDispatch') {
        const rx = Math.min(...lotCar.footprint.map((f) => rect.x + f.col * cw)) + 3;
        const ry = Math.min(...lotCar.footprint.map((f) => rect.y + f.row * ch)) + 3;
        const rw = (isHorizontal ? fp : 1) * cw - 6;
        const rh = (isHorizontal ? 1 : fp) * ch - 6;

        this.roundRect(ctx, rx, ry, rw, rh, 12);
        if (isShaking) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
          ctx.fill();
        } else if (check.ok) {
          ctx.fillStyle = isMatch ? 'rgba(34, 197, 94, 0.16)' : 'rgba(59, 130, 246, 0.10)';
          ctx.fill();
          ctx.lineWidth = isMatch ? 2.2 : 1.5;
          ctx.strokeStyle = isMatch ? 'rgba(22, 163, 74, 0.65)' : 'rgba(59, 130, 246, 0.45)';
          ctx.stroke();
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

      this.drawVehicleFitted(ctx, v, cx, cy, maxW, maxH, check.ok && isMatch);
    }

    ctx.restore();
  }

  private drawVehicleFitted(
    ctx: CanvasRenderingContext2D,
    v: VehicleModel,
    cx: number,
    cy: number,
    maxW: number,
    maxH: number,
    glow: boolean
  ): void {
    const img = this.assets.getCar(v.size, v.dir8, v.color);
    ctx.save();
    if (v.color === 'rainbow' || glow) {
      ctx.shadowColor = v.color === 'rainbow' ? '#f472b6' : 'rgba(34, 197, 94, 0.55)';
      ctx.shadowBlur = v.color === 'rainbow' ? 18 : 10;
    } else {
      ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 3;
    }

    if (img) {
      const ratio = Math.min(maxW / img.width, maxH / img.height);
      const dw = img.width * ratio;
      const dh = img.height * ratio;
      ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
    } else {
      this.roundRect(ctx, cx - maxW / 2, cy - maxH / 2, maxW, maxH, 10);
      ctx.fillStyle = COLOR_HEX_MAP[v.color];
      ctx.fill();
    }
    ctx.shadowColor = 'transparent';

    // 车顶清晰剩余容量数字徽章
    const badgeR = 13;
    const bx = cx + maxW * 0.24;
    const by = cy - maxH * 0.22;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.beginPath();
    ctx.arc(bx, by, badgeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 14px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(v.remaining), bx, by + 1);
    ctx.restore();
  }

  private drawVehicleSprite(
    ctx: CanvasRenderingContext2D,
    v: VehicleModel,
    cx: number,
    cy: number,
    targetSpan: number,
    highlight: boolean
  ): void {
    const img = this.assets.getCar(v.size, v.dir8, v.color);
    ctx.save();
    if (v.color === 'rainbow') {
      const ringR = targetSpan * 0.56 + Math.sin(this.pulseClock * 10) * 3;
      const grad = ctx.createLinearGradient(cx - ringR, cy - ringR, cx + ringR, cy + ringR);
      grad.addColorStop(0, '#f43f5e');
      grad.addColorStop(0.33, '#facc15');
      grad.addColorStop(0.66, '#22c55e');
      grad.addColorStop(1, '#3b82f6');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();
    } else if (highlight) {
      ctx.shadowColor = '#22c55e';
      ctx.shadowBlur = 14;
    } else {
      ctx.shadowColor = 'rgba(15, 23, 42, 0.30)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 4;
    }

    if (img) {
      const scale = targetSpan / Math.max(img.width, img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
    } else {
      this.roundRect(ctx, cx - 26, cy - 18, 52, 36, 10);
      ctx.fillStyle = COLOR_HEX_MAP[v.color];
      ctx.fill();
    }
    ctx.shadowColor = 'transparent';

    // 车顶数字徽章 + 装载微进度点
    const badgeY = cy - targetSpan * 0.36;
    this.roundRect(ctx, cx - 18, badgeY - 12, 36, 22, 11);
    ctx.fillStyle = v.remaining <= 0 ? '#16a34a' : 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 14px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(v.remaining <= 0 ? '满' : String(v.remaining), cx, badgeY - 1);

    // 底部微型已装水果进度点（直观体现车厢装载反馈）
    if (v.loadedFruits.length > 0 && v.state === 'OnTrack') {
      const dots = Math.min(6, v.loadedFruits.length);
      const startX = cx - ((dots - 1) * 8) / 2;
      for (let i = 0; i < dots; i++) {
        ctx.fillStyle = COLOR_HEX_MAP[v.loadedFruits[v.loadedFruits.length - dots + i]];
        ctx.beginPath();
        ctx.arc(startX + i * 8, cy + targetSpan * 0.34, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  private drawEffects(ctx: CanvasRenderingContext2D): void {
    // 抛物线飞入车厢的水果
    for (const f of this.flyingFruits) {
      const t = Math.min(1, f.elapsed / f.duration);
      const x = f.from.x + (f.to.x - f.from.x) * t;
      const y = f.from.y + (f.to.y - f.from.y) * t - Math.sin(t * Math.PI) * 72;
      const sz = 44 * (1 - 0.35 * t);
      const img = this.assets.getFruit(f.color);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(t * Math.PI * 1.2);
      if (img) ctx.drawImage(img, -sz / 2, -sz / 2, sz, sz);
      ctx.restore();
    }

    // 彩色星尘粒子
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

    // 弹性描边飘字
    for (const t of this.floatTexts) {
      const alpha = Math.max(0, 1 - t.elapsed / t.duration);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `700 ${t.size}px GameTitle, GameNum, Microsoft YaHei, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.strokeText(t.text, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
      ctx.restore();
    }

    // 顶部操作反馈横幅
    if (this.bannerTimer > 0 && this.bannerText) {
      const alpha = Math.min(1, this.bannerTimer * 2.5);
      ctx.save();
      ctx.globalAlpha = alpha;
      this.roundRect(ctx, 135, 92, 480, 42, 21);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#bef264';
      ctx.stroke();
      ctx.fillStyle = '#fef9c3';
      ctx.font = '700 17px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.bannerText, 375, 113);
      ctx.restore();
    }
  }

  private drawHudAndItems(ctx: CanvasRenderingContext2D, gc: GameController, W: number, H: number): void {
    const snap = gc.buildSnapshot();
    const cfg = gc.getConfig();

    // 顶部 HUD 栏
    ctx.save();
    this.roundRect(ctx, 18, 14, W - 36, 68, 20);
    ctx.fillStyle = 'rgba(20, 46, 31, 0.90)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(190, 242, 100, 0.55)';
    ctx.stroke();

    // 关卡标题
    ctx.fillStyle = '#f7fee7';
    ctx.font = '700 20px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.name, 36, 38);
    ctx.fillStyle = '#a3e635';
    ctx.font = '600 12.5px Microsoft YaHei, sans-serif';
    ctx.fillText(cfg.subtitle, 36, 61);

    // 进度条
    const collected = snap.totalInitialTiles - snap.remainingTiles;
    const ratio = snap.totalInitialTiles > 0 ? collected / snap.totalInitialTiles : 1;
    const barX = 285;
    const barY = 34;
    const barW = 246;
    const barH = 26;
    this.roundRect(ctx, barX, barY, barW, barH, 13);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
    ctx.fill();
    if (ratio > 0) {
      this.roundRect(ctx, barX + 2, barY + 2, Math.max(22, (barW - 4) * ratio), barH - 4, 11);
      const pg = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      pg.addColorStop(0, '#84cc16');
      pg.addColorStop(1, '#facc15');
      ctx.fillStyle = pg;
      ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 15px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${collected} / ${snap.totalInitialTiles}`, barX + barW / 2, barY + barH / 2 + 1);

    // ×2 倍速按钮
    const spdX = 550;
    const spdY = 25;
    const spdW = 80;
    const spdH = 44;
    this.roundRect(ctx, spdX, spdY, spdW, spdH, 14);
    ctx.fillStyle = snap.speedScale > 1 ? '#ea580c' : '#334155';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = snap.speedScale > 1 ? '#fed7aa' : '#64748b';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 20px GameNum, sans-serif';
    ctx.fillText(`×${snap.speedScale}`, spdX + spdW / 2, spdY + spdH / 2 + 1);
    this.hitRegions.push({ id: 'btn_speed', kind: 'hud_speed', x: spdX, y: spdY, w: spdW, h: spdH });

    // 暂停按钮
    const pX = 642;
    const pY = 25;
    const pW = 74;
    const pH = 44;
    this.roundRect(ctx, pX, pY, pW, pH, 14);
    ctx.fillStyle = snap.status === 'Paused' ? '#0284c7' : '#334155';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#94a3b8';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 18px Microsoft YaHei, sans-serif';
    ctx.fillText(snap.status === 'Paused' ? '▶' : '❚❚', pX + pW / 2, pY + pH / 2 + 1);
    this.hitRegions.push({ id: 'btn_pause', kind: 'hud_pause', x: pX, y: pY, w: pW, h: pH });

    // 底部 3 个道具按钮栏
    const itemsSpec: Array<{ type: ItemType; title: string; sub: string; bg: string; border: string; icon: string }> = [
      { type: 'ExpandSlot', title: '扩展车位', sub: '候车槽 +1', bg: '#0284c7', border: '#7dd3fc', icon: '+1' },
      { type: 'ShuffleDispatch', title: '队列洗色', sub: '智能重排', bg: '#7c3aed', border: '#ddd6fe', icon: '↻' },
      { type: 'RainbowCar', title: '彩虹万能车', sub: '任收全色', bg: '#db2777', border: '#fbcfe8', icon: '★' },
    ];
    const btnW = 208;
    const btnH = 88;
    const gap = 22;
    const startX = (W - (btnW * 3 + gap * 2)) / 2;
    const btnY = H - btnH - 22;

    itemsSpec.forEach((it, idx) => {
      const bx = startX + idx * (btnW + gap);
      const remain = snap.items[it.type] ?? 0;
      const disabled = remain <= 0;

      ctx.save();
      if (disabled) ctx.globalAlpha = 0.48;
      this.roundRect(ctx, bx, btnY, btnW, btnH, 18);
      ctx.fillStyle = it.bg;
      ctx.shadowColor = 'rgba(15, 23, 42, 0.32)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 5;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 3;
      ctx.strokeStyle = it.border;
      ctx.stroke();

      // 左侧图标（彩虹万能车直接贴官方彩色真车图！）
      if (it.type === 'RainbowCar') {
        const rc = this.assets.getCar('M', 'UR', 'rainbow');
        if (rc) ctx.drawImage(rc, bx + 10, btnY + 14, 62, 58);
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.beginPath();
        ctx.arc(bx + 40, btnY + btnH / 2, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 26px GameNum, Microsoft YaHei, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(it.icon, bx + 40, btnY + btnH / 2 + 1);
      }

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 18px Microsoft YaHei, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(it.title, bx + 78, btnY + 34);
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.font = '600 13px Microsoft YaHei, sans-serif';
      ctx.fillText(it.sub, bx + 78, btnY + 58);

      // 右上角次数红/金徽章
      ctx.fillStyle = remain > 0 ? '#facc15' : '#475569';
      ctx.beginPath();
      ctx.arc(bx + btnW - 14, btnY + 14, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = remain > 0 ? '#0f172a' : '#ffffff';
      ctx.font = '700 15px GameNum, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(remain), bx + btnW - 14, btnY + 15);
      ctx.restore();

      this.hitRegions.push({
        id: `item_${it.type}`,
        kind: 'item',
        x: bx,
        y: btnY,
        w: btnW,
        h: btnH,
        itemType: it.type,
      });
    });

    ctx.restore();
  }

  private drawOverlays(ctx: CanvasRenderingContext2D, gc: GameController, W: number, H: number): void {
    const status = gc.getStatus();
    if (status === 'Running') return;

    ctx.save();
    ctx.fillStyle = 'rgba(10, 22, 16, 0.72)';
    ctx.fillRect(0, 0, W, H);

    const mw = 540;
    const mh = 380;
    const mx = (W - mw) / 2;
    const my = (H - mh) / 2;

    this.roundRect(ctx, mx, my, mw, mh, 28);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 32;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 4;
    ctx.strokeStyle = status === 'Won' ? '#22c55e' : status === 'Lost' ? '#ef4444' : '#38bdf8';
    ctx.stroke();

    const title =
      status === 'Won' ? '🎉 恭喜通关！' : status === 'Lost' ? '🚧 候车区已满 · 暂无解法' : '⏸ 游戏已暂停';
    const desc =
      status === 'Won'
        ? `已清空 ${gc.getConfig().name} 全部果蔬！`
        : status === 'Lost'
          ? '5 槽全满且无可匹配车辆，可用道具续命或重开本关'
          : '全部逻辑、动画与超时计时均已同步冻结';

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 34px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, W / 2, my + 86);

    ctx.fillStyle = '#475569';
    ctx.font = '600 17px Microsoft YaHei, sans-serif';
    ctx.fillText(desc, W / 2, my + 148);

    const drawModalBtn = (x: number, y: number, w: number, h: number, text: string, bg: string, action: string) => {
      this.roundRect(ctx, x, y, w, h, 16);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 20px Microsoft YaHei, sans-serif';
      ctx.fillText(text, x + w / 2, y + h / 2 + 1);
      this.hitRegions.push({ id: `modal_${action}`, kind: 'modal_btn', x, y, w, h, action });
    };

    if (status === 'Paused') {
      drawModalBtn(mx + 60, my + 225, 195, 64, '继续游戏', '#16a34a', 'resume');
      drawModalBtn(mx + 285, my + 225, 195, 64, '重新开始', '#64748b', 'restart');
    } else if (status === 'Won') {
      const nextLv = gc.getConfig().levelId === 1 ? '挑战第 2 关' : '回到第 1 关';
      drawModalBtn(mx + 60, my + 225, 195, 64, nextLv, '#16a34a', 'next_level');
      drawModalBtn(mx + 285, my + 225, 195, 64, '再玩一次', '#0284c7', 'restart');
    } else {
      drawModalBtn(mx + 60, my + 225, 195, 64, '彩虹车续命', '#db2777', 'revive_rainbow');
      drawModalBtn(mx + 285, my + 225, 195, 64, '重新挑战', '#ef4444', 'restart');
    }
    ctx.restore();
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}
