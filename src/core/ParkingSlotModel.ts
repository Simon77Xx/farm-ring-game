import type { VehicleColor, VehicleId, VehicleModel } from './types';

export interface MergeCandidate {
  color: VehicleColor;
  vehicleIds: VehicleId[];
  slotIndices: number[];
}

/**
 * 物理候车槽唯一权威数据源：
 * - 用 VehicleId | null 明确区分空槽与有效车辆 ID（杜绝 0 冲突）；
 * - 内置 maxSlots 扩位上限与重复请求校验；
 * - 负责检测候车槽中是否凑齐 3 辆同色未满载车辆。
 */
export class ParkingSlotModel {
  private slots: (VehicleId | null)[];
  readonly maxSlots: number;

  constructor(baseSlots = 5, maxSlots = 6) {
    this.maxSlots = Math.max(baseSlots, maxSlots);
    this.slots = Array.from({ length: baseSlots }, () => null);
  }

  get slotCount(): number {
    return this.slots.length;
  }

  getSlotsReadonly(): readonly (VehicleId | null)[] {
    return this.slots;
  }

  occupiedCount(): number {
    let n = 0;
    for (const s of this.slots) if (s !== null) n++;
    return n;
  }

  emptyCount(): number {
    return this.slots.length - this.occupiedCount();
  }

  isFull(): boolean {
    return this.emptyCount() === 0;
  }

  canExpand(): boolean {
    return this.slots.length < this.maxSlots;
  }

  expandSlot(): boolean {
    if (!this.canExpand()) return false;
    this.slots.push(null);
    return true;
  }

  findSlotOf(vehicleId: VehicleId): number {
    return this.slots.indexOf(vehicleId);
  }

  occupyEmpty(vehicleId: VehicleId): number {
    // 防止同一辆车重复占位
    const existing = this.slots.indexOf(vehicleId);
    if (existing >= 0) return existing;
    const emptyIdx = this.slots.indexOf(null);
    if (emptyIdx < 0) return -1;
    this.slots[emptyIdx] = vehicleId;
    return emptyIdx;
  }

  release(vehicleId: VehicleId): boolean {
    const idx = this.slots.indexOf(vehicleId);
    if (idx < 0) return false;
    this.slots[idx] = null;
    return true;
  }

  /** 查找候车槽中是否凑齐 3 辆同色未满载车辆（彩虹车不参与三合一） */
  findThreeSameColor(vehicles: Map<VehicleId, VehicleModel>): MergeCandidate | null {
    const groups = new Map<VehicleColor, { ids: VehicleId[]; slots: number[] }>();
    for (let i = 0; i < this.slots.length; i++) {
      const vid = this.slots[i];
      if (vid === null) continue;
      const v = vehicles.get(vid);
      if (!v || v.state !== 'Parked' || v.color === 'rainbow') continue;
      let g = groups.get(v.color);
      if (!g) {
        g = { ids: [], slots: [] };
        groups.set(v.color, g);
      }
      g.ids.push(vid);
      g.slots.push(i);
      if (g.ids.length === 3) {
        return { color: v.color, vehicleIds: g.ids, slotIndices: g.slots };
      }
    }
    return null;
  }

  serialize(): { slots: (VehicleId | null)[]; maxSlots: number } {
    return { slots: this.slots.slice(), maxSlots: this.maxSlots };
  }

  restore(slots: (VehicleId | null)[]): void {
    this.slots = slots.slice(0, this.maxSlots);
  }
}
