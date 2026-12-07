import { ParkingJamSource } from '../core/DispatchSource';
import { PolylineTrackPath, TRACK_IMG_RADIUS, TRACK_IMG_ROAD_WIDTH } from '../core/TrackPath';
import type { FruitColor, LevelConfig, Vec2 } from '../core/types';

export interface ValidationReport {
  verdict: 'Valid' | 'InvalidConfig' | 'Unsolvable';
  errors: string[];
  warnings: string[];
  colorBalance: Record<string, { fruits: number; vehicleCapacity: number }>;
}

function pointToSegmentDist(p: Vec2, a: Vec2, b: Vec2): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const wx = p.x - a.x;
  const wy = p.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-6) return Math.hypot(wx, wy);
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  return Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t));
}

/**
 * 关卡加载前双模式校验器（严格 1:1 供需校验 + 轨道零穿模净距 + 停车场无死锁校验）：
 * - 圆形模式：检查环形辐射间距、与灰色轨道外沿保留 >=6px 路肩；
 * - 矩形模式：检查折线路径几何零穿模、无箭头行不得含储备、可见果蔬 + 储备合计与车辆严格 1:1 匹配；
 * - 两模式共检：分色精确“果蔬总颗数 === 车辆总容量”，并模拟停车场剥离确认无死锁！
 */
export class LevelValidator {
  static validate(cfg: LevelConfig): ValidationReport {
    const errors: string[] = [];
    const warnings: string[] = [];
    const colorBalance: Record<string, { fruits: number; vehicleCapacity: number }> = {};

    if (cfg.boardMode === 'rect') {
      const rb = cfg.rectBoard;
      if (!rb) {
        errors.push('rectBoard 未配置');
      } else {
        if (rb.roadStartCols.length !== rb.rows) {
          errors.push(`roadStartCols 长度 (${rb.roadStartCols.length}) 与 rows (${rb.rows}) 不一致`);
        }
        if (!cfg.initialRectLanes || cfg.initialRectLanes.length !== rb.lanes.length) {
          errors.push('initialRectLanes 与 rectBoard.lanes 数量不一致');
        }
        if (!cfg.initialRectReserves || cfg.initialRectReserves.length !== rb.lanes.length) {
          errors.push('initialRectReserves 与 rectBoard.lanes 数量不一致');
        }

        const track = new PolylineTrackPath(rb);
        const pts = track.getCenterlinePoints();
        const halfRoad = rb.roadWidth / 2;
        const halfTile = rb.tileSize / 2;

        // 校验每条水平队列格数、左右几何边界与零穿模净距
        const rowLaneTotals = new Array<number>(rb.rows).fill(0);
        for (let li = 0; li < rb.lanes.length; li++) {
          const lane = rb.lanes[li];
          const rc = rb.roadStartCols[lane.row];
          if (lane.side === 'left' && lane.cells !== rc) {
            errors.push(`lane[${li}] 左侧格数 (${lane.cells}) 与道路起始列 (${rc}) 不一致`);
          }
          const expectRight = rb.cols - (rc + rb.roadSpanCols);
          if (lane.side === 'right' && lane.cells !== expectRight) {
            errors.push(`lane[${li}] 右侧格数 (${lane.cells}) 与右侧余列 (${expectRight}) 不一致`);
          }
          rowLaneTotals[lane.row] += lane.cells;

          const resQueue = cfg.initialRectReserves?.[li] ?? [];
          if (!lane.hasSpawner && resQueue.length > 0) {
            errors.push(`lane[${li}] 无箭头补充入口，但 initialRectReserves 非空`);
          }

          for (let d = 0; d < lane.cells; d++) {
            const col = lane.side === 'left' ? rc - 1 - d : rc + rb.roadSpanCols + d;
            const cx = rb.originX + (col + 0.5) * rb.cellSize;
            const cy = rb.originY + (lane.row + 0.5) * rb.cellSize;
            const corners: Vec2[] = [
              { x: cx - halfTile, y: cy - halfTile },
              { x: cx + halfTile, y: cy - halfTile },
              { x: cx - halfTile, y: cy + halfTile },
              { x: cx + halfTile, y: cy + halfTile },
            ];
            for (const cPt of corners) {
              let minD = Infinity;
              for (let pi = 0; pi < pts.length - 1; pi++) {
                const segD = pointToSegmentDist(cPt, pts[pi], pts[pi + 1]);
                if (segD < minD) minD = segD;
              }
              if (minD < halfRoad - 0.5) {
                errors.push(
                  `矩形 lane[${li}] depth=${d} 角点距离公路中心仅 ${minD.toFixed(1)}px (< 半路宽 ${halfRoad}px)，存在穿模`
                );
                break;
              }
            }
          }
        }

        for (let r = 0; r < rb.rows; r++) {
          if (rowLaneTotals[r] !== rb.cols - rb.roadSpanCols) {
            errors.push(`矩形第 ${r} 行左右队列总格数之和不等于 cols - roadSpanCols`);
          }
        }

        // 统计可见果蔬 + 箭头储备池全部分色颗数
        if (cfg.initialRectLanes) {
          for (const laneRow of cfg.initialRectLanes) {
            for (const c of laneRow) {
              if (!c) continue;
              if (!colorBalance[c]) colorBalance[c] = { fruits: 0, vehicleCapacity: 0 };
              colorBalance[c].fruits++;
            }
          }
        }
        if (cfg.initialRectReserves) {
          for (const q of cfg.initialRectReserves) {
            for (const c of q) {
              if (!colorBalance[c]) colorBalance[c] = { fruits: 0, vehicleCapacity: 0 };
              colorBalance[c].fruits++;
            }
          }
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
          if (!col) continue;
          if (!colorBalance[col]) colorBalance[col] = { fruits: 0, vehicleCapacity: 0 };
          colorBalance[col].fruits++;
        }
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

    // 严格 1:1 分色精确相等检查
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
