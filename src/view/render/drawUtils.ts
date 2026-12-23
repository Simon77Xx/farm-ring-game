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

/** 跨平台纯矢量金色钥匙图标（零 emoji 字体依赖） */
export function drawKeyIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color = '#78350f'
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-Math.PI / 4);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.8, radius * 0.24);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // 钥匙圆头
  ctx.beginPath();
  ctx.arc(-radius * 0.34, 0, radius * 0.28, 0, Math.PI * 2);
  ctx.stroke();
  // 钥匙杆与两齿
  ctx.beginPath();
  ctx.moveTo(-radius * 0.06, 0);
  ctx.lineTo(radius * 0.56, 0);
  ctx.moveTo(radius * 0.3, 0);
  ctx.lineTo(radius * 0.3, radius * 0.28);
  ctx.moveTo(radius * 0.54, 0);
  ctx.lineTo(radius * 0.54, radius * 0.24);
  ctx.stroke();
  ctx.restore();
}

/** 跨平台纯矢量金属挂锁图标（零 emoji 字体依赖） */
export function drawLockIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color = '#78350f'
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.8, size * 0.14);
  // 顶部锁梁
  ctx.beginPath();
  ctx.arc(0, -size * 0.14, size * 0.24, Math.PI, 0, false);
  ctx.stroke();
  // 锁身圆角矩形
  roundRect(ctx, -size * 0.36, -size * 0.12, size * 0.72, size * 0.56, Math.max(2, size * 0.12));
  ctx.fill();
  // 中央亮钥匙孔
  ctx.fillStyle = '#fef08a';
  ctx.beginPath();
  ctx.arc(0, size * 0.1, size * 0.09, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(-size * 0.04, size * 0.1, size * 0.08, size * 0.2);
  ctx.restore();
}

/** 跨平台纯矢量冰晶雪花图标 */
export function drawSnowIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color = '#0369a1'
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.4, radius * 0.22);
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(-radius, 0);
    ctx.lineTo(radius, 0);
    ctx.stroke();
    ctx.rotate(Math.PI / 3);
  }
  ctx.restore();
}
