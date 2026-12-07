import type { CircularBoardConfig, Dir8, RectBoardConfig, TrackPose, Vec2 } from './types';

export interface ContactHit {
  slotIndex: number;
  contactDist: number;
  /** 命中发生在当前帧区间 [prevDist, currDist] 中的归一化时刻 t ∈ (0, 1] */
  hitTimeFraction: number;
}

export interface ITrackPath {
  readonly entryLength: number;
  readonly ringLength: number;
  readonly exitLength: number;
  readonly totalLength: number;
  readonly ringStartDeg: number;
  readonly ringSweepDeg: number;
  sample(dist: number): TrackPose;
  getSlotContactDist(slotIndex: number): number;
  scanContactIntervals(prevDist: number, currDist: number): ContactHit[];
}

/** 将切线角度（屏幕坐标系：+X 为 0°，顺时针为正）映射到官方 8 方向精灵帧 */
export function angleDegToDir8(deg: number): Dir8 {
  const norm = ((deg % 360) + 360) % 360;
  if (norm >= 337.5 || norm < 22.5) return 'R';
  if (norm < 67.5) return 'DR';
  if (norm < 112.5) return 'D';
  if (norm < 157.5) return 'DL';
  if (norm < 202.5) return 'L';
  if (norm < 247.5) return 'UL';
  if (norm < 292.5) return 'U';
  return 'UR';
}

export const TRACK_IMG_CENTER_X = 697.5;
export const TRACK_IMG_CENTER_Y = 271.0;
export const TRACK_IMG_RADIUS = 207.0;
export const TRACK_IMG_ROAD_WIDTH = 125.0;

export class OmegaRingTrackPath implements ITrackPath {
  readonly entryLength: number;
  readonly ringLength: number;
  readonly exitLength: number;
  readonly totalLength: number;
  readonly ringStartDeg: number;
  readonly ringSweepDeg: number;

  private readonly cx: number;
  private readonly cy: number;
  private readonly R: number;
  private readonly N: number;
  private readonly isOpenArc: boolean;
  private readonly ringEntryAngleRad: number;

  readonly entryStart: Vec2;
  readonly entryEnd: Vec2;
  readonly exitStart: Vec2;
  readonly exitEnd: Vec2;
  private readonly entryCtrl: Vec2;
  private readonly exitCtrl: Vec2;
  private readonly slotContactDists: number[];

  constructor(cfg: CircularBoardConfig) {
    this.cx = cfg.centerX;
    this.cy = cfg.centerY;
    this.R = cfg.trackRadius;
    this.N = cfg.tilesPerRing;
    this.isOpenArc =
      typeof cfg.arcStartDeg === 'number' &&
      typeof cfg.arcSpanDeg === 'number' &&
      cfg.arcSpanDeg > 0 &&
      cfg.arcSpanDeg < 359;

    const scale = this.R / TRACK_IMG_RADIUS;
    const toWorld = (ix: number, iy: number): Vec2 => ({
      x: this.cx + (ix - TRACK_IMG_CENTER_X) * scale,
      y: this.cy + (iy - TRACK_IMG_CENTER_Y) * scale,
    });

    if (this.isOpenArc) {
      this.ringStartDeg = 142;
      this.ringSweepDeg = 256;
      this.ringEntryAngleRad = (this.ringStartDeg * Math.PI) / 180;
      const ringExitAngleRad = ((this.ringStartDeg + this.ringSweepDeg) * Math.PI) / 180;

      this.entryEnd = {
        x: this.cx + this.R * Math.cos(this.ringEntryAngleRad),
        y: this.cy + this.R * Math.sin(this.ringEntryAngleRad),
      };
      this.exitStart = {
        x: this.cx + this.R * Math.cos(ringExitAngleRad),
        y: this.cy + this.R * Math.sin(ringExitAngleRad),
      };

      this.entryStart = toWorld(155, 586);
      this.entryCtrl = toWorld(520, 428);
      this.exitCtrl = toWorld(875, 428);
      this.exitEnd = toWorld(1240, 586);

      this.entryLength = this.approxQuadLen(this.entryStart, this.entryCtrl, this.entryEnd);
      this.ringLength = (this.ringSweepDeg * Math.PI * this.R) / 180;
      this.exitLength = this.approxQuadLen(this.exitStart, this.exitCtrl, this.exitEnd);
    } else {
      this.ringStartDeg = 118;
      this.ringSweepDeg = 360;
      this.ringEntryAngleRad = (118 * Math.PI) / 180;
      this.entryEnd = {
        x: this.cx + this.R * Math.cos(this.ringEntryAngleRad),
        y: this.cy + this.R * Math.sin(this.ringEntryAngleRad),
      };
      this.entryStart = toWorld(155, 586);
      this.entryCtrl = toWorld(500, 430);
      this.entryLength = this.approxQuadLen(this.entryStart, this.entryCtrl, this.entryEnd);
      this.ringLength = 2 * Math.PI * this.R;
      this.exitStart = { ...this.entryEnd };
      this.exitCtrl = { x: this.cx + 25, y: this.cy + this.R + 48 };
      this.exitEnd = toWorld(1240, 586);
      this.exitLength = this.approxQuadLen(this.exitStart, this.exitCtrl, this.exitEnd);
    }

    this.totalLength = this.entryLength + this.ringLength + this.exitLength;

    this.slotContactDists = [];
    const twoPi = 2 * Math.PI;
    for (let i = 0; i < this.N; i++) {
      let slotAngle: number;
      if (this.isOpenArc) {
        const ratio = this.N > 1 ? i / (this.N - 1) : 0.5;
        slotAngle = ((cfg.arcStartDeg! + cfg.arcSpanDeg! * ratio) * Math.PI) / 180;
      } else {
        slotAngle = cfg.startAngleRad + (twoPi * i) / this.N;
      }
      const delta = ((slotAngle - this.ringEntryAngleRad) % twoPi + twoPi) % twoPi;
      const safeDelta = delta < 1e-4 ? twoPi : delta;
      this.slotContactDists.push(this.entryLength + safeDelta * this.R);
    }
  }

