import { COLOR_HEX_MAP } from '../../config/themeConfig';
import type { Dir8, VehicleColor, VehicleSize } from '../../core/types';
import type { AssetLoader } from '../AssetLoader';
import type { HitRegion } from './types';

export function roundRect(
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

export function drawCarFit(
  ctx: CanvasRenderingContext2D,
  assets: AssetLoader,
  size: VehicleSize,
  dir: Dir8,
  color: VehicleColor,
  cx: number,
  cy: number,
  maxW: number,
  maxH: number,
  scaleX = 1,
  scaleY = 1
): { drawW: number; drawH: number } {
  const fr = assets.getCarFrame(size, dir, color);
  if (fr) {
    const ratio = Math.min(maxW / fr.sw, maxH / fr.sh);
    const drawW = fr.sw * ratio;
    const drawH = fr.sh * ratio;
    if (scaleX !== 1 || scaleY !== 1) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(scaleX, scaleY);
      ctx.drawImage(fr.image, fr.sx, fr.sy, fr.sw, fr.sh, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
    } else {
      ctx.drawImage(fr.image, fr.sx, fr.sy, fr.sw, fr.sh, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
    }
    return { drawW, drawH };
  }
  roundRect(ctx, cx - (maxW * scaleX) / 2, cy - (maxH * scaleY) / 2, maxW * scaleX, maxH * scaleY, 8);
  ctx.fillStyle = COLOR_HEX_MAP[color];
  ctx.fill();
  return { drawW: maxW, drawH: maxH };
}

export function drawModalBtn(
  ctx: CanvasRenderingContext2D,
  hitRegions: HitRegion[],
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  bg: string,
  action: string,
  kind: 'modal_btn' | 'lobby_btn' = 'modal_btn',
  fontSize = 21
): void {
  roundRect(ctx, x, y + 3, w, h, 15);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
  ctx.fill();

  roundRect(ctx, x, y, w, h, 15);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = 'rgba(255,255,255,0.78)';
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${fontSize}px Microsoft YaHei, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);

  hitRegions.push({ id: `${kind}_${action}`, kind, x, y, w, h, action });
}

export function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}
