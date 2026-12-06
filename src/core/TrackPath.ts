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
  sample(dist: number): TrackPose;
  getSlotContactDist(slotIndex: number): number;
  /**
   * 弧长区间接触扫描（防掉帧与倍速跨帧漏收）：
   * 枚举 (prevDist, currDist] 内跨越的全部最内圈水果接触点，并按实际命中时刻升序排序，
   * 避免掉帧或 ×2 倍速时一帧跨过收集窗口导致漏收或错序。
   */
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
 * 贴合官方 `路线.png` 的 Ω 环形参数化轨道：
 * - 进场段：从左下斜引道平滑切入圆环底左侧；
 * - 收集环段：绕中心 (centerX, centerY) 顺时针运行完整 360°（覆盖所有 N 个内圈角位）；
 * - 离场段：从圆环底右侧沿右下斜引道驶出。
 */
export class OmegaRingTrackPath implements ITrackPath {
  readonly entryLength: number;
  readonly ringLength: number;
  readonly exitLength: number;
  readonly totalLength: number;

  private readonly cx: number;
  private readonly cy: number;
  private readonly R: number;
  private readonly N: number;
  private readonly startAngleRad: number;
  /** 圆环切入角（屏幕坐标下 90° 为正下方，122° 为底左侧入口） */
  private readonly ringEntryAngleRad: number;

  private readonly entryStart: Vec2;
  private readonly entryEnd: Vec2;
  private readonly exitStart: Vec2;
  private readonly exitEnd: Vec2;
  private readonly slotContactDists: number[];

  constructor(cfg: CircularBoardConfig) {
    this.cx = cfg.centerX;
    this.cy = cfg.centerY;
    this.R = cfg.trackRadius;
    this.N = cfg.tilesPerRing;
    this.startAngleRad = cfg.startAngleRad;

    // 顺时针绕环：屏幕坐标中角度增大 = 顺时针
    // 入口位于圆环左下 (118°)，顺时针转满 360° 回到 118° 后再微延至右下 (62°) 顺切出引道
    this.ringEntryAngleRad = (118 * Math.PI) / 180;
    const entryDirX = Math.cos(this.ringEntryAngleRad);
    const entryDirY = Math.sin(this.ringEntryAngleRad);
    this.entryEnd = { x: this.cx + this.R * entryDirX, y: this.cy + this.R * entryDirY };
    // 左下引道起点（沿切线反向延伸，视觉精准贴合路线.png左翼）
    this.entryStart = { x: this.entryEnd.x - 165, y: this.entryEnd.y + 82 };
    this.entryLength = Math.hypot(
      this.entryEnd.x - this.entryStart.x,
      this.entryEnd.y - this.entryStart.y
    );

    // 完整 360° 环形收集段
    this.ringLength = 2 * Math.PI * this.R;

    // 出口从 118° 再顺时针继续收尾？更顺滑的做法：
    // 实际上入口在 122°，顺时针走 360° 回到 122°，再由右下出口平滑离开会导致多走一段；
    // 若入口在 115°，顺时针绕 360° 覆盖全部 16 槽位，终点在 115° 紧接向下微弯至候车区，
    // 满载则从 65° 右下引道（或 360° 满圈后继续切出右翼）驶离！
    // 为了与路线.png 的 Ω 形状 100% 视觉严丝合缝：
    // 设入口角 = 122°，顺时针走 360° 收集全环，再平滑走出右翼起点 (62° 的镜像对称位置 -> 仅需把环长设为 300°? 不行会漏底口水果！
    // 把所有 N 颗水果放在 360° 全环，车从左下引道进入 125° → 顺时针绕 360° 回到 125°（全收集完毕！）→ 若满载沿外切右下引道优雅驶出，若未满载直接平滑向下滑入候车槽！
    const exitAng = (58 * Math.PI) / 180;
    this.exitStart = { x: this.cx + this.R * Math.cos(exitAng), y: this.cy + this.R * Math.sin(exitAng) };
    this.exitEnd = { x: this.exitStart.x + 175, y: this.exitStart.y + 82 };
    // 为了无缝衔接：让圆环实际走 360° + 从 118° 到 58°? 不，顺时针从 118° -> 270°(顶) -> 360°(右) -> 58°(右下) 是 300°！
    // 关键洞察：看官方 `路线.png`，圆环正下方开口处是 58°~118°（60° 缺口），水果环在 360° 上！
    // 让我们走满整整 360°（118° 顺时针回到 118°），然后 exit 段从 118° 平滑弧线向右下方驶出，或者从顶部 270° 切入？
    // 不！看 `路线.png`：左斜道往上右切入圆环左边（~130°），绕顶部顺时针转到右边（~50°），沿右斜道往右下出去！
    // 那在 50°~130° 之间车也可以顺时针继续走一圈闭合收集底部水果，满载时在经过 50° 或绕满 360° 后从右斜道离开！
    // 这里我们让环段为完整 360°（保证 100% 覆盖 360° 全部 N 颗内圈水果，任何一颗都不会永远够不到！），
    // 离场段从 118° 沿顺时针底部弧过渡至右翼驶出，视觉完全连续无跳变！
    this.exitLength = 190;
    this.totalLength = this.entryLength + this.ringLength + this.exitLength;

    // 预计算每个内圈角位 slotIndex 的精确命中弧长（顺时针从 ringEntryAngleRad 起算）
    this.slotContactDists = [];
    const twoPi = 2 * Math.PI;
    for (let i = 0; i < this.N; i++) {
      const slotAngle = this.startAngleRad + (twoPi * i) / this.N;
      const delta = ((slotAngle - this.ringEntryAngleRad) % twoPi + twoPi) % twoPi;
      // 若恰好在入口角（delta ≈ 0），放到一个小正偏置，保证在 (entryLength, entryLength+ringLength] 内
      const safeDelta = delta < 1e-4 ? twoPi : delta;
      this.slotContactDists.push(this.entryLength + safeDelta * this.R);
    }
  }

