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

/**
 * 100% 贴合 `track_omega.png` 灰度路面中心线的参数化轨道：
 * - 图像 (1414×658) 实测：拱心 (697.5, 271.0)，路面中心半径 R_img = 207.0，路宽 W_img = 125.0；
 * - 进场段 -> 圆拱收集段 -> 右下离场段，全程沿路面正中行驶不穿模。
 */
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
      const delta = (((slotAngle - this.ringEntryAngleRad) % twoPi) + twoPi) % twoPi;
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
 * 构建带圆角平滑倒角的折线采样点表（供 PolylineTrackPath 与零穿模网格生成器共享）
 */
export function buildRoundedPolylinePoints(
  waypoints: Vec2[],
  cornerRadius: number,
  arcSteps = 14
): { points: Vec2[]; cumDist: number[]; waypointDist: number[] } {
  if (waypoints.length < 2) {
    const p = waypoints[0] ?? { x: 0, y: 0 };
    return { points: [p], cumDist: [0], waypointDist: [0] };
  }

  const pts: Vec2[] = [];
  const cum: number[] = [];
  const wpDist: number[] = new Array(waypoints.length).fill(0);

  const pushPt = (p: Vec2) => {
    if (pts.length === 0) {
      pts.push({ ...p });
      cum.push(0);
      return;
    }
    const prev = pts[pts.length - 1];
    const seg = Math.hypot(p.x - prev.x, p.y - prev.y);
    if (seg < 1e-4) return;
    pts.push({ ...p });
    cum.push(cum[cum.length - 1] + seg);
  };

  const pushLine = (a: Vec2, b: Vec2, stepPx = 6) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(len / stepPx));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      pushPt({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  };

  pushPt(waypoints[0]);
  wpDist[0] = 0;

  let curr = waypoints[0];
  for (let i = 1; i < waypoints.length - 1; i++) {
    const prev = waypoints[i - 1];
    const p = waypoints[i];
    const next = waypoints[i + 1];
    const vIn = { x: p.x - prev.x, y: p.y - prev.y };
    const vOut = { x: next.x - p.x, y: next.y - p.y };
    const lenIn = Math.hypot(vIn.x, vIn.y);
    const lenOut = Math.hypot(vOut.x, vOut.y);

    // 若两段几乎共线则不倒角
    const dot = lenIn > 1e-4 && lenOut > 1e-4 ? (vIn.x * vOut.x + vIn.y * vOut.y) / (lenIn * lenOut) : 1;
    const r = dot > 0.992 ? 0 : Math.min(cornerRadius, lenIn * 0.42, lenOut * 0.42);

    if (r < 2) {
      pushLine(curr, p);
      wpDist[i] = cum[cum.length - 1];
      curr = p;
      continue;
    }

    const enter: Vec2 = { x: p.x - (vIn.x / lenIn) * r, y: p.y - (vIn.y / lenIn) * r };
    const leave: Vec2 = { x: p.x + (vOut.x / lenOut) * r, y: p.y + (vOut.y / lenOut) * r };
    pushLine(curr, enter);

    const midStep = Math.floor(arcSteps / 2);
    for (let s = 1; s <= arcSteps; s++) {
      const t = s / arcSteps;
      const u = 1 - t;
      pushPt({
        x: u * u * enter.x + 2 * u * t * p.x + t * t * leave.x,
        y: u * u * enter.y + 2 * u * t * p.y + t * t * leave.y,
      });
      if (s === midStep) wpDist[i] = cum[cum.length - 1];
    }
    curr = leave;
  }

  pushLine(curr, waypoints[waypoints.length - 1]);
  wpDist[waypoints.length - 1] = cum[cum.length - 1];

  return { points: pts, cumDist: cum, waypointDist: wpDist };
}

/**
 * 矩形 / Z 字折线圆角参数化轨道：
 * - 右下进场 -> 平滑 Z 字折线收集段（自动圆角转弯）-> 右上隧道离场；
 * - 为每条水平果蔬通道 laneIndex 预计算收集段上距离其前排第 0 格最近的精确弧长 contactDist。
 */
export class PolylineTrackPath implements ITrackPath {
  readonly entryLength: number;
  readonly ringLength: number;
  readonly exitLength: number;
  readonly totalLength: number;
  readonly ringStartDeg = 0;
  readonly ringSweepDeg = 0;

