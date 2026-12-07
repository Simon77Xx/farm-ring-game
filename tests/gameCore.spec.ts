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

describe('Farm Ring 核心逻辑、1:1 守恒与 9 色 4/8/12 全量自测', () => {
  it('1. 第1关(32果6车)与第2关(8圈9色含cyan/brown 272果 + 9×10 42车)均通过严格1:1校验', () => {
    expect(DEFAULT_VEHICLE_SPECS.S.capacity).toBe(4);
    expect(DEFAULT_VEHICLE_SPECS.M.capacity).toBe(8);
    expect(DEFAULT_VEHICLE_SPECS.L.capacity).toBe(12);

    const r1 = LevelValidator.validate(LEVEL_1_CONFIG);
    expect(r1.errors).toEqual([]);
    expect(r1.verdict).toBe('Valid');
    expect(LEVEL_1_CONFIG.enableThreeMerge).toBe(false);

    const r2 = LevelValidator.validate(LEVEL_2_CONFIG);
    expect(r2.errors).toEqual([]);
    expect(r2.verdict).toBe('Valid');
    expect(LEVEL_2_CONFIG.initialRings.length).toBe(8);
    expect(LEVEL_2_CONFIG.initialRings[0].length).toBe(34);
    expect(LEVEL_2_CONFIG.colors).toContain('cyan');
    expect(LEVEL_2_CONFIG.colors).toContain('brown');
    expect(LEVEL_2_CONFIG.parkingGrid.cars.length).toBe(42);
  });

  it('2. 第1关纯手动发车全清通关：候车区不自动发车，手点后车与果蔬 0:0 精准归零', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_1_CONFIG);

    for (let step = 0; step < 35 && gc.getStatus() === 'Running'; step++) {
      const inner = new Set(gc.getBoard().innerRingIdleColors());
      // 先手动点击候车槽里已匹配最内圈的车辆发车
      for (const pv of gc.buildSnapshot().parkedVehicles) {
        if (inner.has(pv.color as FruitColor)) {
          gc.clickParkedVehicle(pv.id);
        }
      }
      // 再派停车场无阻挡且匹配最内圈的车
      const src = gc.getDispatchSource();
      const freeCars = src
        .listCars()
        .filter((c) => !c.reservedExiting && src.checkClearPath(c.vehicleId, gc.getLayoutRects().parkingLot).ok);
      freeCars.sort((a, b) => (inner.has(b.color) ? 1 : 0) - (inner.has(a.color) ? 1 : 0));
      for (const car of freeCars) {
        gc.clickDispatchVehicle(car.vehicleId);
      }
      for (let f = 0; f < 110 && gc.getStatus() === 'Running'; f++) {
        gc.tick(0.03);
      }
    }

    expect(gc.getStatus()).toBe('Won');
    const snap = gc.buildSnapshot();
    expect(snap.remainingTiles).toBe(0);
    expect(snap.remainingParkingCars).toBe(0);
    expect(snap.parkedVehicles.length).toBe(0);
    expect(snap.onTrackCount).toBe(0);
  });

  it('3. 候车区绝不自动发车验证：内圈露出同色 Idle 果蔬且推进 200 帧仍保持 Parked，直到手动点击才出车', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const cfg: LevelConfig = {
      ...LEVEL_1_CONFIG,
      levelId: 90,
      colors: ['red', 'blue'],
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [150, 204], ringTileSizes: [38, 42], tilesPerRing: 4 },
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

    // 蓝车先入候车槽
    const blueCar = gc.getDispatchSource().listCars().find((c) => c.color === 'blue')!;
    expect(gc.clickDispatchVehicle(blueCar.vehicleId).directToTrack).toBe(false);
    for (let i = 0; i < 30; i++) gc.tick(0.03);

    // 红车收空第 0 圈并等待补位完成，使第 1 圈 4 颗蓝果落入第 0 圈变成 Idle
    const redCar = gc.getDispatchSource().listCars().find((c) => c.color === 'red')!;
    gc.clickDispatchVehicle(redCar.vehicleId);
    for (let i = 0; i < 260; i++) gc.tick(0.03);

    // 严格校验：此时内圈已全是蓝果，但蓝车绝不自动发车，仍处于 Parked 状态！
    expect(gc.getStatus()).toBe('Running');
    expect(gc.getBoard().innerRingIdleColors()).toEqual(['blue']);
    expect(gc.buildSnapshot().parkedVehicles.length).toBe(1);
    expect(gc.buildSnapshot().parkedVehicles[0].id).toBe(blueCar.vehicleId);

    // 必须由玩家手动点击候车槽后，才发车清盘获胜
    expect(gc.clickParkedVehicle(blueCar.vehicleId).ok).toBe(true);
    for (let i = 0; i < 160 && gc.getStatus() === 'Running'; i++) gc.tick(0.03);
    expect(gc.getStatus()).toBe('Won');
  });

  it('4. 严格内圈消除铁律 & 绝不跨 Moving 外层越层补位 Bug 防护', () => {
    const cfg = {
      centerX: 375,
      centerY: 380,
      trackRadius: 74,
      ringRadii: [122, 145, 169],
      ringTileSizes: [18, 20, 22],
      tilesPerRing: 4,
      startAngleRad: 0,
      arcStartDeg: 164,
      arcSpanDeg: 212,
    };
    const rings: (FruitColor | null)[][] = [
      [null, null, 'blue', 'blue'],
      ['yellow', 'green', 'cyan', 'brown'],
      ['red', 'orange', 'pink', 'purple'],
    ];
    const board = new BoardModel(cfg, rings);
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(1);
    const refill = new RingNearFirstRefillStrategy();

    // 校验外圈果蔬绝不可被 removeTile 直接消除
    const outerTile = board.getTileAt(1, 0)!;
    expect(board.removeTile(outerTile.id)).toBeNull();

    // 让第 1 圈 (1,0) yellow 正处于 Moving（模拟还在掉落中）
    const lockTok = guard.openGroup(1, [outerTile.id], [guard.allocateTaskId()], 3.0);
    board.moveTileLogical(outerTile.id, 1, 0, lockTok);

    // 此时第 1 圈除了 Moving 的 (1,0) 外，只剩 (1,1)(1,2)(1,3) 为 Idle：
    // 先把第 1 圈耗光到仅剩 Moving 的 (1,0)：
    const t1 = board.getTileAt(1, 1)!;
    const t2 = board.getTileAt(1, 2)!;
    const t3 = board.getTileAt(1, 3)!;
    board.moveTileLogical(t1.id, 1, 1, lockTok);
    board.moveTileLogical(t2.id, 1, 2, lockTok);
    board.moveTileLogical(t3.id, 1, 3, lockTok);

    // 因为紧邻外圈第 1 圈尚有 Moving 中的果蔬未落定耗尽，尝试补第 0 圈 slot 0 绝不能越层抓第 2 圈的 red！
    const blockedCrossPlan = refill.buildAndApplyPlan(board, guard, 1, 3.0);
    expect(blockedCrossPlan).toBeNull();
    expect(board.getTileAt(2, 0)?.color).toBe('red');
  });

  it('5. VIP 特权消除严格只消最内圈 + 独立 VIP 专位（不占 5 个普通候车槽）', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_2_CONFIG);

    // 找到深处被挡的一辆车，且尽量选当前最内圈暂不匹配的颜色测试进 VIP 专位
    const innerSet = new Set(gc.getBoard().innerRingIdleColors());
    const src = gc.getDispatchSource();
    const blocked =
      src.listCars().find((c) => !src.checkClearPath(c.vehicleId, gc.getLayoutRects().parkingLot).ok && !innerSet.has(c.color)) ??
      src.listCars().find((c) => !src.checkClearPath(c.vehicleId, gc.getLayoutRects().parkingLot).ok)!;

    const beforeOuterCount = gc
      .getBoard()
      .allActiveTiles()
      .filter((t) => t.ring > 0).length;

    expect(gc.unlockItemFreeOnce('VipRemove').ok).toBe(true);
    expect(gc.executeItem('VipRemove', blocked.vehicleId).ok).toBe(true);

    // 铁律验证：外圈果蔬数量 1 颗都没少！普通 5 个候车槽占用依然为 0！
    const afterOuterCount = gc
      .getBoard()
      .allActiveTiles()
      .filter((t) => t.ring > 0).length;
    expect(afterOuterCount).toBe(beforeOuterCount);
    expect(gc.getParkingSlots().occupiedCount()).toBe(0);
    for (let i = 0; i < 40; i++) gc.tick(0.03);
    if (!innerSet.has(blocked.color)) {
      expect(gc.buildSnapshot().vipVehicles.length).toBe(1);
    }
  });

  it('6. 万能车道具原地变身 + 外圈静默色差配平 + 全程 1:1 严格守恒压测', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const cfg: LevelConfig = {
      ...LEVEL_1_CONFIG,
      levelId: 95,
      colors: ['red', 'blue'],
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [150, 204], ringTileSizes: [38, 42], tilesPerRing: 4 },
      // 内圈全是 blue，外圈全是 red；把一辆 red 车变成万能车去吃掉 4 颗 blue，看外圈会不会自动把 red 平衡回 blue！
      initialRings: [
        ['blue', 'blue', 'blue', 'blue'],
        ['red', 'red', 'red', 'red'],
      ],
      parkingGrid: {
        rows: 1,
        cols: 2,
        cars: [
          { color: 'red', size: 'S', dir: 'U', row: 0, col: 0 },
          { color: 'blue', size: 'S', dir: 'U', row: 0, col: 1 },
        ],
      },
    };
    gc.loadLevel(cfg);

    const redCar = gc.getDispatchSource().listCars().find((c) => c.color === 'red')!;
    expect(gc.unlockItemFreeOnce('RainbowCar').ok).toBe(true);
    expect(gc.executeItem('RainbowCar', redCar.vehicleId).ok).toBe(true);
    expect(gc.getVehicle(redCar.vehicleId)?.color).toBe('rainbow');

    // 推进足够步数让万能车收光第 0 圈 4 颗蓝果离场并触发第 1 圈补位解锁
    for (let i = 0; i < 240; i++) gc.tick(0.03);

    // 奇迹验证：因为万能车(原红)吃了 4 颗蓝果，系统自动在外圈将 4 颗红果静默平衡为 4 颗蓝果，
    // 所以此时剩下唯一 1 辆蓝车恰好匹配补进内圈的 4 颗蓝果！
    expect(gc.getBoard().countRemainingByColor()).toEqual({ blue: 4 });
    const blueCar = gc.getDispatchSource().listCars().find((c) => c.color === 'blue')!;
    gc.clickDispatchVehicle(blueCar.vehicleId);
    for (let i = 0; i < 160 && gc.getStatus() === 'Running'; i++) gc.tick(0.03);

    expect(gc.getStatus()).toBe('Won');
    expect(gc.buildSnapshot().remainingTiles).toBe(0);
    expect(gc.buildSnapshot().remainingParkingCars).toBe(0);
  });

  it('7. 候车槽 5 基础槽 + 当前关看广告临时扩容 + 切关自动重置回 5 槽', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_1_CONFIG);
    expect(gc.getParkingSlots().slotCount).toBe(5);
    expect(gc.unlockExtraParkingSlotByAd()).toBe(true);
    expect(gc.unlockExtraParkingSlotByAd()).toBe(true);
    expect(gc.getParkingSlots().slotCount).toBe(7);

    gc.loadLevel(LEVEL_2_CONFIG);
    expect(gc.getParkingSlots().slotCount).toBe(5);
  });

  it('8. 四大道具商业化完整链路：0/3 上限、刷新转发、其余广告、第2次扣 60 钻与商店充值', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_2_CONFIG);

    expect(gc.getItemState('Refresh').freeUnlockMethod).toBe('share');
    expect(gc.getItemState('VipRemove').freeUnlockMethod).toBe('ad');
    expect(gc.getItemState('Sort').freeUnlockMethod).toBe('ad');
    expect(gc.getItemState('RainbowCar').freeUnlockMethod).toBe('ad');

    // 刷新 1/3
    expect(gc.unlockItemFreeOnce('Refresh').ok).toBe(true);
    expect(gc.executeItem('Refresh').ok).toBe(true);
    expect(gc.getItemState('Refresh').usedInLevel).toBe(1);

    // 排序 1/3
    expect(gc.unlockItemFreeOnce('Sort').ok).toBe(true);
    expect(gc.executeItem('Sort').ok).toBe(true);
    expect(gc.getItemState('Sort').usedInLevel).toBe(1);

    // 第 2 次排序需要 60 钻 -> 初始 30 钻不足触发 needTopUp -> 充值 +60 钻后购买成功并执行至 2/3
    expect(gc.buyItemWithDiamonds('Sort').needTopUp).toBe(true);
    expect(gc.purchaseDiamondPackage('pack_60').diamonds).toBe(90);
    expect(gc.buyItemWithDiamonds('Sort').ok).toBe(true);
    expect(gc.getDiamonds()).toBe(30);
    expect(gc.executeItem('Sort').ok).toBe(true);
    expect(gc.getItemState('Sort').usedInLevel).toBe(2);
  });

  it('9. 可选配置开关 enableThreeMerge=true 时支持候车区 3 辆同色车合并上轨', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const mergeCfg: LevelConfig = {
      ...LEVEL_1_CONFIG,
      levelId: 98,
      enableThreeMerge: true,
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [150], ringTileSizes: [38], tilesPerRing: 4 },
      initialRings: [['green', 'green', 'green', 'green']],
      parkingGrid: {
        rows: 1,
        cols: 3,
        cars: [
          { color: 'red', size: 'S', dir: 'U', row: 0, col: 0 },
          { color: 'red', size: 'S', dir: 'U', row: 0, col: 1 },
          { color: 'red', size: 'S', dir: 'U', row: 0, col: 2 },
        ],
      },
    };
    gc.loadLevel(mergeCfg);
    for (const c of gc.getDispatchSource().listCars()) gc.clickDispatchVehicle(c.vehicleId);
    for (let i = 0; i < 60; i++) gc.tick(0.03);
    expect(gc.getParkingSlots().occupiedCount()).toBe(0);
    expect(gc.buildSnapshot().onTrackCount).toBe(1);
  });

  it('10. 任务级幂等动画屏障 + EventBus 同次分发退订跳过', () => {
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(5);
    const t1 = guard.allocateTaskId();
    const t2 = guard.allocateTaskId();
    const tok = guard.openGroup(5, [101, 102], [t1, t2], 2.0);
    expect(guard.markTaskDone(5, tok, t1).closed).toBe(false);
    expect(guard.markTaskDone(5, tok, t1).closed).toBe(false);
    expect(guard.markTaskDone(4, tok, t2).closed).toBe(false);
    expect(guard.markTaskDone(5, tok, t2).closed).toBe(true);

    const bus = new EventBus<{ ping: number }>();
    const calls: string[] = [];
    let sub2: { unsubscribe(): void } | null = null;
    bus.subscribe('ping', () => {
      calls.push('sub1');
      sub2?.unsubscribe();
    });
    sub2 = bus.subscribe('ping', () => calls.push('skip'));
    bus.publish('ping', 1);
    expect(calls).toEqual(['sub1']);
  });

  it('11. 弧长区间扫描覆盖全部 34 个马蹄槽且升序 + 存档读档含 VIP/钻石往返一致', () => {
    const track = new OmegaRingTrackPath(LEVEL_2_CONFIG.board);
    const hits = track.scanContactIntervals(track.entryLength - 1, track.entryLength + track.ringLength + 1);
    expect(hits.length).toBe(34);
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

  it('12. AnimRegistry 退场逐节点停止动作并失效回调哨兵', () => {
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
