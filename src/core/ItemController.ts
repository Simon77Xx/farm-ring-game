import type { DiamondPackage, ItemSlotState, ItemType, VehicleId } from './types';

export interface ItemExecContext {
  refreshParkingColors(): boolean;
  activateVipVehicle(vehicleId: VehicleId): boolean;
  sortBoardFruits(): number;
  activateRainbowVehicle(vehicleId: VehicleId): boolean;
}

export interface ItemExecResult {
  ok: boolean;
  detail: string;
}

export const DIAMOND_PACKAGES: DiamondPackage[] = [
  { id: 'pack_60', title: '体验小袋', diamonds: 60, priceYuan: 6 },
  { id: 'pack_200', title: '超值礼盒', diamonds: 200, priceYuan: 18, tag: '热门' },
  { id: 'pack_380', title: '农场宝箱', diamonds: 380, priceYuan: 30, tag: '多送80' },
  { id: 'pack_980', title: '至尊宝库', diamonds: 980, priceYuan: 68, tag: '最划算' },
];

export const ITEM_DIAMOND_COST = 60;
export const ITEM_MAX_PER_LEVEL = 3;

export function createInitialItemStates(): Record<ItemType, ItemSlotState> {
  return {
    Refresh: {
      type: 'Refresh',
      displayName: '刷新',
      usedInLevel: 0,
      maxPerLevel: ITEM_MAX_PER_LEVEL,
      charges: 0,
      freeUnlockedInLevel: false,
      freeUnlockMethod: 'share',
      diamondCost: ITEM_DIAMOND_COST,
    },
    VipRemove: {
      type: 'VipRemove',
      displayName: '消除',
      usedInLevel: 0,
      maxPerLevel: ITEM_MAX_PER_LEVEL,
      charges: 0,
      freeUnlockedInLevel: false,
      freeUnlockMethod: 'ad',
      diamondCost: ITEM_DIAMOND_COST,
    },
    Sort: {
      type: 'Sort',
      displayName: '排序',
      usedInLevel: 0,
      maxPerLevel: ITEM_MAX_PER_LEVEL,
      charges: 0,
      freeUnlockedInLevel: false,
      freeUnlockMethod: 'ad',
      diamondCost: ITEM_DIAMOND_COST,
    },
    RainbowCar: {
      type: 'RainbowCar',
      displayName: '万能车',
      usedInLevel: 0,
      maxPerLevel: ITEM_MAX_PER_LEVEL,
      charges: 0,
      freeUnlockedInLevel: false,
      freeUnlockMethod: 'ad',
      diamondCost: ITEM_DIAMOND_COST,
    },
  };
}

/**
 * 四大道具商业化控制器：
 * - Refresh(刷新 · 首次转发免费)、VipRemove(VIP提车 · 首次看广告免费)、
 *   Sort(排序 · 首次看广告免费)、RainbowCar(万能车变身 · 首次看广告免费)；
 * - 每关每种道具限用 3 次 (0/3 -> 3/3)，切关自动重置，第 2/3 次消耗 60 💎。
 */
export class ItemController {
  private states: Record<ItemType, ItemSlotState>;

  constructor(initial?: Record<ItemType, ItemSlotState>) {
    if (initial) {
      this.states = {
        Refresh: { ...initial.Refresh },
        VipRemove: { ...initial.VipRemove },
        Sort: { ...initial.Sort },
        RainbowCar: { ...(initial.RainbowCar ?? createInitialItemStates().RainbowCar) },
      };
    } else {
      this.states = createInitialItemStates();
    }
  }

  getAllStates(): Record<ItemType, ItemSlotState> {
    return {
      Refresh: { ...this.states.Refresh },
      VipRemove: { ...this.states.VipRemove },
      Sort: { ...this.states.Sort },
      RainbowCar: { ...this.states.RainbowCar },
    };
  }

  getState(type: ItemType): ItemSlotState {
    return { ...this.states[type] };
  }

  setStates(next: Record<ItemType, ItemSlotState>): void {
    this.states = {
      Refresh: { ...next.Refresh },
      VipRemove: { ...next.VipRemove },
      Sort: { ...next.Sort },
      RainbowCar: { ...(next.RainbowCar ?? createInitialItemStates().RainbowCar) },
    };
  }