  readonly points: Vec2[];
  readonly cumDist: number[];
  private readonly laneContactDists: number[];

  constructor(cfg: RectBoardConfig) {
    const built = buildRoundedPolylinePoints(cfg.roadWaypoints, cfg.cornerRadius, 16);
    this.points = built.points;
    this.cumDist = built.cumDist;
    this.totalLength = built.cumDist[built.cumDist.length - 1] ?? 1;

    const sIdx = Math.max(0, Math.min(cfg.roadWaypoints.length - 1, cfg.collectStartWaypointIndex));
    const eIdx = Math.max(sIdx, Math.min(cfg.roadWaypoints.length - 1, cfg.collectEndWaypointIndex));
    this.entryLength = built.waypointDist[sIdx] ?? 0;
    const collectEnd = built.waypointDist[eIdx] ?? this.totalLength;
    this.ringLength = Math.max(1, collectEnd - this.entryLength);
    this.exitLength = Math.max(0, this.totalLength - collectEnd);

    // 预计算每条水平通道直接接触道路外轮廓的精确命中弧长
    this.laneContactDists = cfg.lanes.map((lane) => {
      let bestDist = this.entryLength + 1;
      let bestSq = Infinity;
      for (let i = 0; i < this.points.length; i++) {
        const d = this.cumDist[i];
        if (d < this.entryLength || d > collectEnd) continue;
        const p = this.points[i];
        const dx = p.x - lane.frontPos.x;
        const dy = p.y - lane.frontPos.y;
        const sq = dx * dx + dy * dy;
        if (sq < bestSq) {
          bestSq = sq;
          bestDist = d;
        }
      }
      // 钳位至 (entryLength, collectEnd) 严格内部，确保单圈完整扫描命中
      return Math.max(this.entryLength + 0.5, Math.min(collectEnd - 0.5, bestDist));
    });
  }

  sample(dist: number): TrackPose {
    const d = Math.max(0, Math.min(dist, this.totalLength));
    const n = this.points.length;
    if (n <= 1) {
      return { pos: this.points[0] ?? { x: 0, y: 0 }, tangentDeg: 0, dir8: 'R', phase: 'ring' };
    }

    // 二分查找所在采样段
    let lo = 0;
    let hi = n - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cumDist[mid] <= d) lo = mid;
      else hi = mid - 1;
    }

    const d0 = this.cumDist[lo];
    const d1 = this.cumDist[lo + 1];
    const p0 = this.points[lo];
    const p1 = this.points[lo + 1];
    const t = d1 > d0 ? (d - d0) / (d1 - d0) : 0;
    const pos: Vec2 = {
      x: p0.x + (p1.x - p0.x) * t,
      y: p0.y + (p1.y - p0.y) * t,
    };

    // 使用前后小窗口计算平滑切线，避免 8 方向帧在转角抖动
    const prevIdx = Math.max(0, lo - 2);
    const nextIdx = Math.min(n - 1, lo + 3);
    const pa = this.points[prevIdx];
    const pb = this.points[nextIdx];
    const deg = (Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180) / Math.PI;
    const phase: TrackPose['phase'] =
      d <= this.entryLength ? 'entry' : d <= this.entryLength + this.ringLength ? 'ring' : 'exit';

    return { pos, tangentDeg: deg, dir8: angleDegToDir8(deg), phase };
  }

  getSlotContactDist(slotIndex: number): number {
    return this.laneContactDists[slotIndex] ?? this.entryLength + 1;
  }

  scanContactIntervals(prevDist: number, currDist: number): ContactHit[] {
    if (currDist <= prevDist) return [];
    const span = currDist - prevDist;
    const hits: ContactHit[] = [];
    for (let i = 0; i < this.laneContactDists.length; i++) {
      const cd = this.laneContactDists[i];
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

  /** 返回某点到整个折线道路中心线的最短欧氏距离（用于严格零穿模净距校验） */
  distanceToRoad(p: Vec2): number {
    let bestSq = Infinity;
    for (let i = 0; i < this.points.length; i++) {
      const rp = this.points[i];
      const dx = p.x - rp.x;
      const dy = p.y - rp.y;
      const sq = dx * dx + dy * dy;
      if (sq < bestSq) bestSq = sq;
    }
    return Math.sqrt(bestSq);
  }
}
