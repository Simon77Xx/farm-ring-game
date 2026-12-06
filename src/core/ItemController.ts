import type { DiamondPackage, ItemSlotState, ItemType, VehicleId } from './types';

export interface ItemExecContext {
  refreshParkingColors(): boolean;
  eliminateVipVehicle(vehicleId: VehicleId): boolean;
  sortBoardFruits(): number;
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
  };
}

/**
 * 道具与商业化控制器：
 * - 三大道具：Refresh(刷新 · 转发免费1次)、VipRemove(VIP消除 · 看广告免费1次)、Sort(排序 · 看广告免费1次)；
 * - 每关每种道具限用 3 次 (0/3 -> 3/3)，切关自动重置本关已用次数与免费解锁机会；
 * - 同关第 2、3 次使用需消耗钻石 (60钻/次)，钻石不足时引导进入充值商店。
 */
export class ItemController {
  private states: Record<ItemType, ItemSlotState>;

  constructor(initial?: Record<ItemType, ItemSlotState>) {
    if (initial) {
      this.states = {
        Refresh: { ...initial.Refresh },
        VipRemove: { ...initial.VipRemove },
        Sort: { ...initial.Sort },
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
    };
  }

  hasRemainingAllowance(type: ItemType): boolean {
    const s = this.states[type];
    return s.usedInLevel + s.charges < s.maxPerLevel;
  }

  /** 通过本关首次免费方式（Refresh=转发，VipRemove/Sort=看广告）解锁 1 次 */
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

  /** 消耗钻石购买 1 次道具使用权 */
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
    vipTargetVehicleId?: VehicleId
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
      if (vipTargetVehicleId === undefined) {
        return { ok: false, detail: 'NEED_TARGET_VEHICLE' };
      }
      const ok = ctx.eliminateVipVehicle(vipTargetVehicleId);
      if (!ok) return { ok: false, detail: '请选择停车场内待出库的车辆' };
      s.charges -= 1;
      s.usedInLevel += 1;
      return { ok: true, detail: 'VIP 专车直消成功！已吸走对应果蔬并释放阻挡通道' };
    }

    // Sort
    const moved = ctx.sortBoardFruits();
    if (moved < 0) return { ok: false, detail: '当前无可排序果蔬' };
    s.charges -= 1;
    s.usedInLevel += 1;
    return { ok: true, detail: '排序完成！已将同色匹配果蔬聚类排至最内圈' };
  }
}
