import { COLOR_HEX_MAP, type GameTheme } from '../../config/themeConfig';
import type { GameController } from '../../core/GameController';
import { TRACK_IMG_RADIUS, TRACK_IMG_ROAD_WIDTH } from '../../core/TrackPath';
import type { VehicleModel } from '../../core/types';
import type { AssetLoader } from '../AssetLoader';
import { drawCarFit, drawLockIcon, roundRect } from './drawUtils';
import type { FxRenderer } from './FxRenderer';
import { LOGICAL_W, type HitRegion } from './types';

export class ParkingRenderer {
  constructor(private readonly assets: AssetLoader) {}

  drawOnTrackVehicles(ctx: CanvasRenderingContext2D, gc: GameController, fx: FxRenderer): void {
    let roadWidth: number;
    if (gc.getMode() === 'rect' && gc.getConfig().rectBoard) {
      roadWidth = gc.getConfig().rectBoard!.roadWidth;
    } else {
      const b = gc.getConfig().board;
      roadWidth = TRACK_IMG_ROAD_WIDTH * (b.trackRadius / TRACK_IMG_RADIUS);
    }
    const maxCarSpan = Math.max(32, Math.round(roadWidth * 0.88));
    const fever = gc.getFeverState().active;

    const vehicles = gc
      .getAllVehicles()
      .filter((v) => v.state === 'OnTrack' || v.state === 'ExitingFull' || v.state === 'EnteringParking');
    vehicles.sort((a, b) => a.worldPos.y - b.worldPos.y);

    for (const v of vehicles) {
      const sizeBoost = v.size === 'L' ? 1.12 : v.size === 'M' ? 0.98 : 0.86;
      const span = Math.round(maxCarSpan * sizeBoost);
      if ((v.state === 'ExitingFull' || (fever && v.state === 'OnTrack')) && Math.random() < 0.38) {
        fx.spawnExhaust(v.worldPos.x, v.worldPos.y + 4, fever);
      }
      this.drawOnTrackCarSprite(ctx, v, v.worldPos.x, v.worldPos.y, span, fx, fever);
    }
  }

  private drawOnTrackCarSprite(
    ctx: CanvasRenderingContext2D,
    v: VehicleModel,
    cx: number,
    cy: number,
    targetSpan: number,
    fx: FxRenderer,
    fever: boolean
  ): void {
    const pop = fx.getCarPopScale(v.id);
    ctx.save();
    if (v.color === 'rainbow' || fever) {
      ctx.shadowColor = v.color === 'rainbow' ? '#f472b6' : '#f59e0b';
      ctx.shadowBlur = fever ? 14 : 10;
    } else {
      ctx.shadowColor = 'rgba(15, 23, 42, 0.30)';
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 3;
    }

    drawCarFit(ctx, this.assets, v.size, v.dir8, v.color, cx, cy, targetSpan, targetSpan, pop.sx, pop.sy);
    ctx.shadowColor = 'transparent';

    const pillW = 36;
    const pillH = 23;
    const by = cy - targetSpan * 0.52;
    roundRect(ctx, cx - pillW / 2, by - pillH / 2, pillW, pillH, 10);
    ctx.fillStyle = v.remaining <= 0 ? '#16a34a' : 'rgba(15, 23, 42, 0.92)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = v.isVip || fever ? '#fde047' : '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 15px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(v.remaining <= 0 ? '满' : String(v.remaining), cx, by + 0.5);
    ctx.restore();
  }