  private approxQuadLen(p0: Vec2, p1: Vec2, p2: Vec2): number {
    let len = 0;
    let prev = p0;
    const steps = 16;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const u = 1 - t;
      const cur = {
        x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
        y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
      };
      len += Math.hypot(cur.x - prev.x, cur.y - prev.y);
      prev = cur;
    }
    return len;
  }

  private sampleQuad(p0: Vec2, p1: Vec2, p2: Vec2, tRaw: number): { pos: Vec2; deg: number } {
    const t = Math.max(0, Math.min(1, tRaw));
    const u = 1 - t;
    const pos = {
      x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
      y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
    };
    const dx = 2 * u * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
    const dy = 2 * u * (p1.y - p0.y) + 2 * t * (p2.y - p1.y);
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    return { pos, deg };
  }

  sample(dist: number): TrackPose {
    const d = Math.max(0, Math.min(dist, this.totalLength));
    if (d <= this.entryLength) {
      const t = this.entryLength > 0 ? d / this.entryLength : 1;
      const { pos, deg } = this.sampleQuad(this.entryStart, this.entryCtrl, this.entryEnd, t);
      return { pos, tangentDeg: deg, dir8: angleDegToDir8(deg), phase: 'entry' };
    }

    if (d <= this.entryLength + this.ringLength) {
      const ringD = d - this.entryLength;
      const ang = this.ringEntryAngleRad + ringD / this.R;
      const pos = {
        x: this.cx + this.R * Math.cos(ang),
        y: this.cy + this.R * Math.sin(ang),
      };
      const tangentRad = ang + Math.PI / 2;
      const deg = (tangentRad * 180) / Math.PI;
      return { pos, tangentDeg: deg, dir8: angleDegToDir8(deg), phase: 'ring' };
    }

    const t = this.exitLength > 0 ? (d - this.entryLength - this.ringLength) / this.exitLength : 1;
    const { pos, deg } = this.sampleQuad(this.exitStart, this.exitCtrl, this.exitEnd, t);
    return { pos, tangentDeg: deg, dir8: angleDegToDir8(deg), phase: 'exit' };
  }

  getSlotContactDist(slotIndex: number): number {
    return this.slotContactDists[slotIndex] ?? this.entryLength;
  }

  scanContactIntervals(prevDist: number, currDist: number): ContactHit[] {
    if (currDist <= prevDist) return [];
    const span = currDist - prevDist;
    const hits: ContactHit[] = [];
    for (let i = 0; i < this.N; i++) {
      const cd = this.slotContactDists[i];
      if (cd > prevDist && cd <= currDist) {
        hits.push({
          slotIndex: i,
          contactDist: cd,
          hitTimeFraction: (cd - prevDist) / span,
        });
      }
    }
    hits.sort((a, b) => a.hitTimeFraction - b.hitTimeFraction || a.slotIndex - b.slotIndex);
    return hits;
  }
}

