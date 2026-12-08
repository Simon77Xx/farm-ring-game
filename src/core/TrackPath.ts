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

export function buildRoundedPolylinePoints(
  waypoints: Vec2[],
  cornerRadius: number,
  arcSteps = 12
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

  const pushLine = (a: Vec2, b: Vec2, stepPx = 5) => {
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

    const dot = lenIn > 1e-4 && lenOut > 1e-4 ? (vIn.x * vOut.x + vIn.y * vOut.y) / (lenIn * lenOut) : 1;
    const r = dot > 0.992 ? 0 : Math.min(cornerRadius, lenIn * 0.44, lenOut * 0.44);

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
 * 矩形三处 90° 拐弯 3 竖道蛇形参数化轨道：
 * - 左下隧道进场 -> 拐弯1(上行竖道1) -> 拐弯2(顶部U弯下行竖道2) -> 拐弯3(底部U弯上行竖道3) -> 右上隧道离场；
 * - 每条通道按其所属竖直道路 corridorWaypointRanges 精准匹配最近接触弧长，绝不串道误收集。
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
  readonly waypointDist: number[];
  private readonly laneContactDists: number[];

  constructor(cfg: RectBoardConfig) {
    const built = buildRoundedPolylinePoints(cfg.roadWaypoints, cfg.cornerRadius, 12);
    this.points = built.points;
    this.cumDist = built.cumDist;
    this.waypointDist = built.waypointDist;
    this.totalLength = built.cumDist[built.cumDist.length - 1] ?? 1;

    const sIdx = Math.max(0, Math.min(cfg.roadWaypoints.length - 1, cfg.collectStartWaypointIndex));
    const eIdx = Math.max(sIdx, Math.min(cfg.roadWaypoints.length - 1, cfg.collectEndWaypointIndex));
    this.entryLength = built.waypointDist[sIdx] ?? 0;
    const collectEnd = built.waypointDist[eIdx] ?? this.totalLength;
    this.ringLength = Math.max(1, collectEnd - this.entryLength);
    this.exitLength = Math.max(0, this.totalLength - collectEnd);

    this.laneContactDists = cfg.lanes.map((lane) => {
      const range = cfg.corridorWaypointRanges[lane.roadCorridorIndex];
      const minD = range ? built.waypointDist[range[0]] : this.entryLength;
      const maxD = range ? built.waypointDist[range[1]] : collectEnd;

      let bestDist = (minD + maxD) / 2;
      let bestSq = Infinity;
      for (let i = 0; i < this.points.length; i++) {
        const d = this.cumDist[i];
        if (d < minD || d > maxD) continue;
        const p = this.points[i];
        const dx = p.x - lane.frontPos.x;
        const dy = p.y - lane.frontPos.y;
        const sq = dx * dx + dy * dy;
        if (sq < bestSq) {
          bestSq = sq;
          bestDist = d;
        }
      }
      return Math.max(this.entryLength + 0.5, Math.min(collectEnd - 0.5, bestDist));
    });
  }

  sample(dist: number): TrackPose {
    const d = Math.max(0, Math.min(dist, this.totalLength));
    const n = this.points.length;
    if (n <= 1) {
      return { pos: this.points[0] ?? { x: 0, y: 0 }, tangentDeg: 0, dir8: 'R', phase: 'ring' };
    }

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
