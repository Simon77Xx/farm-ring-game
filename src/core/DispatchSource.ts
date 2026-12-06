import type {
  Dir8,
  FruitColor,
  GridDir,
  ParkingGridConfig,
  Vec2,
  VehicleColor,
  VehicleId,
  VehicleSize,
  VehicleSpecConfig,
} from './types';

export interface DispatchCheckResult {
  ok: boolean;
  blockerId: VehicleId | null;
  dir: GridDir;
  /** 沿直线驶出路径（从当前中心到边界出口点） */
  exitPoint: Vec2;
}

export interface GridCell {
  row: number;
  col: number;
}

export interface ParkingLotCar {
  vehicleId: VehicleId;
  color: VehicleColor;
  size: VehicleSize;
  dir: GridDir;
  /** 车头所在格 */
  headRow: number;
  headCol: number;
  /** 车身占用的全部网格坐标（含车头与向后延伸足迹） */
  footprint: GridCell[];
  /** 是否已被预约出库（车尾尚未离开网格，仍占格避免冲突预约） */
  reservedExiting: boolean;
}

export interface IDispatchSource {
  readonly mode: 'ParkingJam' | 'ColumnQueue';
  readonly rows: number;
  readonly cols: number;
  listCars(): ParkingLotCar[];
  getCar(vehicleId: VehicleId): ParkingLotCar | null;
  /** 步骤 1：检查沿朝向直线出口通路（无阻挡且未被重复预约） */
  checkClearPath(vehicleId: VehicleId, worldRect: { x: number; y: number; w: number; h: number }): DispatchCheckResult;
  /** 步骤 2：预约出库（锁住车辆状态，此时仍保留占格直到车尾清场） */
  reserveExit(vehicleId: VehicleId): boolean;
  /** 步骤 3：车尾清场完成交接，正式从待选网格移除占格 */
  commitTailCleared(vehicleId: VehicleId): boolean;
  /** 步骤 4（异常路径）：交接前失败回滚，撤销出库预约恢复原位 */
  rollbackExit(vehicleId: VehicleId): boolean;
  /** 统计当前可直接无阻挡出库的车辆数 */
  countDispatchable(): number;
  /** 洗色道具：重排场上所有未出库车辆的颜色分布（保颜色集合守恒） */
  shuffleColors(rng: () => number, priorityColors?: FruitColor[]): Map<VehicleId, VehicleColor>;
  /** 计算网格内某辆车的渲染中心与尺寸 */
  getCarWorldCenter(car: ParkingLotCar, rect: { x: number; y: number; w: number; h: number }): Vec2;
  serialize(): unknown;
  restore(data: unknown): void;
}

export function gridDirToDir8(d: GridDir): Dir8 {
  return d;
}

function dirDelta(d: GridDir): { dr: number; dc: number } {
  switch (d) {
    case 'U': return { dr: -1, dc: 0 };
    case 'D': return { dr: 1, dc: 0 };
    case 'L': return { dr: 0, dc: -1 };
    case 'R': return { dr: 0, dc: 1 };
  }
}

/**
 * 停车场带箭头挪车源（完整足迹占格与预约清场交接协议）：
 * - 完整建模 2D 网格、大/中/小车真实占格足迹、朝向与射线阻挡检测；
 * - 严格执行“检查通路 → 预留道路/候车名额 → 预约出库(持续占格) → 车尾清场 → 完成交接 / 异常回滚”协议。
 */
export class ParkingJamSource implements IDispatchSource {
  readonly mode = 'ParkingJam' as const;
  readonly rows: number;
  readonly cols: number;
  private cars = new Map<VehicleId, ParkingLotCar>();
  private grid: (VehicleId | null)[][];