/**
 * 矩形模式 S/Z 字形折线轨道：
 * - 自底行道路中心向下引出进场段，沿各行中心向上蜿蜒穿行至顶行，最后驶出顶部隧道出口；
 * - 拐弯顶点处自动进行二次贝塞尔平滑圆角处理，保证 8 方向车辆精灵顺滑过渡；
 * - slotContactDists[laneIndex] 严格锚定在车辆正经过对应行中心 y 坐标时的精确弧长上。
 */
export class PolylineTrackPath implements ITrackPath {
  readonly entryLength: number;
  readonly ringLength: number;
  readonly exitLength: number;
  readonly totalLength: number;
  readonly ringStartDeg = -90;
  readonly ringSweepDeg = 0;

  private readonly points: Vec2[] = [];
  private readonly cumDists: number[] = [];
  private readonly slotContactDists: number[] = [];
  private readonly N: number;

  constructor(cfg: RectBoardConfig) {
    this.N = cfg.lanes.length;
    const roadCenterX = (r: number): number =>
      cfg.originX + (cfg.roadStartCols[r] + cfg.roadSpanCols / 2) * cfg.cellSize;
    const rowCenterY = (r: number): number => cfg.originY + (r + 0.5) * cfg.cellSize;

    const rBot = cfg.rows - 1;
    const botX = roadCenterX(rBot);
    const botY = rowCenterY(rBot);
    const topX = roadCenterX(0);
    const topY = rowCenterY(0);

    // 锚点序列：入口 -> 收集区起点(底行下沿) -> 各行中心(bottom->top) -> 收集区终点(顶行上沿) -> 出口
    const pEntryStart: Vec2 = { x: botX, y: cfg.originY + cfg.rows * cfg.cellSize + 30 };
    const pRingStart: Vec2 = { x: botX, y: botY + cfg.cellSize * 0.44 };
    const pRingEnd: Vec2 = { x: topX, y: topY - cfg.cellSize * 0.44 };
    const pExitEnd: Vec2 = { x: topX, y: cfg.originY - 26 };

    const rawRingAnchors: Vec2[] = [pRingStart];
    for (let r = rBot; r >= 0; r--) {
      rawRingAnchors.push({ x: roadCenterX(r), y: rowCenterY(r) });
    }
    rawRingAnchors.push(pRingEnd);

    // 对拐弯顶点（direction change > 8°）生成平滑二次贝塞尔切角曲线
    const smoothRingPts: Vec2[] = [rawRingAnchors[0]];
    const filletDist = cfg.cellSize * 0.36;
    for (let i = 1; i < rawRingAnchors.length - 1; i++) {
      const prev = rawRingAnchors[i - 1];
      const curr = rawRingAnchors[i];
      const next = rawRingAnchors[i + 1];
      const v1x = curr.x - prev.x;
      const v1y = curr.y - prev.y;
      const v2x = next.x - curr.x;
      const v2y = next.y - curr.y;
      const l1 = Math.hypot(v1x, v1y);
      const l2 = Math.hypot(v2x, v2y);
      if (l1 > 1e-3 && l2 > 1e-3) {
        const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
        if (dot < 0.992) {
          const cut = Math.min(filletDist, l1 * 0.42, l2 * 0.42);
          const qIn: Vec2 = { x: curr.x - (v1x / l1) * cut, y: curr.y - (v1y / l1) * cut };
          const qOut: Vec2 = { x: curr.x + (v2x / l2) * cut, y: curr.y + (v2y / l2) * cut };
          const steps = 6;
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const u = 1 - t;
            smoothRingPts.push({
              x: u * u * qIn.x + 2 * u * t * curr.x + t * t * qOut.x,
              y: u * u * qIn.y + 2 * u * t * curr.y + t * t * qOut.y,
            });
          }
          continue;
        }
      }
      smoothRingPts.push(curr);
    }
    smoothRingPts.push(rawRingAnchors[rawRingAnchors.length - 1]);

