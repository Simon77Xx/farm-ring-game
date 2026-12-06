import type { VehicleId } from './types';

/**
 * 中间候车槽唯一权威数据源：
 * - 默认 5 个基础槽位，右侧额外 2 个为当前关临时广告扩容槽位（maxSlots = 7）；
 * - 切关时通过构造函数重置回 baseSlots（5 个），保障扩出来的格子仅在当前关有效。
 */
export class ParkingSlotModel {
  private slots: (VehicleId | null)[];
  readonly baseSlots: number;
  readonly maxSlots: number;

  constructor(baseSlots = 5, maxSlots = 7) {
    this.baseSlots = baseSlots;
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

  serialize(): { slots: (VehicleId | null)[]; maxSlots: number } {
    return { slots: this.slots.slice(), maxSlots: this.maxSlots };
  }

  restore(slots: (VehicleId | null)[]): void {
    this.slots = slots.slice(0, this.maxSlots);
  }
}
