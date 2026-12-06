import type { CircularBoardConfig, Dir8, TrackPose, Vec2 } from './types';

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
 * 100% 贴合官方 `track_omega.png` 灰度路面中心线的参数化轨道：
 * - 官方图 (1414×658) 实测：拱心 (697.5, 271.0)，路面中心半径 R_img = 207.0，路宽 W_img = 125.0；
 * - 进场段：从左下斜道中心线 (155, 585) 沿道路切向平滑驶入圆拱左侧 (145°)；
 * - 收集环段：严格沿着圆拱灰色中心线（半径 R）从 145° 顺时针运行 250° 至右弯头 35°，
 *   完整扫过全部马蹄形果蔬内圈槽位（164° -> 270° -> 16°），且全程位于路面正中不穿模；
 * - 离场段：从右弯头 35° 沿右下斜道中心线平顺驶至 (1240, 585)。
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
      // 顺时针 142° -> 180° -> 270° -> 360° -> 398° (= 38°)，跨度 256°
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

      // 按官方 `track_omega.png` 左右下斜引道实测中心点映射进/出控制点
      this.entryStart = toWorld(155, 586);
      this.entryCtrl = toWorld(520, 428);
      this.exitCtrl = toWorld(875, 428);
      this.exitEnd = toWorld(1240, 586);

      this.entryLength = this.approxQuadLen(this.entryStart, this.entryCtrl, this.entryEnd);
      this.ringLength = (this.ringSweepDeg * Math.PI * this.R) / 180;
      this.exitLength = this.approxQuadLen(this.exitStart, this.exitCtrl, this.exitEnd);
    } else {
      // 闭合全环兼容模式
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

    // 预计算每个内圈槽位的精确命中弧长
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
