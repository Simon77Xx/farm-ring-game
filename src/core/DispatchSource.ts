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
  headRow: number;
  headCol: number;
  footprint: GridCell[];
  reservedExiting: boolean;
}

export interface IDispatchSource {
  readonly mode: 'ParkingJam' | 'ColumnQueue';
  readonly rows: number;
  readonly cols: number;
  listCars(): ParkingLotCar[];
  getCar(vehicleId: VehicleId): ParkingLotCar | null;
  checkClearPath(vehicleId: VehicleId, worldRect: { x: number; y: number; w: number; h: number }): DispatchCheckResult;
  reserveExit(vehicleId: VehicleId): boolean;
  commitTailCleared(vehicleId: VehicleId): boolean;
  rollbackExit(vehicleId: VehicleId): boolean;
  /** VIP 消除专用：无视前方阻挡直接移除车辆占格 */
  forceRemoveCar(vehicleId: VehicleId): boolean;
  countDispatchable(): number;
  /** 刷新道具：同尺寸内重排颜色（严格保持各色总容量 1:1 守恒），优先把匹配内圈颜色换到无阻挡车上 */
  shuffleSameSizeColors(rng: () => number, priorityColors?: FruitColor[]): Map<VehicleId, VehicleColor>;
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
    const center = this.getCarWorldCenter(car, worldRect);
    const margin = 24;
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

  forceRemoveCar(vehicleId: VehicleId): boolean {
    const car = this.cars.get(vehicleId);
    if (!car || car.reservedExiting) return false;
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

  /**
   * 严格 1:1 容量守恒洗色：只在相同 size（S 对 S、M 对 M、L 对 L）内互换颜色！
   * 保证刷新后每种颜色的剩余车辆总容量纹丝不动，同时尽量把匹配内圈颜色换到无阻挡车上。
   */
  shuffleSameSizeColors(rng: () => number, priorityColors?: FruitColor[]): Map<VehicleId, VehicleColor> {
    const updated = new Map<VehicleId, VehicleColor>();
    const dummyRect = { x: 0, y: 0, w: this.cols * 50, h: this.rows * 50 };
    const prioSet = new Set<VehicleColor>(priorityColors ?? []);

    for (const sz of ['S', 'M', 'L'] as const) {
      const group = Array.from(this.cars.values()).filter(
        (c) => !c.reservedExiting && c.size === sz
      );
      if (group.length <= 1) continue;

      const pool = group.map((c) => c.color);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }

      if (prioSet.size > 0) {
        const freeCars = group.filter((c) => this.checkClearPath(c.vehicleId, dummyRect).ok);
        const blockedCars = group.filter((c) => !this.checkClearPath(c.vehicleId, dummyRect).ok);
        pool.sort((a, b) => (prioSet.has(b) ? 1 : 0) - (prioSet.has(a) ? 1 : 0));
        const ordered = [...freeCars, ...blockedCars];
        ordered.forEach((car, idx) => {
          car.color = pool[idx];
          updated.set(car.vehicleId, car.color);
        });
      } else {
        group.forEach((car, idx) => {
          car.color = pool[idx];
          updated.set(car.vehicleId, car.color);
        });
      }
    }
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

  forceRemoveCar(vehicleId: VehicleId): boolean {
    for (const q of this.queues) {
      const idx = q.findIndex((c) => c.vehicleId === vehicleId);
      if (idx >= 0 && !q[idx].reservedExiting) {
        q.splice(idx, 1);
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

  shuffleSameSizeColors(rng: () => number): Map<VehicleId, VehicleColor> {
    const map = new Map<VehicleId, VehicleColor>();
    for (const sz of ['S', 'M', 'L'] as const) {
      const all = this.queues.flat().filter((c) => !c.reservedExiting && c.size === sz);
      const pool = all.map((c) => c.color);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      all.forEach((c, idx) => {
        c.color = pool[idx];
        map.set(c.vehicleId, c.color);
      });
    }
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
