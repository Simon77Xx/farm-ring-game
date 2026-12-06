import type { FruitColor, ItemType, VehicleId } from './types';

export interface ItemExecContext {
  expandParkingSlot(): boolean;
  shuffleDispatchColors(): boolean;
  spawnRainbowCarOnTrack(): VehicleId | null;
  getInnerRingColors(): FruitColor[];
}

export interface ItemExecResult {
  ok: boolean;
  detail: string;
  spawnVehicleId?: VehicleId;
}

export interface IItemCommand {
  readonly type: ItemType;
  readonly displayName: string;
  canExecute(ctx: ItemExecContext): boolean;
  execute(ctx: ItemExecContext): ItemExecResult;
}

/** 道具 1：扩展 1 个额外候车槽位（受 maxParkingSlots 校验保护） */
export class ExpandSlotItemCommand implements IItemCommand {
  readonly type: ItemType = 'ExpandSlot';
  readonly displayName = '扩展车位';

  canExecute(): boolean {
    return true;
  }

  execute(ctx: ItemExecContext): ItemExecResult {
    const ok = ctx.expandParkingSlot();
    return {
      ok,
      detail: ok ? '成功解锁额外候车槽 +1' : '已达到最大候车槽上限',
    };
  }
}

/** 道具 2：洗色重排（保色守恒重排停车场车辆，并优先把匹配内圈颜色换到无阻挡位） */
export class ShuffleDispatchItemCommand implements IItemCommand {
  readonly type: ItemType = 'ShuffleDispatch';
  readonly displayName = '队列洗色';

  canExecute(): boolean {
    return true;
  }

  execute(ctx: ItemExecContext): ItemExecResult {
    const ok = ctx.shuffleDispatchColors();
    return {
      ok,
      detail: ok ? '已重排停车场车辆颜色布局' : '当前无可重排车辆',
    };
  }
}

/**
 * 道具 3（新增道具扩展示例）：彩虹万能车
 * - 直接使用官方素材包内置的 8 方向 `彩色` 卡通车模；
 * - 零侵入主收集循环，上轨后可吸收最内圈任意颜色水果（容量 6 颗）。
 */
export class RainbowCarItemCommand implements IItemCommand {
  readonly type: ItemType = 'RainbowCar';
  readonly displayName = '彩虹万能车';

  canExecute(ctx: ItemExecContext): boolean {
    return ctx.getInnerRingColors().length > 0;
  }

  execute(ctx: ItemExecContext): ItemExecResult {
    const vid = ctx.spawnRainbowCarOnTrack();
    if (vid === null) {
      return { ok: false, detail: '当前轨道名额已满，请稍后再派彩虹车' };
    }
    return {
      ok: true,
      detail: '彩虹万能车已出发，可吸收任意颜色水果！',
      spawnVehicleId: vid,
    };
  }
}

/** 道具命令注册表控制器：新增道具仅需实现 IItemCommand 并注册，主循环零改动 */
export class ItemController {
  private commands = new Map<ItemType, IItemCommand>();
  private inventory: Record<ItemType, number>;

  constructor(initialItems: Record<ItemType, number>) {
    this.inventory = { ...initialItems };
    this.register(new ExpandSlotItemCommand());
    this.register(new ShuffleDispatchItemCommand());
    this.register(new RainbowCarItemCommand());
  }

  register(cmd: IItemCommand): void {
    this.commands.set(cmd.type, cmd);
  }

  getInventory(): Record<ItemType, number> {
    return { ...this.inventory };
  }

  setInventory(inv: Record<ItemType, number>): void {
    this.inventory = { ...inv };
  }

  useItem(type: ItemType, ctx: ItemExecContext): ItemExecResult {
    const count = this.inventory[type] ?? 0;
    if (count <= 0) {
      return { ok: false, detail: '该道具剩余次数不足' };
    }
    const cmd = this.commands.get(type);
    if (!cmd) {
      return { ok: false, detail: `未注册道具类型: ${type}` };
    }
    if (!cmd.canExecute(ctx)) {
      return { ok: false, detail: '当前局面暂不满足使用条件' };
    }
    const res = cmd.execute(ctx);
    if (res.ok) {
      this.inventory[type] = count - 1;
    }
    return res;
  }
}