  constructor(
    cfg: ParkingGridConfig,
    specs: VehicleSpecConfig,
    allocateVehicle: (color: VehicleColor, size: VehicleSize, dir: GridDir) => VehicleId
  ) {
    this.rows = cfg.rows;
    this.cols = cfg.cols;
    this.grid = Array.from({ length: this.rows }, () => Array(this.cols).fill(null));

    for (const c of cfg.cars) {
      const fpLen = specs[c.size].footprint;
      const { dr, dc } = dirDelta(c.dir);
      const footprint: GridCell[] = [];
      for (let step = 0; step < fpLen; step++) {
        // 车头在 (row, col)，车身沿朝向反方向延伸
        const r = c.row - dr * step;
        const col = c.col - dc * step;
        if (r < 0 || r >= this.rows || col < 0 || col >= this.cols) {
          throw new Error(`Parking car out of bounds at (${r},${col})`);
        }
        if (this.grid[r][col] !== null) {
          throw new Error(`Parking grid cell overlap at (${r},${col})`);
        }
        footprint.push({ row: r, col });
      }
      const vid = allocateVehicle(c.color, c.size, c.dir);
      for (const cell of footprint) {
        this.grid[cell.row][cell.col] = vid;
      }
      this.cars.set(vid, {
        vehicleId: vid,
        color: c.color,
        size: c.size,
        dir: c.dir,
        headRow: c.row,
        headCol: c.col,
        footprint,
        reservedExiting: false,
      });
    }
  }

  listCars(): ParkingLotCar[] {
    return Array.from(this.cars.values());
  }

  getCar(vehicleId: VehicleId): ParkingLotCar | null {
    return this.cars.get(vehicleId) ?? null;
  }

  getCarWorldCenter(car: ParkingLotCar, rect: { x: number; y: number; w: number; h: number }): Vec2 {
    const cw = rect.w / this.cols;
    const ch = rect.h / this.rows;
    let sumR = 0;
    let sumC = 0;
    for (const cell of car.footprint) {
      sumR += cell.row;
      sumC += cell.col;
    }
    const avgR = sumR / car.footprint.length;
    const avgC = sumC / car.footprint.length;
    return {
      x: rect.x + (avgC + 0.5) * cw,
      y: rect.y + (avgR + 0.5) * ch,
    };
  }

  checkClearPath(
    vehicleId: VehicleId,
    worldRect: { x: number; y: number; w: number; h: number }
  ): DispatchCheckResult {
    const car = this.cars.get(vehicleId);
    if (!car || car.reservedExiting) {
      return { ok: false, blockerId: null, dir: car?.dir ?? 'U', exitPoint: { x: worldRect.x, y: worldRect.y } };
    }
    const { dr, dc } = dirDelta(car.dir);
    let r = car.headRow + dr;
    let c = car.headCol + dc;
    while (r >= 0 && r < this.rows && c >= 0 && c < this.cols) {
      const occ = this.grid[r][c];
      if (occ !== null && occ !== vehicleId) {
        return {
          ok: false,
          blockerId: occ,
          dir: car.dir,
          exitPoint: this.getCarWorldCenter(car, worldRect),
        };
      }
      r += dr;
      c += dc;
    }
    // 计算驶出网格边界外侧的目标交接点
    const center = this.getCarWorldCenter(car, worldRect);
    const margin = 28;
    const exitPoint: Vec2 = {
      x: dc === -1 ? worldRect.x - margin : dc === 1 ? worldRect.x + worldRect.w + margin : center.x,
      y: dr === -1 ? worldRect.y - margin : dr === 1 ? worldRect.y + worldRect.h + margin : center.y,
    };
    return { ok: true, blockerId: null, dir: car.dir, exitPoint };
  }

  reserveExit(vehicleId: VehicleId): boolean {
    const car = this.cars.get(vehicleId);
    if (!car || car.reservedExiting) return false;
    car.reservedExiting = true;
    return true;
  }

