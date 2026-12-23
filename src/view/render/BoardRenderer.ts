import { COLOR_HEX_MAP, type GameTheme } from '../../config/themeConfig';
import type { GameController } from '../../core/GameController';
import { RectBoardModel } from '../../core/RectBoardModel';
import {
  PolylineTrackPath,
  TRACK_IMG_CENTER_X,
  TRACK_IMG_CENTER_Y,
  TRACK_IMG_RADIUS,
  TRACK_IMG_ROAD_WIDTH,
} from '../../core/TrackPath';
import type { Vec2 } from '../../core/types';
import type { AnimRegistry } from '../AnimRegistry';
import type { AssetLoader } from '../AssetLoader';
import { drawKeyIcon, drawSnowIcon, roundRect } from './drawUtils';
import type { FxRenderer } from './FxRenderer';

export class BoardRenderer {
  constructor(
    private readonly assets: AssetLoader,
    private readonly animRegistry: AnimRegistry
  ) {}

  drawBgLayer(
    ctx: CanvasRenderingContext2D,
    gc: GameController,
    theme: GameTheme,
    W: number,
    H: number
  ): void {
    const isRect = gc.getMode() === 'rect';
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, isRect ? theme.rectBgTop : theme.circBgTop);
    grad.addColorStop(0.55, isRect ? theme.rectBgMid : theme.circBgMid);
    grad.addColorStop(0.57, theme.lowerBgTop);
    grad.addColorStop(1, theme.lowerBgBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.strokeStyle = isRect ? theme.rectGridColor : theme.circGridColor;
    ctx.lineWidth = 1;
    for (let x = 25; x < W; x += 38) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 738);
      ctx.stroke();
    }
    for (let y = 30; y < 738; y += 38) {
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
        ctx.shadowColor = 'rgba(15, 23, 42, 0.14)';
        ctx.shadowBlur = 16;
        ctx.shadowOffsetY = 4;
        ctx.beginPath();
        ctx.arc(b.centerX, b.centerY, midR, a0, a1);
        ctx.lineWidth = bandW + 6;
        ctx.strokeStyle = theme.circPadStroke;
        ctx.stroke();
        ctx.shadowColor = 'transparent';
        ctx.lineWidth = bandW;
        ctx.strokeStyle = theme.circPadFill;
        ctx.stroke();
        ctx.lineCap = 'butt';
      }
    }
    ctx.restore();
  }

  drawCircularTrackLayer(
    ctx: CanvasRenderingContext2D,
    gc: GameController,
    theme: GameTheme,
    pulseClock: number
  ): void {
    const b = gc.getConfig().board;
    const track = gc.getTrack();
    const snap = gc.buildSnapshot();
    const fever = Boolean(snap.feverActive);
    ctx.save();

    const trackImg = this.assets.getTrack();
    const scale = b.trackRadius / TRACK_IMG_RADIUS;
    if (trackImg) {
      const drawW = trackImg.width * scale;
      const drawH = trackImg.height * scale;
      const dx = b.centerX - TRACK_IMG_CENTER_X * scale;
      const dy = b.centerY - TRACK_IMG_CENTER_Y * scale;
      ctx.save();
      ctx.shadowColor = fever ? theme.feverColorA : 'rgba(15, 23, 42, 0.22)';
      ctx.shadowBlur = fever ? 22 : 10;
      ctx.shadowOffsetY = fever ? 0 : 4;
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
    ctx.lineWidth = fever ? 4 : 2.6;
    ctx.setLineDash([10, 11]);
    ctx.lineDashOffset = -pulseClock * (fever ? 92 : 36) * gc.getSpeedScale();
    ctx.strokeStyle = fever ? theme.feverColorB : 'rgba(255, 255, 255, 0.68)';
    ctx.stroke();
    ctx.setLineDash([]);

    const roadHalfW = (TRACK_IMG_ROAD_WIDTH * scale) / 2;
    const hubR = Math.max(36, b.trackRadius - roadHalfW - 4);
    ctx.fillStyle = fever ? '#fffbeb' : '#f8fafc';
    ctx.beginPath();
    ctx.arc(b.centerX, b.centerY, hubR, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = fever ? 4.5 : 3.5;
    ctx.strokeStyle = fever
      ? theme.feverColorA
      : snap.onTrackCount >= snap.maxOnTrack
      ? '#ef4444'
      : '#475569';
    ctx.stroke();

    ctx.fillStyle = fever ? '#ea580c' : snap.onTrackCount >= snap.maxOnTrack ? '#dc2626' : '#0f172a';
    ctx.font = '700 24px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${snap.onTrackCount}/${snap.maxOnTrack}`, b.centerX, b.centerY - 4);

    ctx.fillStyle = fever ? '#b45309' : '#475569';
    ctx.font = '700 13px Microsoft YaHei, sans-serif';
    ctx.fillText(fever ? '狂飙中' : '在轨', b.centerX, b.centerY + 16);
    ctx.restore();
  }

  drawCircularBoardLayer(ctx: CanvasRenderingContext2D, gc: GameController): void {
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
      ctx.ellipse(pos.x, pos.y + sz * 0.4, sz * 0.4, sz * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();

      const img = this.assets.getFruit(tile.color);
      if (img) {
        ctx.drawImage(img, pos.x - sz * 0.5, pos.y - sz * 0.54, sz, sz * 1.08);
      } else {
        ctx.fillStyle = COLOR_HEX_MAP[tile.color];
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, sz * 0.44, 0, Math.PI * 2);
        ctx.fill();
      }
      this.drawTileOverlays(ctx, pos.x, pos.y, sz, tile.iceLayers, tile.keyId);
      ctx.restore();
    }
  }

  drawRectArenaAndTrack(
    ctx: CanvasRenderingContext2D,
    gc: GameController,
    theme: GameTheme,
    fx: FxRenderer,
    pulseClock: number
  ): void {
    const board = gc.getBoard();
    const track = gc.getTrack();
    if (!(board instanceof RectBoardModel) || !(track instanceof PolylineTrackPath)) return;
    const cfg = board.config;
    const { frameX, frameY, frameW, frameH, wallThickness, roadWidth } = cfg;
    const fever = gc.getFeverState().active;

    ctx.save();
    roundRect(ctx, frameX - 8, frameY - 6, frameW + 16, frameH + 14, 20);
    ctx.fillStyle = fever ? theme.feverColorA : theme.rectWoodOuter;
    ctx.shadowColor = fever ? theme.feverColorB : 'rgba(15, 23, 42, 0.34)';
    ctx.shadowBlur = fever ? 24 : 16;
    ctx.shadowOffsetY = 5;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 3;
    ctx.strokeStyle = fever ? '#fef08a' : '#e5b985';
    ctx.stroke();

    roundRect(ctx, frameX, frameY, frameW, frameH, 14);
    ctx.fillStyle = theme.rectFloorFill;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = theme.rectWoodOuter;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, frameX, frameY, frameW, frameH, 14);
    ctx.clip();

    const leftGrad = ctx.createLinearGradient(frameX, 0, frameX + wallThickness, 0);
    leftGrad.addColorStop(0, theme.rectWoodInner);
    leftGrad.addColorStop(0.7, '#e5b985');
    leftGrad.addColorStop(1, theme.rectWoodOuter);
    ctx.fillStyle = leftGrad;
    ctx.fillRect(frameX, frameY, wallThickness, frameH);

    const rightGrad = ctx.createLinearGradient(frameX + frameW - wallThickness, 0, frameX + frameW, 0);
    rightGrad.addColorStop(0, theme.rectWoodOuter);
    rightGrad.addColorStop(0.3, '#e5b985');
    rightGrad.addColorStop(1, theme.rectWoodInner);
    ctx.fillStyle = rightGrad;
    ctx.fillRect(frameX + frameW - wallThickness, frameY, wallThickness, frameH);

    const pts = track.points;
    if (pts.length >= 2) {
      const tracePath = () => {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      };
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      tracePath();
      ctx.lineWidth = roadWidth + 10;
      ctx.strokeStyle = 'rgba(71, 85, 105, 0.28)';
      ctx.stroke();

      tracePath();
      ctx.lineWidth = roadWidth + 4;
      ctx.strokeStyle = fever ? '#fef08a' : '#cbd5e1';
      ctx.stroke();

      tracePath();
      ctx.lineWidth = roadWidth;
      ctx.strokeStyle = '#7c8798';
      ctx.stroke();

      tracePath();
      ctx.lineWidth = roadWidth - 10;
      ctx.strokeStyle = '#929eb0';
      ctx.stroke();

      tracePath();
      ctx.lineWidth = fever ? 4 : 2.6;
      ctx.setLineDash([9, 11]);
      ctx.lineDashOffset = -pulseClock * (fever ? 105 : 42) * gc.getSpeedScale();
      ctx.strokeStyle = fever ? theme.feverColorB : 'rgba(255, 255, 255, 0.80)';
      ctx.stroke();
      ctx.setLineDash([]);

      for (const [wiA, wiB] of cfg.corridorWaypointRanges) {
        const dMid = ((track.waypointDist[wiA] ?? 0) + (track.waypointDist[wiB] ?? 0)) / 2;
        const pose = track.sample(dMid);
        ctx.save();
        ctx.translate(pose.pos.x, pose.pos.y);
        ctx.rotate((pose.tangentDeg * Math.PI) / 180);
        ctx.strokeStyle = fever ? '#fef08a' : 'rgba(255, 255, 255, 0.62)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-7, -8);
        ctx.lineTo(4, 0);
        ctx.lineTo(-7, 8);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.strokeStyle = 'rgba(139, 107, 68, 0.20)';
    ctx.fillStyle = 'rgba(255, 251, 240, 0.42)';
    ctx.lineWidth = 1;
    for (const lane of cfg.lanes) {
      for (let d = 0; d < lane.visibleDepth; d++) {
        const p = board.computeSlotPos(d, lane.laneIndex);
        roundRect(ctx, p.x - cfg.tileSize * 0.48, p.y - cfg.tileSize * 0.48, cfg.tileSize * 0.96, cfg.tileSize * 0.96, 6);
        ctx.fill();
        ctx.stroke();
      }
    }

    for (const lane of cfg.lanes) {
      if (!lane.hasSpawner) continue;
      const remain = board.getSpawnerRemaining(lane.laneIndex);
      const flash = fx.spawnerFlashes.get(lane.laneIndex);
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

    ctx.restore();
    ctx.restore();
  }

  drawRectStacksLayer(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const board = gc.getBoard();
    if (!(board instanceof RectBoardModel)) return;
    const cfg = board.config;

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
      ctx.save();
      ctx.fillStyle = `rgba(15, 23, 42, ${Math.min(0.36, 0.16 + h * 0.05)})`;
      ctx.beginPath();
      ctx.ellipse(
        cell.basePos.x,
        cell.basePos.y + cfg.tileSize * 0.44,
        cfg.tileSize * (0.44 + Math.min(0.08, h * 0.018)),
        cfg.tileSize * 0.2,
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
      ctx.restore();

      for (let z = 0; z < h; z++) {
        const tile = board.getTileById(cell.ids[z]);
        if (!tile || tile.state === 'Removed') continue;
        const animVis = this.animRegistry.getTileVisual(tile.id);
        if (animVis?.hidden) continue;
        const pos = animVis ? animVis.pos : tile.logicalPos;
        const sz = animVis ? animVis.size : tile.targetSize;
        const isTop = z === h - 1;

        ctx.save();
        if (z > 0) {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
          ctx.beginPath();
          ctx.ellipse(pos.x, pos.y + sz * 0.38, sz * 0.43, sz * 0.14, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        const bright = h > 1 ? 0.8 + (0.2 * z) / (h - 1) : 1;
        if (!isTop) {
          ctx.filter = `brightness(${bright.toFixed(2)})`;
        }
        const img = this.assets.getFruit(tile.color);
        if (img) {
          ctx.drawImage(img, pos.x - sz * 0.5, pos.y - sz * 0.54, sz, sz * 1.08);
        } else {
          ctx.fillStyle = COLOR_HEX_MAP[tile.color];
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, sz * 0.44, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.filter = 'none';
        if (isTop) {
          this.drawTileOverlays(ctx, pos.x, pos.y, sz, tile.iceLayers, tile.keyId);
        }
        ctx.restore();
      }
    }
  }

  drawRectTunnelCaps(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const board = gc.getBoard();
    if (!(board instanceof RectBoardModel)) return;
    const pts = board.config.roadWaypoints;
    const enterPt = pts[0];
    const exitPt = pts[pts.length - 1];

    if (enterPt) {
      ctx.save();
      roundRect(ctx, enterPt.x - 10, enterPt.y - 24, 18, 48, 6);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#64748b';
      ctx.stroke();
      ctx.restore();
    }

    if (exitPt) {
      ctx.save();
      roundRect(ctx, exitPt.x - 24, exitPt.y - 6, 48, 16, 6);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#f8fafc';
      ctx.stroke();
      ctx.restore();
    }
  }

  drawRectOnTrackCard(ctx: CanvasRenderingContext2D, gc: GameController): void {
    const snap = gc.buildSnapshot();
    const x = 652;
    const y = 640;
    const w = 92;
    const h = 86;

    ctx.save();
    roundRect(ctx, x, y, w, h, 14);
    ctx.fillStyle = 'rgba(248, 250, 252, 0.94)';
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
    ctx.fillStyle = '#475569';
    ctx.font = '700 14px Microsoft YaHei, sans-serif';
    ctx.fillText('在轨车辆', x + w / 2, y + 24);

    ctx.fillStyle = snap.onTrackCount >= snap.maxOnTrack ? '#dc2626' : '#0f172a';
    ctx.font = '700 26px GameNum, sans-serif';
    ctx.fillText(`${snap.onTrackCount}/${snap.maxOnTrack}`, x + w / 2, y + 58);
    ctx.restore();
  }

  /** 绘制果蔬表面的「冰冻层」与「钥匙果」徽章 */
  private drawTileOverlays(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    sz: number,
    iceLayers?: number,
    keyId?: number
  ): void {
    if (iceLayers && iceLayers > 0) {
      ctx.save();
      roundRect(ctx, x - sz * 0.52, y - sz * 0.52, sz * 1.04, sz * 1.04, Math.max(6, sz * 0.24));
      ctx.fillStyle = 'rgba(186, 230, 253, 0.52)';
      ctx.fill();
      ctx.lineWidth = Math.max(2, sz * 0.065);
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.95)';
      ctx.stroke();

      // 冰晶斜高光与雪花小标
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = Math.max(1.5, sz * 0.05);
      ctx.beginPath();
      ctx.moveTo(x - sz * 0.34, y - sz * 0.06);
      ctx.lineTo(x - sz * 0.06, y - sz * 0.34);
      ctx.moveTo(x + sz * 0.02, y + sz * 0.32);
      ctx.lineTo(x + sz * 0.32, y + sz * 0.02);
      ctx.stroke();

      drawSnowIcon(ctx, x, y, Math.max(5.5, sz * 0.22), '#0284c7');
      ctx.restore();
    }

    if (keyId !== undefined) {
      ctx.save();
      const bx = x + sz * 0.34;
      const by = y - sz * 0.34;
      const br = Math.max(10, sz * 0.29);
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fillStyle = '#facc15';
      ctx.shadowColor = '#f59e0b';
      ctx.shadowBlur = 10;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#78350f';
      ctx.stroke();

      drawKeyIcon(ctx, bx, by, br * 0.85, '#78350f');
      ctx.restore();
    }
  }
}
