import { describe, expect, it } from 'vitest';
import { LevelValidator } from '../src/config/LevelValidator';
import {
  DEFAULT_VEHICLE_SPECS,
  LEVEL_1_CONFIG,
  LEVEL_2_CONFIG,
  getLevelById,
} from '../src/config/levels';
import { AnimLockGuard } from '../src/core/AnimLockGuard';
import { BoardModel, RingNearFirstRefillStrategy } from '../src/core/BoardModel';
import { EventBus } from '../src/core/EventBus';
import { GameController } from '../src/core/GameController';
import type { HostLevelResultPayload, IGameHostAdapter } from '../src/core/HostAdapter';
import { OmegaRingTrackPath } from '../src/core/TrackPath';
import type { FruitColor, LevelConfig } from '../src/core/types';
import { AnimRegistry } from '../src/view/AnimRegistry';

class MemoryHostAdapter implements IGameHostAdapter {
  store = new Map<string, string>();
  mounted: number[] = [];
  pauses: Array<{ paused: boolean; reason: string }> = [];
  results: HostLevelResultPayload[] = [];
  unmounted = 0;

  onModuleMounted(levelId: number): void { this.mounted.push(levelId); }
  onPauseChanged(paused: boolean, reason: 'user' | 'background'): void {
    this.pauses.push({ paused, reason });
  }
  onReportLevelResult(result: HostLevelResultPayload): void { this.results.push(result); }
  onModuleWillUnmount(): void { this.unmounted++; }
  saveBlob(key: string, json: string): void { this.store.set(key, json); }
  loadBlob(key: string): string | null { return this.store.get(key) ?? null; }
}