  commitTailCleared(vehicleId: VehicleId): boolean {
    const car = this.cars.get(vehicleId);
    if (!car || !car.reservedExiting) return false;
    for (const cell of car.footprint) {
      if (this.grid[cell.row][cell.col] === vehicleId) {
        this.grid[cell.row][cell.col] = null;
      }
    }
    this.cars.delete(vehicleId);
    return true;
  }

  rollbackExit(vehicleId: VehicleId): boolean {
    const car = this.cars.get(vehicleId);
    if (!car || !car.reservedExiting) return false;
    car.reservedExiting = false;
    return true;
  }

  countDispatchable(): number {
    const dummyRect = { x: 0, y: 0, w: this.cols * 50, h: this.rows * 50 };
    let cnt = 0;
    for (const car of this.cars.values()) {
      if (!car.reservedExiting && this.checkClearPath(car.vehicleId, dummyRect).ok) {
        cnt++;
      }
    }
    return cnt;
  }

  shuffleColors(rng: () => number, priorityColors?: FruitColor[]): Map<VehicleId, VehicleColor> {
    const active = Array.from(this.cars.values()).filter((c) => !c.reservedExiting && c.color !== 'rainbow');
    const updated = new Map<VehicleId, VehicleColor>();
    if (active.length <= 1) return updated;

    const pool = active.map((c) => c.color);
    // Fisher-Yates 洗牌
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    // 尽量把匹配当前最内圈的颜色换到当前无阻挡可出库的车辆上，提升道具实用爽感
    if (priorityColors && priorityColors.length > 0) {
      const dummyRect = { x: 0, y: 0, w: this.cols * 50, h: this.rows * 50 };
      const freeCars = active.filter((c) => this.checkClearPath(c.vehicleId, dummyRect).ok);
      const blockedCars = active.filter((c) => !this.checkClearPath(c.vehicleId, dummyRect).ok);
      const prioSet = new Set<VehicleColor>(priorityColors);
      pool.sort((a, b) => (prioSet.has(b) ? 1 : 0) - (prioSet.has(a) ? 1 : 0));
      const ordered = [...freeCars, ...blockedCars];
      ordered.forEach((car, idx) => {
        car.color = pool[idx];
        updated.set(car.vehicleId, car.color);
      });
      return updated;
    }

    active.forEach((car, idx) => {
      car.color = pool[idx];
      updated.set(car.vehicleId, car.color);
    });
    return updated;
  }

  serialize(): { rows: number; cols: number; cars: ParkingLotCar[] } {
    return {
      rows: this.rows,
      cols: this.cols,
      cars: Array.from(this.cars.values()).map((c) => ({
        ...c,
        footprint: c.footprint.map((f) => ({ ...f })),
      })),
    };
  }

  restore(data: unknown): void {
    const d = data as { cars: ParkingLotCar[] };
    this.cars.clear();
    this.grid = Array.from({ length: this.rows }, () => Array(this.cols).fill(null));
    for (const c of d.cars) {
      const clone: ParkingLotCar = {
        ...c,
        footprint: c.footprint.map((f) => ({ ...f })),
      };
      this.cars.set(clone.vehicleId, clone);
      for (const cell of clone.footprint) {
        this.grid[cell.row][cell.col] = clone.vehicleId;
      }
    }
  }
}

/**
 * 3 列队列发车源（保留作为 IDispatchSource 第二策略实现，证明上下区域可独立热切换复用）
 */
export class ColumnQueueSource implements IDispatchSource {
  readonly mode = 'ColumnQueue' as const;
  readonly rows = 3;
  readonly cols: number;
  private queues: ParkingLotCar[][];

  constructor(
    columnQueues: { color: VehicleColor; size: VehicleSize }[][],
    allocateVehicle: (color: VehicleColor, size: VehicleSize, dir: GridDir) => VehicleId
  ) {
    this.cols = columnQueues.length;
    this.queues = columnQueues.map((colList, colIdx) =>
      colList.map((item, rowIdx) => {
        const vid = allocateVehicle(item.color, item.size, 'U');
        return {
          vehicleId: vid,
          color: item.color,
          size: item.size,
          dir: 'U' as GridDir,
          headRow: rowIdx,
          headCol: colIdx,
          footprint: [{ row: rowIdx, col: colIdx }],
          reservedExiting: false,
        };
      })
    );
  }

