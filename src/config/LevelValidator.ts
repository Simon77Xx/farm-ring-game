import { ParkingJamSource } from '../core/DispatchSource';
import { PolylineTrackPath, TRACK_IMG_RADIUS, TRACK_IMG_ROAD_WIDTH } from '../core/TrackPath';
import type { FruitColor, LevelConfig } from '../core/types';

export interface ValidationReport {
  verdict: 'Valid' | 'InvalidConfig' | 'Unsolvable';
  errors: string[];
  warnings: string[];
  colorBalance: Record<string, { fruits: number; vehicleCapacity: number }>;
  parkingOccupancyRatio: number;
}

/**
 * 关卡加载前双层校验器（支持圆形含外圈储备 & 矩形三弯多层不同色栈）：
 * - 第一层：检查几何间距、轨道零穿模净距、停车场无越界无重叠；
 * - 第二层：分色精确校验“场上全层果蔬 + 全部储备 === 车辆总运力”（严格 1:1），并验证停车场无死锁。
 */
export class LevelValidator {
  static validate(cfg: LevelConfig): ValidationReport {
    const errors: string[] = [];
    const warnings: string[] = [];
    const colorBalance: Record<string, { fruits: number; vehicleCapacity: number }> = {};
    const mode = cfg.mode ?? 'circular';

    const addFruit = (col: FruitColor) => {
      if (!colorBalance[col]) colorBalance[col] = { fruits: 0, vehicleCapacity: 0 };
      colorBalance[col].fruits++;
    };

    if (mode === 'rect') {
      const rb = cfg.rectBoard;
      const stacksData = cfg.initialRectStacks;
      const poolsData = cfg.rectSpawnerPools ?? [];
      if (!rb || !stacksData) {
        errors.push('矩形模式缺少 rectBoard 或 initialRectStacks 配置');
      } else {
        if (rb.lanes.length !== stacksData.length) {
          errors.push(`rectBoard.lanes(${rb.lanes.length}) 与 initialRectStacks(${stacksData.length}) 长度不一致`);
        }
        const poly = new PolylineTrackPath(rb);
        const minSafeCenterDist = rb.roadWidth / 2 + rb.tileSize / 2 + 2;
        for (let li = 0; li < rb.lanes.length; li++) {
          const lane = rb.lanes[li];
          const laneStacks = stacksData[li] ?? [];
          for (let d = 0; d < lane.visibleDepth; d++) {
            const cx = lane.frontPos.x - lane.pushDirX * d * rb.stepX;
            const cy = lane.frontPos.y;
            const dist = poly.distanceToRoad({ x: cx, y: cy });
            if (dist < minSafeCenterDist) {
              errors.push(
                `矩形通道 ${li} 深度 ${d} (${cx.toFixed(1)},${cy.toFixed(1)}) 距道路中心仅 ${dist.toFixed(1)}px < ${minSafeCenterDist.toFixed(1)}px，存在压线风险`
              );
            }
            const st = laneStacks[d] ?? [];
            for (const col of st) addFruit(col);
          }
          const pool = poolsData[li] ?? [];
          if (pool.length > 0 && !lane.hasSpawner) {
            errors.push(`矩形通道 ${li} 未启用入口箭头，却配置了 ${pool.length} 颗候选池储备`);
          }
          for (const col of pool) addFruit(col);
        }
      }
    } else {
      const { board } = cfg;
      if (board.ringRadii.length !== cfg.initialRings.length) {
        errors.push('ringRadii 长度与 initialRings 不一致');
      }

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
            ? (r * ((board.arcSpanDeg! * Math.PI) / 180)) / (board.tilesPerRing - 1)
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
          if (col) addFruit(col);
        }
      }
      for (const pool of cfg.circularOuterPools ?? []) {
        for (const col of pool) addFruit(col);
      }
    }

    let nextId = 1;
    let source: ParkingJamSource | null = null;
    let occupiedCells = 0;
    const totalGridCells = Math.max(1, cfg.parkingGrid.rows * cfg.parkingGrid.cols);
    try {
      source = new ParkingJamSource(cfg.parkingGrid, cfg.vehicleSpecs, () => nextId++);
      for (const car of cfg.parkingGrid.cars) {
        const spec = cfg.vehicleSpecs[car.size];
        occupiedCells += spec.footprint;
        if (!colorBalance[car.color]) colorBalance[car.color] = { fruits: 0, vehicleCapacity: 0 };
        colorBalance[car.color].vehicleCapacity += spec.capacity;
      }
    } catch (e) {
      errors.push(`停车场配置非法: ${(e as Error).message}`);
    }

    const parkingOccupancyRatio = occupiedCells / totalGridCells;

    if (errors.length > 0) {
      return { verdict: 'InvalidConfig', errors, warnings, colorBalance, parkingOccupancyRatio };
    }

    for (const [color, stat] of Object.entries(colorBalance)) {
      if (stat.vehicleCapacity !== stat.fruits) {
        errors.push(
          `颜色 ${color as FruitColor} 未达到严格 1:1 匹配：水果 ${stat.fruits} 颗 !== 车辆总容量 ${stat.vehicleCapacity}`
        );
      }
    }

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
      parkingOccupancyRatio,
    };
  }
}