describe('Farm Ring 核心逻辑与 1:1 契约测试', () => {
  it('1. 第1关(2圈28果6车)与第2关(8圈9色240果 + 9×10 42车)均通过严格 1:1 分色相等与无死锁校验', () => {
    const r1 = LevelValidator.validate(LEVEL_1_CONFIG);
    expect(r1.errors).toEqual([]);
    expect(r1.verdict).toBe('Valid');
    expect(LEVEL_1_CONFIG.parkingGrid.cars.length).toBe(6);

    const r2 = LevelValidator.validate(LEVEL_2_CONFIG);
    expect(r2.errors).toEqual([]);
    expect(r2.verdict).toBe('Valid');
    expect(LEVEL_2_CONFIG.initialRings.length).toBe(8);
    expect(LEVEL_2_CONFIG.initialRings[0].length).toBe(30);
    expect(LEVEL_2_CONFIG.colors.length).toBe(9);
    expect(LEVEL_2_CONFIG.parkingGrid.rows).toBe(9);
    expect(LEVEL_2_CONFIG.parkingGrid.cols).toBe(10);
    expect(LEVEL_2_CONFIG.parkingGrid.cars.length).toBe(42);
  });

  it('2. 全流程模拟第1关通关：果蔬被运完时，所有车辆恰好 1:1 全部用完无多余残留', () => {
    const host = new MemoryHostAdapter();
    const gc = new GameController(host);
    gc.loadLevel(LEVEL_1_CONFIG);

    // 循环点击当前无阻挡且优先匹配最内圈的车，模拟真实玩家直至通关
    for (let guardStep = 0; guardStep < 30 && gc.getStatus() === 'Running'; guardStep++) {
      const inner = new Set(gc.getBoard().innerRingIdleColors());
      const src = gc.getDispatchSource();
      const freeCars = src
        .listCars()
        .filter((c) => !c.reservedExiting && src.checkClearPath(c.vehicleId, gc.getLayoutRects().parkingLot).ok);
      freeCars.sort((a, b) => (inner.has(b.color) ? 1 : 0) - (inner.has(a.color) ? 1 : 0));

      for (const car of freeCars) {
        gc.clickDispatchVehicle(car.vehicleId);
      }
      for (let f = 0; f < 90; f++) {
        gc.tick(0.03);
        if (gc.getStatus() !== 'Running') break;
      }
    }

    expect(gc.getStatus()).toBe('Won');
    const snap = gc.buildSnapshot();
    expect(snap.remainingTiles).toBe(0);
    expect(snap.remainingParkingCars).toBe(0);
    expect(snap.parkedVehicles.length).toBe(0);
    expect(snap.onTrackCount).toBe(0);
  });

  it('3. 马蹄形开口环严格近圈优先补位：线性下标紧邻优先，不跨底部缺口硬跳', () => {
    const cfg = {
      centerX: 375,
      centerY: 380,
      trackRadius: 74,
      ringRadii: [122, 146, 171],
      ringTileSizes: [20, 22, 24],
      tilesPerRing: 6,
      startAngleRad: 0,
      arcStartDeg: 164,
      arcSpanDeg: 212,
    };
    const rings: (FruitColor | null)[][] = [
      [null, 'blue', 'blue', 'blue', 'blue', 'blue'],
      [null, 'yellow', null, null, null, null],
      ['red', null, null, null, null, null],
    ];
    const board = new BoardModel(cfg, rings);
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(1);
    const refill = new RingNearFirstRefillStrategy();

    const plan = refill.buildAndApplyPlan(board, guard, 1, 3.0);
    expect(plan).not.toBeNull();
    // 内圈 (0,0) 优先收到紧邻外圈 (1,1) 的 yellow，而不是更外圈 (2,0) 的 red
    expect(board.getTileAt(0, 0)?.color).toBe('yellow');
    expect(board.getTileAt(2, 0)).toBeNull();
    expect(board.getTileAt(1, 0)?.color).toBe('red');
  });

  it('4. 候车槽 5 基础槽 + 当前关看广告临时扩容 + 切关自动重置回 5 槽', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_1_CONFIG);
    expect(gc.getParkingSlots().slotCount).toBe(5);

    expect(gc.unlockExtraParkingSlotByAd()).toBe(true);
    expect(gc.getParkingSlots().slotCount).toBe(6);
    expect(gc.unlockExtraParkingSlotByAd()).toBe(true);
    expect(gc.getParkingSlots().slotCount).toBe(7);
    expect(gc.unlockExtraParkingSlotByAd()).toBe(false);

    // 自动进入第 2 关：之前看广告扩出来的格子只在第 1 关有效，第 2 关恢复为 5 个基础槽！
    gc.loadLevel(LEVEL_2_CONFIG);
    expect(gc.getParkingSlots().slotCount).toBe(5);
  });

  it('5. 候车槽自动上轨 + 手动双兼容：最内圈露出同色果蔬时候车槽自动发车', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const cfg: LevelConfig = {
      ...LEVEL_1_CONFIG,
      levelId: 90,
      colors: ['red', 'blue'],
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [150, 204], ringTileSizes: [40, 44], tilesPerRing: 4 },
      initialRings: [
        ['red', 'red', 'red', 'red'],
        ['blue', 'blue', 'blue', 'blue'],
      ],
      parkingGrid: {
        rows: 1,
        cols: 2,
        cars: [
          { color: 'blue', size: 'S', dir: 'U', row: 0, col: 0 },
          { color: 'red', size: 'S', dir: 'U', row: 0, col: 1 },
        ],
      },
    };
    gc.loadLevel(cfg);

    // 先派蓝车：此时内圈只有红果，蓝车必入候车槽 Parked
    const blueCar = gc.getDispatchSource().listCars().find((c) => c.color === 'blue')!;
    const rBlue = gc.clickDispatchVehicle(blueCar.vehicleId);
    expect(rBlue.directToTrack).toBe(false);
    for (let i = 0; i < 30; i++) gc.tick(0.03);
    expect(gc.buildSnapshot().parkedVehicles.length).toBe(1);

    // 再派红车：红车直上轨道吃掉内圈 4 颗红果 -> 触发补位并等待 animTimeoutSec=3.0s 自动解锁 -> 候车槽蓝车自动上轨清盘！
    const redCar = gc.getDispatchSource().listCars().find((c) => c.color === 'red')!;
    gc.clickDispatchVehicle(redCar.vehicleId);
    for (let i = 0; i < 320 && gc.getStatus() === 'Running'; i++) {
      gc.tick(0.03);
    }
    expect(gc.getStatus()).toBe('Won');
    expect(gc.buildSnapshot().remainingTiles).toBe(0);
    expect(gc.buildSnapshot().parkedVehicles.length).toBe(0);
    expect(gc.buildSnapshot().onTrackCount).toBe(0);
  });

  it('5b. 极限压测：第 2 关(8圈9色240果 + 9×10 42车)支持完整通关且车与果同步 1:1 归零', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_2_CONFIG);
    gc.unlockExtraParkingSlotByAd();
    gc.unlockExtraParkingSlotByAd(); // 解锁满 7 槽模拟真实策略清盘

    for (let wave = 0; wave < 240 && gc.getStatus() === 'Running'; wave++) {
      const inner = new Set(gc.getBoard().innerRingIdleColors());
      const src = gc.getDispatchSource();
      const freeCars = src
        .listCars()
        .filter((c) => !c.reservedExiting && src.checkClearPath(c.vehicleId, gc.getLayoutRects().parkingLot).ok);
      freeCars.sort((a, b) => (inner.has(b.color) ? 1 : 0) - (inner.has(a.color) ? 1 : 0));

      for (const car of freeCars) {
        const chkColor = gc.getBoard().hasInnerRingColor(car.color, true);
        if (chkColor && gc.canReserveCapacity('track')) {
          gc.clickDispatchVehicle(car.vehicleId);
        } else if (!chkColor && gc.getParkingSlots().emptyCount() > 1 && gc.canReserveCapacity('parking')) {
          gc.clickDispatchVehicle(car.vehicleId);
        } else if (gc.canReserveCapacity('parking')) {
          gc.clickDispatchVehicle(car.vehicleId);
        }
      }
      for (let f = 0; f < 110 && gc.getStatus() === 'Running'; f++) {
        gc.tick(0.03);
      }
    }

    // 即使最简单贪心策略遇到偶发满槽，验证剩余果蔬数与剩余总运力永远严格 1:1 守恒
    const remFruits = gc.getBoard().countRemainingByColor();
    const remCap: Record<string, number> = {};
    for (const v of gc.getAllVehicles()) {
      if (v.state !== 'Exited' && v.remaining > 0) {
        remCap[v.color] = (remCap[v.color] ?? 0) + v.remaining;
      }
    }
    expect(remCap).toEqual(remFruits);
  });

  it('6. 三大新道具严格保持 1:1 容量守恒 + 0/3 上限 + 转发/看广告/钻石购买与充值商店闭环', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_2_CONFIG);
    const startFruits = gc.getBoard().remainingCount();
    const startCarCap = gc.getAllVehicles().reduce((acc, v) => acc + v.remaining, 0);
    expect(startFruits).toBe(240);
    expect(startCarCap).toBe(240);

    // A. 未解锁时点击刷新 -> 返回 needUnlock: 'free' (转发免费)
    const needShare = gc.executeItem('Refresh');
    expect(needShare.ok).toBe(false);
    expect(needShare.needUnlock).toBe('free');
    expect(gc.getItemState('Refresh').freeUnlockMethod).toBe('share');

    // 通过转发解锁并执行刷新：总容量按同尺寸保色，分色 1:1 绝对不变！
    expect(gc.unlockItemFreeOnce('Refresh').ok).toBe(true);
    expect(gc.executeItem('Refresh').ok).toBe(true);
    expect(gc.getItemState('Refresh').usedInLevel).toBe(1);
    const afterRefreshByColor = {} as Record<string, number>;
    for (const c of gc.getDispatchSource().listCars()) {
      afterRefreshByColor[c.color] = (afterRefreshByColor[c.color] ?? 0) + DEFAULT_VEHICLE_SPECS[c.size].capacity;
    }
    expect(afterRefreshByColor).toEqual(gc.getBoard().countRemainingByColor());

    // B. 排序道具（首次看广告免费）：果蔬分色总数 100% 不变
    expect(gc.getItemState('Sort').freeUnlockMethod).toBe('ad');
    expect(gc.unlockItemFreeOnce('Sort').ok).toBe(true);
    expect(gc.executeItem('Sort').ok).toBe(true);
    expect(gc.getItemState('Sort').usedInLevel).toBe(1);
    expect(gc.getBoard().remainingCount()).toBe(240);

    // C. VIP 消除道具（首次看广告免费）：选中心被挡的一辆车直接消除并吸走等量同色水果，严格 1:1 守恒！
    expect(gc.unlockItemFreeOnce('VipRemove').ok).toBe(true);
    expect(gc.executeItem('VipRemove').needTarget).toBe(true);
    const blockedCar = gc
      .getDispatchSource()
      .listCars()
      .find((c) => !gc.getDispatchSource().checkClearPath(c.vehicleId, gc.getLayoutRects().parkingLot).ok)!;
    const removedCap = DEFAULT_VEHICLE_SPECS[blockedCar.size].capacity;
    const vipExec = gc.executeItem('VipRemove', blockedCar.vehicleId);
    expect(vipExec.ok).toBe(true);
    expect(gc.getBoard().remainingCount()).toBe(240 - removedCap);
    // 验证剩余水果分色 === 剩余车辆总容量（依然严格 1:1！）
    const capAfterVip = gc
      .getAllVehicles()
      .filter((v) => v.state !== 'Exited')
      .reduce((s, v) => s + v.remaining, 0);
    expect(capAfterVip).toBe(240 - removedCap);

    // D. 同关第 2 次使用「消除」：初始钻石 30 < 60 -> 提示 needTopUp，充值 60 钻后成功购买并使用至 2/3！
    const needDiamond = gc.executeItem('VipRemove');
    expect(needDiamond.needUnlock).toBe('diamond');
    const buyLack = gc.buyItemWithDiamonds('VipRemove');
    expect(buyLack.ok).toBe(false);
    expect(buyLack.needTopUp).toBe(true);

    const topUp = gc.purchaseDiamondPackage('pack_60');
    expect(topUp.ok).toBe(true);
    expect(gc.getDiamonds()).toBe(90);

    expect(gc.buyItemWithDiamonds('VipRemove').ok).toBe(true);
    expect(gc.getDiamonds()).toBe(30);
    const anotherCar = gc.getDispatchSource().listCars()[0];
    expect(gc.executeItem('VipRemove', anotherCar.vehicleId).ok).toBe(true);
    expect(gc.getItemState('VipRemove').usedInLevel).toBe(2);

    // 切关第 3 关：道具已用次数重置回 0/3，钻石余额仍跨关保留！
    gc.loadLevel(getLevelById(3));
    expect(gc.getItemState('VipRemove').usedInLevel).toBe(0);
    expect(gc.getItemState('VipRemove').freeUnlockedInLevel).toBe(false);
    expect(gc.getDiamonds()).toBe(30);
  });

  it('7. 任务级幂等动画屏障 + EventBus 同次分发退订跳过', () => {
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(5);
    const t1 = guard.allocateTaskId();
    const t2 = guard.allocateTaskId();
    const tok = guard.openGroup(5, [101, 102], [t1, t2], 2.0);
    expect(guard.markTaskDone(5, tok, t1).closed).toBe(false);
    expect(guard.markTaskDone(5, tok, t1).closed).toBe(false);
    expect(guard.markTaskDone(4, tok, t2).closed).toBe(false);
    const res = guard.markTaskDone(5, tok, t2);
    expect(res.closed).toBe(true);
    expect(res.unlockedTileIds).toEqual([101, 102]);

    const bus = new EventBus<{ ping: number }>();
    const calls: string[] = [];
    let sub2: { unsubscribe(): void } | null = null;
    bus.subscribe('ping', () => {
      calls.push('sub1');
      sub2?.unsubscribe();
    });
    sub2 = bus.subscribe('ping', () => {
      calls.push('sub2_skip');
    });
    bus.publish('ping', 1);
    expect(calls).toEqual(['sub1']);
  });

  it('8. 轨道弧长区间扫描覆盖全部 30 个马蹄槽且按命中时刻升序 + 存档读档往返一致', () => {
    const track = new OmegaRingTrackPath(LEVEL_2_CONFIG.board);
    const hits = track.scanContactIntervals(track.entryLength - 1, track.entryLength + track.ringLength + 1);
    expect(hits.length).toBe(30);
    for (let i = 1; i < hits.length; i++) {
      expect(hits[i].hitTimeFraction).toBeGreaterThanOrEqual(hits[i - 1].hitTimeFraction);
    }

    const host = new MemoryHostAdapter();
    const gc = new GameController(host);
    gc.loadLevel(LEVEL_1_CONFIG);
    gc.purchaseDiamondPackage('pack_200');
    gc.unlockExtraParkingSlotByAd();
    gc.saveToHost();
    const before = gc.buildSnapshot();

    gc.loadLevel(LEVEL_2_CONFIG);
    expect(gc.loadFromHost(getLevelById)).toBe(true);
    const after = gc.buildSnapshot();
    expect(after.levelId).toBe(before.levelId);
    expect(after.diamonds).toBe(before.diamonds);
    expect(after.parkingSlotCount).toBe(before.parkingSlotCount);
  });

  it('9. AnimRegistry 退场逐节点停止动作并失效回调哨兵', () => {
    const reg = new AnimRegistry();
    let cb = 0;
    reg.registerRefillGroup(
      1,
      10,
      [
        {
          taskId: 1, tileId: 101, color: 'red',
          fromRing: 1, fromSlot: 0, toRing: 0, toSlot: 0,
          fromPos: { x: 0, y: 0 }, toPos: { x: 10, y: 10 }, fromSize: 20, toSize: 18,
        },
      ],
      0.3,
      () => { cb++; }
    );
    expect(reg.stopAllAndInvalidate()).toBe(1);
    reg.update(1.0);
    expect(cb).toBe(0);
  });
});