  listCars(): ParkingLotCar[] {
    const out: ParkingLotCar[] = [];
    for (let c = 0; c < this.queues.length; c++) {
      this.queues[c].slice(0, 3).forEach((car, r) => {
        car.headRow = r;
        car.headCol = c;
        car.footprint = [{ row: r, col: c }];
        out.push(car);
      });
    }
    return out;
  }

  getCar(vehicleId: VehicleId): ParkingLotCar | null {
    for (const q of this.queues) {
      const found = q.find((c) => c.vehicleId === vehicleId);
      if (found) return found;
    }
    return null;
  }

  getCarWorldCenter(car: ParkingLotCar, rect: { x: number; y: number; w: number; h: number }): Vec2 {
    const cw = rect.w / this.cols;
    const ch = rect.h / this.rows;
    return {
      x: rect.x + (car.headCol + 0.5) * cw,
      y: rect.y + (car.headRow + 0.5) * ch,
    };
  }

  checkClearPath(
    vehicleId: VehicleId,
    worldRect: { x: number; y: number; w: number; h: number }
  ): DispatchCheckResult {
    for (const q of this.queues) {
      const idx = q.findIndex((c) => c.vehicleId === vehicleId);
      if (idx < 0) continue;
      const car = q[idx];
      if (idx === 0 && !car.reservedExiting) {
        const center = this.getCarWorldCenter(car, worldRect);
        return { ok: true, blockerId: null, dir: 'U', exitPoint: { x: center.x, y: worldRect.y - 24 } };
      }
      return {
        ok: false,
        blockerId: idx > 0 ? q[idx - 1].vehicleId : null,
        dir: 'U',
        exitPoint: this.getCarWorldCenter(car, worldRect),
      };
    }
    return { ok: false, blockerId: null, dir: 'U', exitPoint: { x: worldRect.x, y: worldRect.y } };
  }

  reserveExit(vehicleId: VehicleId): boolean {
    for (const q of this.queues) {
      if (q[0]?.vehicleId === vehicleId && !q[0].reservedExiting) {
        q[0].reservedExiting = true;
        return true;
      }
    }
    return false;
  }

  commitTailCleared(vehicleId: VehicleId): boolean {
    for (const q of this.queues) {
      if (q[0]?.vehicleId === vehicleId && q[0].reservedExiting) {
        q.shift();
        return true;
      }
    }
    return false;
  }

  rollbackExit(vehicleId: VehicleId): boolean {
    for (const q of this.queues) {
      if (q[0]?.vehicleId === vehicleId && q[0].reservedExiting) {
        q[0].reservedExiting = false;
        return true;
      }
    }
    return false;
  }

  countDispatchable(): number {
    let n = 0;
    for (const q of this.queues) if (q.length > 0 && !q[0].reservedExiting) n++;
    return n;
  }

  shuffleColors(rng: () => number): Map<VehicleId, VehicleColor> {
    const all = this.queues.flat().filter((c) => !c.reservedExiting && c.color !== 'rainbow');
    const pool = all.map((c) => c.color);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const map = new Map<VehicleId, VehicleColor>();
    all.forEach((c, idx) => {
      c.color = pool[idx];
      map.set(c.vehicleId, c.color);
    });
    return map;
  }

  serialize(): unknown {
    return this.queues.map((q) => q.map((c) => ({ ...c, footprint: c.footprint.map((f) => ({ ...f })) })));
  }

  restore(data: unknown): void {
    this.queues = (data as ParkingLotCar[][]).map((q) =>
      q.map((c) => ({ ...c, footprint: c.footprint.map((f) => ({ ...f })) }))
    );
  }
}