    // 拼接总折线点列
    this.points.push(pEntryStart);
    const ringStartIdx = this.points.length; // = 1
    for (const pt of smoothRingPts) {
      const last = this.points[this.points.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) > 0.25) {
        this.points.push(pt);
      }
    }
    const ringEndIdx = this.points.length - 1;
    this.points.push(pExitEnd);

    // 累计弧长表
    this.cumDists = [0];
    for (let i = 1; i < this.points.length; i++) {
      const seg = Math.hypot(
        this.points[i].x - this.points[i - 1].x,
        this.points[i].y - this.points[i - 1].y
      );
      this.cumDists.push(this.cumDists[i - 1] + seg);
    }

    this.entryLength = this.cumDists[ringStartIdx];
    this.ringLength = this.cumDists[ringEndIdx] - this.entryLength;
    this.totalLength = this.cumDists[this.cumDists.length - 1];
    this.exitLength = this.totalLength - this.entryLength - this.ringLength;

    // 精确插值求出每一行 y === rowCenterY(r) 在 ring 段的弧长
    const rowDists = new Map<number, number>();
    for (let r = 0; r < cfg.rows; r++) {
      const targetY = rowCenterY(r);
      let foundDist = this.entryLength + this.ringLength * 0.5;
      for (let i = ringStartIdx; i < ringEndIdx; i++) {
        const y0 = this.points[i].y;
        const y1 = this.points[i + 1].y;
        if (y0 >= targetY && y1 <= targetY && Math.abs(y1 - y0) > 1e-4) {
          const frac = (y0 - targetY) / (y0 - y1);
          foundDist =
            this.cumDists[i] + frac * (this.cumDists[i + 1] - this.cumDists[i]);
          break;
        }
      }
      rowDists.set(r, foundDist);
    }

    this.slotContactDists = [];
    for (const lane of cfg.lanes) {
      const baseD = rowDists.get(lane.row) ?? this.entryLength;
      // 同一行左右队列错开 ±0.25px 保证固定确定性扫描次序，同时都在当前行中心处收集
      const offset = lane.side === 'left' ? -0.25 : 0.25;
      const clamped = Math.max(
        this.entryLength + 0.5,
        Math.min(this.entryLength + this.ringLength - 0.5, baseD + offset)
      );
      this.slotContactDists.push(clamped);
    }
  }

  getCenterlinePoints(): readonly Vec2[] {
    return this.points;
  }

  getRingEndpoints(): { entryEnd: Vec2; exitStart: Vec2 } {
    // 返回公路主体收集区上下两端，供绘制道路与拱形隧道
    const topIdx = Math.max(1, this.points.length - 2);
    return {
      entryEnd: { ...this.points[1] },
      exitStart: { ...this.points[topIdx] },
    };
  }

  sample(dist: number): TrackPose {
    const d = Math.max(0, Math.min(dist, this.totalLength));
    const phase: TrackPose['phase'] =
      d <= this.entryLength
        ? 'entry'
        : d <= this.entryLength + this.ringLength
        ? 'ring'
        : 'exit';

    let segIdx = 0;
    const lastSeg = Math.max(0, this.cumDists.length - 2);
    for (let i = 0; i <= lastSeg; i++) {
      if (d <= this.cumDists[i + 1] || i === lastSeg) {
        segIdx = i;
        break;
      }
    }

    const d0 = this.cumDists[segIdx];
    const d1 = this.cumDists[segIdx + 1] ?? d0;
    const p0 = this.points[segIdx];
    const p1 = this.points[segIdx + 1] ?? p0;
    const len = d1 - d0;
    const frac = len > 1e-5 ? (d - d0) / len : 0;
    const pos: Vec2 = {
      x: p0.x + (p1.x - p0.x) * frac,
      y: p0.y + (p1.y - p0.y) * frac,
    };
    const deg = (Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI;
    return { pos, tangentDeg: deg, dir8: angleDegToDir8(deg), phase };
  }

  getSlotContactDist(slotIndex: number): number {
    return this.slotContactDists[slotIndex] ?? this.entryLength;
  }

  scanContactIntervals(prevDist: number, currDist: number): ContactHit[] {
    if (currDist <= prevDist) return [];
    const span = currDist - prevDist;
    const hits: ContactHit[] = [];
    for (let i = 0; i < this.N; i++) {
      const cd = this.slotContactDists[i];
      if (cd > prevDist && cd <= currDist) {
        hits.push({
          slotIndex: i,
          contactDist: cd,
          hitTimeFraction: (cd - prevDist) / span,
        });
      }
    }
    hits.sort((a, b) => a.hitTimeFraction - b.hitTimeFraction || a.slotIndex - b.slotIndex);
    return hits;
  }
}
