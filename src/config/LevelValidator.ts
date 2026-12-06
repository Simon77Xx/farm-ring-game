import { ParkingJamSource } from '../core/DispatchSource';
import type { FruitColor, LevelConfig } from '../core/types';

export interface ValidationReport {
  verdict: 'Valid' | 'InvalidConfig' | 'Unsolvable';
  errors: string[];
  warnings: string[];
  colorBalance: Record<string, { fruits: number; vehicleCapacity: number }>;
}

/**
 * 关卡加载前双层校验器（静态几何与拓扑完整性校验）：
 * - 第一层：验证同心环半径、方块切向不重叠、停车场网格无越界无重叠；
 * - 第二层：按每种颜色分别核对“果蔬需求量 <= 车辆总运力”供需守恒，并验证停车场是否存在无死锁全清序列！
 */
export class LevelValidator {
  static validate(cfg: LevelConfig): ValidationReport {
    const errors: string[] = [];
    const warnings: string[] = [];
    const colorBalance: Record<string, { fruits: number; vehicleCapacity: number }> = {};

    // 1. 环形几何校验
    const { board } = cfg;
    if (board.ringRadii.length !== cfg.initialRings.length) {
      errors.push('ringRadii 长度与 initialRings 不一致');
    }
    for (let k = 0; k < board.ringRadii.length; k++) {
      const r = board.ringRadii[k];
      const sz = board.ringTileSizes[k];
      const chord = 2 * r * Math.sin(Math.PI / board.tilesPerRing);
      if (chord < sz * 0.95) {
        warnings.push(`第 ${k} 环弦长 ${chord.toFixed(1)} 偏紧（方块 ${sz}）`);
      }
      if (k > 0 && r - board.ringRadii[k - 1] < (sz + board.ringTileSizes[k - 1]) * 0.48) {
        errors.push(`第 ${k - 1} 与 ${k} 环径向间距不足，存在跨环重叠`);
      }
    }

    // 2. 分色统计果蔬需求
    for (const row of cfg.initialRings) {
      for (const col of row) {
        if (!col) continue;
        if (!colorBalance[col]) colorBalance[col] = { fruits: 0, vehicleCapacity: 0 };
        colorBalance[col].fruits++;
      }
    }

    // 3. 停车场网格合法性与全清无死锁拓扑模拟
    let nextId = 1;
    let source: ParkingJamSource | null = null;
    try {
      source = new ParkingJamSource(cfg.parkingGrid, cfg.vehicleSpecs, () => nextId++);
      for (const car of cfg.parkingGrid.cars) {
        const cap = cfg.vehicleSpecs[car.size].capacity;
        if (car.color !== 'rainbow') {
          if (!colorBalance[car.color]) colorBalance[car.color] = { fruits: 0, vehicleCapacity: 0 };
          colorBalance[car.color].vehicleCapacity += cap;
        }
      }
    } catch (e) {
      errors.push(`停车场配置非法: ${(e as Error).message}`);
    }

    if (errors.length > 0) {
      return { verdict: 'InvalidConfig', errors, warnings, colorBalance };
    }

    // 4. 分色供需守恒检查（防止总量够但单色缺车）
    for (const [color, stat] of Object.entries(colorBalance)) {
      if (stat.vehicleCapacity < stat.fruits) {
        errors.push(
          `颜色 ${color as FruitColor} 供需缺口：水果 ${stat.fruits} 颗 > 车辆总容量 ${stat.vehicleCapacity}`
        );
      }
    }

    // 5. 停车场无死锁模拟：贪心不断驶出无阻挡车辆，验证是否能清空全部车辆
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