  drawVipDock(
    ctx: CanvasRenderingContext2D,
    gc: GameController,
    fx: FxRenderer,
    hitRegions: HitRegion[]
  ): void {
    const vipIds = gc.getVipSlotIds();
    const selMode = gc.getSelectionMode();
    const isRect = gc.getMode() === 'rect';
    const dockX = 6;
    const dockY = isRect ? 640 : 656;
    const dockW = isRect ? 92 : 82;
    const dockH = isRect ? 86 : 74;

    ctx.save();
    roundRect(ctx, dockX, dockY, dockW, dockH, 14);
    ctx.fillStyle = vipIds.length > 0 ? 'rgba(254, 243, 199, 0.96)' : 'rgba(255, 251, 235, 0.88)';
    ctx.fill();
    ctx.lineWidth = vipIds.length > 0 ? 3 : 2.2;
    ctx.setLineDash(vipIds.length > 0 ? [] : [5, 4]);
    ctx.strokeStyle = '#f59e0b';
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#b45309';
    ctx.font = '700 13px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(vipIds.length > 0 ? `VIP (${vipIds.length})` : 'VIP 专位', dockX + dockW / 2, dockY + 15);

    if (vipIds.length === 0) {
      ctx.fillStyle = '#92400e';
      ctx.font = '700 12px Microsoft YaHei, sans-serif';
      ctx.fillText('空位待命', dockX + dockW / 2, dockY + (isRect ? 50 : 46));
      ctx.restore();
      return;
    }

    const frontVid = vipIds[0];
    const v = gc.getVehicle(frontVid);
    if (v && v.state === 'Parked') {
      let cx = dockX + dockW / 2;
      const cy = dockY + (isRect ? 45 : 41);
      const shake = fx.shakes.get(v.id);
      if (shake) {
        const p = shake.elapsed / shake.duration;
        cx += Math.sin(p * Math.PI * 4) * (1 - p) * 6;
      }

      drawCarFit(ctx, this.assets, v.size, 'U', v.color, cx, cy, isRect ? 52 : 46, isRect ? 38 : 32);

      roundRect(ctx, cx - 18, dockY + dockH - 20, 36, 20, 8);
      ctx.fillStyle = COLOR_HEX_MAP[v.color];
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 14.5px GameNum, sans-serif';
      ctx.fillText(String(v.remaining), cx, dockY + dockH - 10);

      if (selMode === 'rainbow' && v.color !== 'rainbow') {
        roundRect(ctx, cx - 34, dockY - 14, 68, 20, 10);
        ctx.fillStyle = '#db2777';
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 12px Microsoft YaHei, sans-serif';
        ctx.fillText('点变万能', cx, dockY - 4);
      }

      hitRegions.push({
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

  drawParkingSlots(
    ctx: CanvasRenderingContext2D,
    gc: GameController,
    theme: GameTheme,
    fx: FxRenderer,
    hitRegions: HitRegion[],
    pulseClock: number
  ): void {
    const slots = gc.getParkingSlots();
    const rects = gc.getLayoutRects();
    const maxSlots = slots.maxSlots;
    const totalW = rects.parkingSlotsWidth;
    const gap = 8;
    const boxW = (totalW - gap * (maxSlots - 1)) / maxSlots;
    const boxH = 66;
    const startX = (LOGICAL_W - (boxW * maxSlots + gap * (maxSlots - 1))) / 2;
    const y = rects.parkingSlotsY - boxH / 2;

    ctx.save();
    roundRect(ctx, 20, y - 10, LOGICAL_W - 40, boxH + 22, 18);
    ctx.fillStyle = theme.slotTrayFill;
    ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = theme.slotTrayBorder;
    ctx.stroke();

    const slotArr = slots.getSlotsReadonly();
    const selMode = gc.getSelectionMode();
    const pulse = 0.5 + 0.5 * Math.sin(pulseClock * 6);

    for (let i = 0; i < maxSlots; i++) {
      const bx = startX + i * (boxW + gap);
      const isLocked = i >= slots.slotCount;

      if (isLocked) {
        roundRect(ctx, bx, y, boxW, boxH, 12);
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

        hitRegions.push({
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

      roundRect(ctx, bx, y, boxW, boxH, 12);
      ctx.fillStyle = canRainbowPick ? `rgba(244, 114, 182, ${0.42 + 0.25 * pulse})` : '#525b68';
      ctx.fill();
      ctx.lineWidth = canRainbowPick ? 2.8 : 1.8;
      ctx.strokeStyle = canRainbowPick ? '#ec4899' : '#d1d5db';
      ctx.stroke();

      if (v && v.state === 'Parked') {
        let cx = bx + boxW / 2;
        const cy = y + boxH / 2 - 6;
        const shake = fx.shakes.get(v.id);
        if (shake) {
          const p = shake.elapsed / shake.duration;
          cx += Math.sin(p * Math.PI * 4) * (1 - p) * 6;
        }

        drawCarFit(ctx, this.assets, v.size, 'U', v.color, cx, cy, boxW * 0.84, boxH * 0.68);

        if (canRainbowPick) {
          roundRect(ctx, cx - 32, y - 12, 64, 20, 10);
          ctx.fillStyle = '#db2777';
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.font = '700 12px Microsoft YaHei, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('点变万能', cx, y - 2);
        }

        const numW = 48;
        const numH = 24;
        roundRect(ctx, cx - numW / 2, y + boxH - numH + 3, numW, numH, 9);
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

        hitRegions.push({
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

  drawParkingLot(
    ctx: CanvasRenderingContext2D,
    gc: GameController,
    theme: GameTheme,
    fx: FxRenderer,
    hitRegions: HitRegion[]
  ): void {
    const src = gc.getDispatchSource();
    const rect = gc.getLayoutRects().parkingLot;
    const selMode = gc.getSelectionMode();

    ctx.save();
    roundRect(ctx, rect.x - 14, rect.y - 8, rect.w + 28, rect.h + 16, 20);
    ctx.fillStyle = theme.lotFill;
    ctx.shadowColor = 'rgba(15, 23, 42, 0.16)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = selMode !== 'none' ? 4 : 2.5;
    ctx.strokeStyle = selMode === 'vip' ? '#f59e0b' : selMode === 'rainbow' ? '#ec4899' : theme.lotBorder;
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

      const shake = fx.shakes.get(v.id);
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
          roundRect(ctx, rx + 2, ry + 2, rw - 4, rh - 4, 10);
          ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
          ctx.fill();
        }

        hitRegions.push({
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

      const { drawW, drawH } = drawCarFit(ctx, this.assets, v.size, v.dir8, v.color, cx, cy, maxW, maxH);
      ctx.shadowColor = 'transparent';

      // Phase 2 盲盒车：紫金神秘涂装罩（隐藏真实颜色，保留尺寸/方向箭头与载量）
      if (v.state === 'InDispatch' && v.mystery) {
        roundRect(ctx, rx + 3, ry + 3, rw - 6, rh - 6, 12);
        const mg = ctx.createLinearGradient(rx, ry, rx + rw, ry + rh);
        mg.addColorStop(0, '#5b21b6');
        mg.addColorStop(1, '#312e81');
        ctx.fillStyle = mg;
        ctx.fill();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = '#fde047';
        ctx.stroke();

        const arrow = lotCar.dir === 'U' ? '↑' : lotCar.dir === 'D' ? '↓' : lotCar.dir === 'L' ? '←' : '→';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fef08a';
        ctx.font = '700 24px GameNum, Microsoft YaHei, sans-serif';
        ctx.fillText(`?${arrow}`, cx - 4, cy - 2);
      }

      // Phase 2 锁链车：严格贴合车体实际尺寸的交叉金属铁链 + 纯矢量金色挂锁
      if (v.state === 'InDispatch' && v.lockedByKeyId !== undefined) {
        ctx.save();
        const lx1 = cx - drawW * 0.44;
        const rx1 = cx + drawW * 0.44;
        const ty1 = cy - drawH * 0.42;
        const by1 = cy + drawH * 0.42;

        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 6.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(lx1, ty1);
        ctx.lineTo(rx1, by1);
        ctx.moveTo(rx1, ty1);
        ctx.lineTo(lx1, by1);
        ctx.stroke();

        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 2.8;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(lx1, ty1);
        ctx.lineTo(rx1, by1);
        ctx.moveTo(rx1, ty1);
        ctx.lineTo(lx1, by1);
        ctx.stroke();
        ctx.setLineDash([]);

        const padR = Math.max(12.5, Math.min(16, Math.min(drawW, drawH) * 0.34));
        ctx.beginPath();
        ctx.arc(cx, cy, padR, 0, Math.PI * 2);
        ctx.fillStyle = '#facc15';
        ctx.shadowColor = '#f59e0b';
        ctx.shadowBlur = 8;
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = '#78350f';
        ctx.stroke();
        drawLockIcon(ctx, cx, cy, padR * 1.15, '#78350f');
        ctx.restore();
      }

      if (v.state === 'InDispatch') {
        const isTwoDigit = v.remaining >= 10;
        const badgeW = isTwoDigit ? 32 : 26;
        const badgeH = 20;
        const bx = Math.min(rx + rw - badgeW - 1, cx + drawW * 0.5 - badgeW + 2);
        const by = Math.min(ry + rh - badgeH - 1, cy + drawH * 0.5 - badgeH + 2);

        roundRect(ctx, bx, by, badgeW, badgeH, 8);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 15px GameNum, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(v.remaining), bx + badgeW / 2, by + badgeH / 2 + 0.5);
      }
      ctx.restore();
    }

    if (selMode !== 'none') {
      roundRect(ctx, 105, rect.y - 26, 540, 32, 16);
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
      roundRect(ctx, 195, rect.y - 24, 360, 26, 13);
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
}