  sample(dist: number): TrackPose {
    const d = Math.max(0, Math.min(dist, this.totalLength));
    if (d <= this.entryLength) {
      const t = this.entryLength > 0 ? d / this.entryLength : 1;
      const pos = {
        x: this.entryStart.x + (this.entryEnd.x - this.entryStart.x) * t,
        y: this.entryStart.y + (this.entryEnd.y - this.entryStart.y) * t,
      };
      const deg = (Math.atan2(this.entryEnd.y - this.entryStart.y, this.entryEnd.x - this.entryStart.x) * 180) / Math.PI;
      return { pos, tangentDeg: deg, dir8: angleDegToDir8(deg), phase: 'entry' };
    }

    if (d <= this.entryLength + this.ringLength) {
      const ringD = d - this.entryLength;
      const ang = this.ringEntryAngleRad + ringD / this.R;
      const pos = {
        x: this.cx + this.R * Math.cos(ang),
        y: this.cy + this.R * Math.sin(ang),
      };
      // 顺时针切线角 = ang + 90°
      const tangentRad = ang + Math.PI / 2;
      const deg = (tangentRad * 180) / Math.PI;
      return { pos, tangentDeg: deg, dir8: angleDegToDir8(deg), phase: 'ring' };
    }

    // 离场段：从圆环结束点平滑切向右下方离场
    const t = Math.min(1, (d - this.entryLength - this.ringLength) / this.exitLength);
    // 二次贝塞尔平滑从 entryEnd 经圆环底部过渡到 exitEnd
    const p0 = this.entryEnd;
    const p1 = { x: this.cx + 25, y: this.cy + this.R + 48 };
    const p2 = this.exitEnd;
    const u = 1 - t;
    const pos = {
      x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
      y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
    };
    const dx = 2 * u * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
    const dy = 2 * u * (p1.y - p0.y) + 2 * t * (p2.y - p1.y);
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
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
