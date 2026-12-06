import { ParkingJamSource } from '../core/DispatchSource';
import { TRACK_IMG_RADIUS, TRACK_IMG_ROAD_WIDTH } from '../core/TrackPath';
import type { FruitColor, LevelConfig } from '../core/types';

export interface ValidationReport {
  verdict: 'Valid' | 'InvalidConfig' | 'Unsolvable';
  errors: string[];
  warnings: string[];
  colorBalance: Record<string, { fruits: number; vehicleCapacity: number }>;
}

/**
 * 关卡加载前双层校验器（严格 1:1 供需校验 + 轨道零穿模净距 + 停车场无死锁校验）：
 * - 第一层：检查环形辐射间距、与灰色轨道外沿至少保留 8px 安全路肩、停车场无越界无重叠；
 * - 第二层：分色精确校验“果蔬总颗数 === 车辆总容量”（杜绝多车或多果），并验证停车场全清无死锁！
 */
export class LevelValidator {
  static validate(cfg: LevelConfig): ValidationReport {
    const errors: string[] = [];
    const warnings: string[] = [];
    const colorBalance: Record<string, { fruits: number; vehicleCapacity: number }> = {};

    const { board } = cfg;
    if (board.ringRadii.length !== cfg.initialRings.length) {
      errors.push('ringRadii 长度与 initialRings 不一致');
    }

    // 计算当前道路外沿半径（确保最内圈水果不压线）
    const scale = board.trackRadius / TRACK_IMG_RADIUS;
    const roadHalfWidth = (TRACK_IMG_ROAD_WIDTH * scale) / 2;
    const roadOuterRadius = board.trackRadius + roadHalfWidth;
    if (board.ringRadii.length > 0) {
      const innerFruitInnerEdge = board.ringRadii[0] - board.ringTileSizes[0] * 0.55;
      if (innerFruitInnerEdge < roadOuterRadius + 6) {
        errors.push(
          `第 0 环内边缘(${innerFruitInnerEdge.toFixed(1)})过于贴近道路外缘(${roadOuterRadius.toFixed(1)})，存在视觉重叠风险`
        );
      }
    }

    const isOpenArc =
      typeof board.arcStartDeg === 'number' &&
      typeof board.arcSpanDeg === 'number' &&
      board.arcSpanDeg > 0 &&
      board.arcSpanDeg < 359;

    for (let k = 0; k < board.ringRadii.length; k++) {
      const r = board.ringRadii[k];
      const sz = board.ringTileSizes[k];
      const chord = isOpenArc
        ? board.tilesPerRing > 1
          ? r * ((board.arcSpanDeg! * Math.PI) / 180) / (board.tilesPerRing - 1)
          : r
        : 2 * r * Math.sin(Math.PI / board.tilesPerRing);
      if (chord < sz * 0.72) {
        warnings.push(`第 ${k} 环弦长 ${chord.toFixed(1)} 偏紧（方块 ${sz}）`);
      }
      if (k > 0 && r - board.ringRadii[k - 1] < (sz + board.ringTileSizes[k - 1]) * 0.48) {
        errors.push(`第 ${k - 1} 与 ${k} 环径向间距不足，存在跨环重叠`);
      }
    }

    for (const row of cfg.initialRings) {
      for (const col of row) {
        if (!col) continue;
        if (!colorBalance[col]) colorBalance[col] = { fruits: 0, vehicleCapacity: 0 };
        colorBalance[col].fruits++;
      }
    }

    let nextId = 1;
    let source: ParkingJamSource | null = null;
    try {
      source = new ParkingJamSource(cfg.parkingGrid, cfg.vehicleSpecs, () => nextId++);
      for (const car of cfg.parkingGrid.cars) {
        const cap = cfg.vehicleSpecs[car.size].capacity;
        if (!colorBalance[car.color]) colorBalance[car.color] = { fruits: 0, vehicleCapacity: 0 };
        colorBalance[car.color].vehicleCapacity += cap;
      }
    } catch (e) {
      errors.push(`停车场配置非法: ${(e as Error).message}`);
    }

    if (errors.length > 0) {
      return { verdict: 'InvalidConfig', errors, warnings, colorBalance };
    }

    // 严格 1:1 分色精确相等检查！
    for (const [color, stat] of Object.entries(colorBalance)) {
      if (stat.vehicleCapacity !== stat.fruits) {
        errors.push(
          `颜色 ${color as FruitColor} 未达到严格 1:1 匹配：水果 ${stat.fruits} 颗 !== 车辆总容量 ${stat.vehicleCapacity}`
        );
      }
    }

    // 停车场无死锁模拟
    if (source) {
      const dummyRect = { x: 0, y: 0, w: source.cols * 50, h: source.rows * 50 };
      let progress = true;
      while (progress && source.listCars().length > 0) {
        progress = false;
        for (const car of source.listCars()) {
          if (source.checkClearPath(car.vehicleId, dummyRect).ok) {
            source.reserveExit(car.vehicleId);
            source.commitTailCleared(car.vehicleId);
            progress = true;
            break;
          }
        }
      }
      if (source.listCars().length > 0) {
        errors.push(`停车场存在互锁死环，剩余 ${source.listCars().length} 辆车无法驶出`);
      }
    }

    return {
      verdict: errors.length > 0 ? 'Unsolvable' : 'Valid',
      errors,
      warnings,
      colorBalance,
    };
  }
}