  grantFreeUnlock(type: ItemType): { ok: boolean; detail: string } {
    const s = this.states[type];
    if (s.usedInLevel + s.charges >= s.maxPerLevel) {
      return { ok: false, detail: `本关「${s.displayName}」已达次数上限 (${s.maxPerLevel}/${s.maxPerLevel})` };
    }
    if (s.freeUnlockedInLevel) {
      return { ok: false, detail: `本关「${s.displayName}」免费次数已领，后续请使用钻石解锁` };
    }
    s.freeUnlockedInLevel = true;
    s.charges += 1;
    const srcText = s.freeUnlockMethod === 'share' ? '转发分享' : '观看广告';
    return { ok: true, detail: `已通过${srcText}免费解锁「${s.displayName}」×1` };
  }

  grantStreakBonusCharge(type: ItemType): void {
    const s = this.states[type];
    if (s.usedInLevel + s.charges < s.maxPerLevel) {
      s.charges += 1;
    }
  }

  buyChargeWithDiamonds(
    type: ItemType,
    currentDiamonds: number
  ): { ok: boolean; cost: number; detail: string; needTopUp?: boolean } {
    const s = this.states[type];
    if (s.usedInLevel + s.charges >= s.maxPerLevel) {
      return { ok: false, cost: 0, detail: `本关「${s.displayName}」已达 ${s.maxPerLevel}/${s.maxPerLevel} 上限` };
    }
    if (currentDiamonds < s.diamondCost) {
      return {
        ok: false,
        cost: 0,
        needTopUp: true,
        detail: `钻石不足（需要 ${s.diamondCost} 钻石）`,
      };
    }
    s.charges += 1;
    return { ok: true, cost: s.diamondCost, detail: `已花费 ${s.diamondCost} 💎 购买「${s.displayName}」×1` };
  }

  consumeAndExecute(
    type: ItemType,
    ctx: ItemExecContext,
    targetVehicleId?: VehicleId
  ): ItemExecResult {
    const s = this.states[type];
    if (s.usedInLevel >= s.maxPerLevel) {
      return { ok: false, detail: `本关「${s.displayName}」已用完 (${s.maxPerLevel}/${s.maxPerLevel})` };
    }
    if (s.charges <= 0) {
      return { ok: false, detail: 'NO_CHARGE' };
    }

    if (type === 'Refresh') {
      const ok = ctx.refreshParkingColors();
      if (!ok) return { ok: false, detail: '当前停车场车辆不足以刷新换色' };
      s.charges -= 1;
      s.usedInLevel += 1;
      return { ok: true, detail: '刷新成功！已按相同车型保持总运力重新洗色' };
    }

    if (type === 'VipRemove') {
      if (targetVehicleId === undefined) return { ok: false, detail: 'NEED_TARGET_VEHICLE' };
      const ok = ctx.activateVipVehicle(targetVehicleId);
      if (!ok) return { ok: false, detail: '请选择停车场内待出库的车辆（或 VIP 车位未满）' };
      s.charges -= 1;
      s.usedInLevel += 1;
      return { ok: true, detail: 'VIP 特权提车成功！严格匹配最内圈或暂驻 VIP 专位' };
    }

    if (type === 'RainbowCar') {
      if (targetVehicleId === undefined) return { ok: false, detail: 'NEED_TARGET_VEHICLE' };
      const ok = ctx.activateRainbowVehicle(targetVehicleId);
      if (!ok) return { ok: false, detail: '请选择停车场/候车槽中尚未变身的车辆' };
      s.charges -= 1;
      s.usedInLevel += 1;
      return { ok: true, detail: '炫彩万能车已出发！可吸收最内圈任意颜色果蔬并自动配平' };
    }

    const moved = ctx.sortBoardFruits();
    if (moved < 0) return { ok: false, detail: '当前无可排序果蔬' };
    s.charges -= 1;
    s.usedInLevel += 1;
    return { ok: true, detail: '排序完成！已将匹配果蔬聚类至最内圈，请点候车槽发车' };
  }
}
