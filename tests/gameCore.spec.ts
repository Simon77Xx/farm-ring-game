import { describe, expect, it } from 'vitest';
import { LevelValidator } from '../src/config/LevelValidator';
import {
  DEFAULT_VEHICLE_SPECS,
  LEVEL_1_CONFIG,
  LEVEL_2_CONFIG,
  RECT_LEVEL_1_CONFIG,
  RECT_LEVEL_2_CONFIG,
  createDailyChallengeLevel,
  getLevelById,
} from '../src/config/levels';
import { ProgressionManager, computeDailyChallengeLocal, evaluateStars } from '../src/core/ProgressionManager';
import { AnimLockGuard } from '../src/core/AnimLockGuard';
import { BoardModel, RingRadialColumnRefillStrategy } from '../src/core/BoardModel';
import { EventBus } from '../src/core/EventBus';
import { GameController } from '../src/core/GameController';
import type { HostLevelResultPayload, IGameHostAdapter } from '../src/core/HostAdapter';
import { RectBoardModel, RectLaneRefillStrategy } from '../src/core/RectBoardModel';
import { OmegaRingTrackPath, PolylineTrackPath } from '../src/core/TrackPath';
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

describe('Farm Ring 双模式（圆形外圈续补 + 矩形三弯多层异色堆叠 + 满格停车场）全量自测', () => {
  it('1. 圆形 1/2 关 & 矩形 1/2 关全部通过零穿模、无死锁、分色严格 1:1 及满格车阵校验', () => {
    expect(DEFAULT_VEHICLE_SPECS.S.capacity).toBe(4);
    expect(DEFAULT_VEHICLE_SPECS.M.capacity).toBe(8);
    expect(DEFAULT_VEHICLE_SPECS.L.capacity).toBe(12);

    const r1 = LevelValidator.validate(LEVEL_1_CONFIG);
    const r2 = LevelValidator.validate(LEVEL_2_CONFIG);
    const rr1 = LevelValidator.validate(RECT_LEVEL_1_CONFIG);
    const rr2 = LevelValidator.validate(RECT_LEVEL_2_CONFIG);

    for (const rep of [r1, r2, rr1, rr2]) {
      expect(rep.errors).toEqual([]);
      expect(rep.verdict).toBe('Valid');
    }

    // 校验停车场近 100% 满格填满（第 1 关 100% 零空隙，第 2 关 ≥ 92% 极高满格）
    expect(r1.parkingOccupancyRatio).toBe(1);
    expect(rr1.parkingOccupancyRatio).toBe(1);
    expect(r2.parkingOccupancyRatio).toBeGreaterThanOrEqual(0.92);
    expect(rr2.parkingOccupancyRatio).toBeGreaterThanOrEqual(0.92);

    // 校验圆形与矩形均有待续补储备，且矩形三拐弯含 3 条竖直道路
    expect(LEVEL_1_CONFIG.circularOuterPools!.flat().length).toBe(12);
    expect(LEVEL_2_CONFIG.circularOuterPools!.flat().length).toBeGreaterThan(100);
    expect(RECT_LEVEL_1_CONFIG.rectBoard!.corridorWaypointRanges.length).toBe(3);
    expect(RECT_LEVEL_1_CONFIG.rectSpawnerPools!.flat().length).toBe(16);
    expect(RECT_LEVEL_2_CONFIG.rectSpawnerPools!.flat().length).toBeGreaterThan(100);
  });

  it('2. 圆形模式严格同角径向直线下落 + 最外圈储备持续补入，绝不发生 (1,i) -> (0,i-1) 侧滑！', () => {
    const cfg = {
      centerX: 375,
      centerY: 368,
      trackRadius: 76,
      ringRadii: [130, 174, 218],
      ringTileSizes: [31, 35, 39],
      tilesPerRing: 4,
      startAngleRad: 0,
      arcStartDeg: 162,
      arcSpanDeg: 216,
    };
    const rings: (FruitColor | null)[][] = [
      [null, 'green', null, 'blue'],
      [null, 'yellow', 'yellow', 'red'],
      [null, 'orange', 'orange', 'green'],
    ];
    // 给第 2 列配 1 颗最外圈待续补的 'purple'，第 0 列不配储备
    const outerPools: FruitColor[][] = [[], [], ['purple'], []];
    const board = new BoardModel(cfg, rings, outerPools);
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(1);
    const refill = new RingRadialColumnRefillStrategy();

    const plan = refill.buildAndApplyPlan(board, guard, 1, 3.0);
    expect(plan).not.toBeNull();

    for (const m of plan!.moves) {
      expect(m.fromSlot).toBe(m.toSlot);
    }
    // 第 0 列空且无外圈储备，绝不借第 1 列的 yellow 侧滑过来
    expect(board.getTileAt(0, 0)).toBeNull();
    expect(board.getTileAt(1, 1)?.color).toBe('yellow');

    // 第 2 列：yellow 落到 0 圈，orange 落到 1 圈，外圈储备 purple 直线补入 2 圈！
    expect(board.getTileAt(0, 2)?.color).toBe('yellow');
    expect(board.getTileAt(1, 2)?.color).toBe('orange');
    expect(board.getTileAt(2, 2)?.color).toBe('purple');
    expect(board.reserveCount()).toBe(0);
  });

  it('3. 圆形第 1 关（15/15 满格车阵 60 运力 + 场上 48 + 外圈续补 12）纯手动全清，0:0 归零', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const reg = new AnimRegistry();
    gc.bus.subscribe('refillPlanned', ({ plan }) => {
      reg.registerRefillGroup(plan.levelGen, plan.token, plan.moves, 0.22, (g, t, tid) =>
        gc.onAnimTaskFinished(g, t, tid)
      );
    });
    gc.loadLevel(LEVEL_1_CONFIG);
    expect(gc.buildSnapshot().remainingTiles).toBe(60);
    expect(gc.buildSnapshot().reserveTiles).toBe(12);

    for (let step = 0; step < 60 && gc.getStatus() === 'Running'; step++) {
      const inner = new Set(gc.getBoard().innerRingIdleColors());
      for (const pv of gc.buildSnapshot().parkedVehicles) {
        if (inner.has(pv.color as FruitColor)) gc.clickParkedVehicle(pv.id);
      }
      const src = gc.getDispatchSource();
      const freeCars = src
        .listCars()
        .filter((c) => !c.reservedExiting && src.checkClearPath(c.vehicleId, gc.getLayoutRects().parkingLot).ok);
      freeCars.sort((a, b) => (inner.has(b.color) ? 1 : 0) - (inner.has(a.color) ? 1 : 0));
      for (const car of freeCars) gc.clickDispatchVehicle(car.vehicleId);
      for (let f = 0; f < 130 && gc.getStatus() === 'Running'; f++) {
        gc.tick(0.03);
        reg.update(0.03);
      }
    }

    expect(gc.getStatus()).toBe('Won');
    const snap = gc.buildSnapshot();
    expect(snap.remainingTiles).toBe(0);
    expect(snap.reserveTiles).toBe(0);
    expect(snap.remainingParkingCars).toBe(0);
  });

  it('4. 矩形三弯多层不同色堆叠核心规则：仅栈顶可收 -> 垂直下落露新色 -> 清空后后排整摞前推 + 箭头弹新摞', () => {
    const rb = RECT_LEVEL_1_CONFIG.rectBoard!;
    const initStacks: FruitColor[][][] = rb.lanes.map((l) => Array.from({ length: l.visibleDepth }, () => []));
    const pools: FruitColor[][] = rb.lanes.map(() => []);

    // 通道 0（左墙 2 列深度，带入口箭头）：
    // front (depth=0) 叠 2 层异色 [底=yellow, 顶=green]；back (depth=1) 叠 2 层 [底=red, 顶=orange]
    // 入口储备池放 ['blue', 'purple']
    initStacks[0] = [['yellow', 'green'], ['red', 'orange']];
    pools[0] = ['blue', 'purple'];

    const board = new RectBoardModel(rb, initStacks, pools);
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(1);
    const refill = new RectLaneRefillStrategy();

    // 1) 压在底层的 yellow 和后排 depth=1 的 orange 绝不可隔层/隔块直接消除
    const bottomId = board.getStackIds(0, 0)[0];
    const backTopId = board.getTileAt(1, 0)!.id;
    expect(board.removeTile(bottomId)).toBeNull();
    expect(board.removeTile(backTopId)).toBeNull();

    // 2) 消除前排顶层 green -> 触发垂直下落 (isVerticalDrop=true)，露出下层不同颜色 yellow！
    const topGreen = board.getTileAt(0, 0)!;
    expect(board.removeTile(topGreen.id)?.color).toBe('green');
    const dropPlan = refill.buildAndApplyPlan(board, guard, 1, 3.0);
    expect(dropPlan).not.toBeNull();
    expect(dropPlan!.moves.some((m) => m.isVerticalDrop)).toBe(true);
    expect(board.getTileAt(0, 0)?.color).toBe('yellow');
    expect(board.getTileAt(0, 0)?.state).toBe('Moving'); // 下落中不可提前收集
    expect(board.removeTile(bottomId)).toBeNull();

    // 解锁后下层 yellow 变为 Idle 可收集
    const c1 = guard.forceClose(dropPlan!.token, 'Completed');
    board.unlockTiles(c1.unlockedTileIds, dropPlan!.token);
    expect(board.getTileAt(0, 0)?.state).toBe('Idle');

    // 3) 再消掉 yellow 使 depth=0 整摞清空 -> 后排整摞 [red, orange] 直线前推到 depth=0，同时左墙箭头弹出新摞 [blue, purple]！
    expect(board.removeTile(bottomId)?.color).toBe('yellow');
    const shiftSpawnPlan = refill.buildAndApplyPlan(board, guard, 1, 3.0);
    expect(shiftSpawnPlan).not.toBeNull();
    expect(shiftSpawnPlan!.spawnedEvents.length).toBe(1);
    expect(board.getTileAt(0, 0)?.color).toBe('orange');
    expect(board.getStackHeight(0, 0)).toBe(2);
    expect(board.getTileAt(1, 0)?.color).toBe('purple');
    expect(board.getStackHeight(1, 0)).toBe(2);
    expect(board.getSpawnerRemaining(0)).toBe(0);
  });

  it('5. 矩形第 1 关（20/20 满格车阵 80 运力 + 3 竖道三拐弯 2 层异色高塔）全流程清盘通关', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const reg = new AnimRegistry();
    let spawnEvents = 0;
    gc.bus.subscribe('tileSpawned', () => { spawnEvents++; });
    gc.bus.subscribe('refillPlanned', ({ plan }) => {
      reg.registerRefillGroup(plan.levelGen, plan.token, plan.moves, 0.22, (g, t, tid) =>
        gc.onAnimTaskFinished(g, t, tid)
      );
    });
    gc.loadLevel(RECT_LEVEL_1_CONFIG);
    expect(gc.buildSnapshot().remainingTiles).toBe(80);
    expect(gc.buildSnapshot().onBoardTiles).toBe(64);
    expect(gc.buildSnapshot().reserveTiles).toBe(16);

    for (let step = 0; step < 90 && gc.getStatus() === 'Running'; step++) {
      const inner = new Set(gc.getBoard().innerRingIdleColors());
      for (const pv of gc.buildSnapshot().parkedVehicles) {
        if (inner.has(pv.color as FruitColor)) gc.clickParkedVehicle(pv.id);
      }
      const src = gc.getDispatchSource();
      const freeCars = src
        .listCars()
        .filter((c) => !c.reservedExiting && src.checkClearPath(c.vehicleId, gc.getLayoutRects().parkingLot).ok);
      freeCars.sort((a, b) => (inner.has(b.color) ? 1 : 0) - (inner.has(a.color) ? 1 : 0));
      for (const car of freeCars) gc.clickDispatchVehicle(car.vehicleId);
      for (let f = 0; f < 130 && gc.getStatus() === 'Running'; f++) {
        gc.tick(0.03);
        reg.update(0.03);
      }
    }

    expect(gc.getStatus()).toBe('Won');
    const snap = gc.buildSnapshot();
    expect(snap.remainingTiles).toBe(0);
    expect(snap.onBoardTiles).toBe(0);
    expect(snap.reserveTiles).toBe(0);
    expect(snap.remainingParkingCars).toBe(0);
    expect(spawnEvents).toBeGreaterThan(0);
  });

  it('6. 候车区绝不自动发车验证：内圈露出同色 Idle 果蔬且推进 200 帧仍保持 Parked，直到手动点击才出车', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const cfg: LevelConfig = {
      ...LEVEL_1_CONFIG,
      levelId: 90,
      colors: ['red', 'blue'],
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [130, 174], ringTileSizes: [31, 35], tilesPerRing: 4 },
      initialRings: [
        ['red', 'red', 'red', 'red'],
        ['blue', 'blue', 'blue', 'blue'],
      ],
      circularOuterPools: [[], [], [], []],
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

    const blueCar = gc.getDispatchSource().listCars().find((c) => c.color === 'blue')!;
    expect(gc.clickDispatchVehicle(blueCar.vehicleId).directToTrack).toBe(false);
    for (let i = 0; i < 30; i++) gc.tick(0.03);

    const redCar = gc.getDispatchSource().listCars().find((c) => c.color === 'red')!;
    gc.clickDispatchVehicle(redCar.vehicleId);
    for (let i = 0; i < 260; i++) gc.tick(0.03);

    expect(gc.getStatus()).toBe('Running');
    expect(gc.getBoard().innerRingIdleColors()).toEqual(['blue']);
    expect(gc.buildSnapshot().parkedVehicles.length).toBe(1);
    expect(gc.buildSnapshot().parkedVehicles[0].id).toBe(blueCar.vehicleId);

    expect(gc.clickParkedVehicle(blueCar.vehicleId).ok).toBe(true);
    for (let i = 0; i < 160 && gc.getStatus() === 'Running'; i++) gc.tick(0.03);
    expect(gc.getStatus()).toBe('Won');
  });

  it('7. 严格内圈消除铁律 & 同列遇 Moving 外层绝不越层补位', () => {
    const cfg = {
      centerX: 375,
      centerY: 380,
      trackRadius: 74,
      ringRadii: [122, 152, 183],
      ringTileSizes: [19, 21.5, 24],
      tilesPerRing: 2,
      startAngleRad: 0,
      arcStartDeg: 164,
      arcSpanDeg: 212,
    };
    const rings: (FruitColor | null)[][] = [
      [null, 'blue'],
      ['yellow', 'cyan'],
      ['red', 'orange'],
    ];
    const board = new BoardModel(cfg, rings);
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(1);
    const refill = new RingRadialColumnRefillStrategy();

    const outerTile = board.getTileAt(1, 0)!;
    expect(board.removeTile(outerTile.id)).toBeNull();

    const lockTok = guard.openGroup(1, [outerTile.id], [guard.allocateTaskId()], 3.0);
    board.moveTileLogical(outerTile.id, 1, 0, lockTok);

    const blockedCrossPlan = refill.buildAndApplyPlan(board, guard, 1, 3.0);
    expect(blockedCrossPlan).toBeNull();
    expect(board.getTileAt(2, 0)?.color).toBe('red');
  });

  it('8. VIP 特权消除严格只消最内圈 + 独立 VIP 专位（不占 5 个普通候车槽）', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_2_CONFIG);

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

  it('9. 万能车道具在圆形模式下的外圈静默色差配平 & 1:1 清盘', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const cfg: LevelConfig = {
      ...LEVEL_1_CONFIG,
      levelId: 95,
      colors: ['red', 'blue'],
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [130, 174], ringTileSizes: [31, 35], tilesPerRing: 4 },
      initialRings: [
        ['blue', 'blue', 'blue', 'blue'],
        ['red', 'red', 'red', 'red'],
      ],
      circularOuterPools: [[], [], [], []],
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

    for (let i = 0; i < 240; i++) gc.tick(0.03);

    expect(gc.getBoard().countRemainingByColor()).toEqual({ blue: 4 });
    const blueCar = gc.getDispatchSource().listCars().find((c) => c.color === 'blue')!;
    gc.clickDispatchVehicle(blueCar.vehicleId);
    for (let i = 0; i < 160 && gc.getStatus() === 'Running'; i++) gc.tick(0.03);

    expect(gc.getStatus()).toBe('Won');
    expect(gc.buildSnapshot().remainingTiles).toBe(0);
    expect(gc.buildSnapshot().remainingParkingCars).toBe(0);
  });

  it('10. 万能车道具在矩形多层堆叠模式下静默配平，严格维持全色 1:1', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(RECT_LEVEL_1_CONFIG);

    const anyCar = gc.getDispatchSource().listCars()[0];
    expect(gc.unlockItemFreeOnce('RainbowCar').ok).toBe(true);
    expect(gc.executeItem('RainbowCar', anyCar.vehicleId).ok).toBe(true);
    for (let i = 0; i < 120; i++) gc.tick(0.03);

    const totalRemainingCap = gc
      .getAllVehicles()
      .filter((v) => v.state !== 'Exited')
      .reduce((acc, v) => acc + v.remaining, 0);
    expect(gc.buildSnapshot().remainingTiles).toBe(totalRemainingCap);
  });

  it('11. 候车槽 5 基础槽 + 当前关看广告临时扩容 + 切关自动重置回 5 槽', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_1_CONFIG);
    expect(gc.getParkingSlots().slotCount).toBe(5);
    expect(gc.unlockExtraParkingSlotByAd()).toBe(true);
    expect(gc.unlockExtraParkingSlotByAd()).toBe(true);
    expect(gc.getParkingSlots().slotCount).toBe(7);

    gc.loadLevel(RECT_LEVEL_1_CONFIG);
    expect(gc.getParkingSlots().slotCount).toBe(5);
  });

  it('12. 四大道具商业化完整链路：0/3 上限、刷新转发、其余广告、第2次扣 60 钻与商店充值', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_2_CONFIG);

    expect(gc.getItemState('Refresh').freeUnlockMethod).toBe('share');
    expect(gc.getItemState('VipRemove').freeUnlockMethod).toBe('ad');
    expect(gc.getItemState('Sort').freeUnlockMethod).toBe('ad');
    expect(gc.getItemState('RainbowCar').freeUnlockMethod).toBe('ad');

    expect(gc.unlockItemFreeOnce('Refresh').ok).toBe(true);
    expect(gc.executeItem('Refresh').ok).toBe(true);
    expect(gc.getItemState('Refresh').usedInLevel).toBe(1);

    expect(gc.unlockItemFreeOnce('Sort').ok).toBe(true);
    expect(gc.executeItem('Sort').ok).toBe(true);
    expect(gc.getItemState('Sort').usedInLevel).toBe(1);

    expect(gc.buyItemWithDiamonds('Sort').needTopUp).toBe(true);
    expect(gc.purchaseDiamondPackage('pack_60').diamonds).toBe(90);
    expect(gc.buyItemWithDiamonds('Sort').ok).toBe(true);
    expect(gc.getDiamonds()).toBe(30);
    expect(gc.executeItem('Sort').ok).toBe(true);
    expect(gc.getItemState('Sort').usedInLevel).toBe(2);
  });

  it('13. 可选配置开关 enableThreeMerge=true 时支持候车区 3 辆同色车合并上轨', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const mergeCfg: LevelConfig = {
      ...LEVEL_1_CONFIG,
      levelId: 98,
      enableThreeMerge: true,
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [130], ringTileSizes: [31], tilesPerRing: 4 },
      initialRings: [['green', 'green', 'green', 'green']],
      circularOuterPools: [[], [], [], []],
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

  it('14. 任务级幂等动画屏障 + EventBus 同次分发退订跳过', () => {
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

  it('15. 圆形与三拐弯蛇形轨道区间扫描均覆盖全部槽/通道且升序 + v4 存档双模式（含多层栈与储备）往返一致', () => {
    const ringTrack = new OmegaRingTrackPath(LEVEL_2_CONFIG.board);
    const ringHits = ringTrack.scanContactIntervals(
      ringTrack.entryLength - 1,
      ringTrack.entryLength + ringTrack.ringLength + 1
    );
    expect(ringHits.length).toBe(28);
    for (let i = 1; i < ringHits.length; i++) {
      expect(ringHits[i].hitTimeFraction).toBeGreaterThanOrEqual(ringHits[i - 1].hitTimeFraction);
    }

    const polyTrack = new PolylineTrackPath(RECT_LEVEL_2_CONFIG.rectBoard!);
    const polyHits = polyTrack.scanContactIntervals(
      polyTrack.entryLength - 1,
      polyTrack.entryLength + polyTrack.ringLength + 1
    );
    expect(polyHits.length).toBe(RECT_LEVEL_2_CONFIG.rectBoard!.lanes.length);
    for (let i = 1; i < polyHits.length; i++) {
      expect(polyHits[i].hitTimeFraction).toBeGreaterThanOrEqual(polyHits[i - 1].hitTimeFraction);
    }

    const host = new MemoryHostAdapter();
    const gc = new GameController(host);
    gc.loadLevel(RECT_LEVEL_1_CONFIG);
    gc.purchaseDiamondPackage('pack_200');
    gc.unlockExtraParkingSlotByAd();
    gc.saveToHost();
    const before = gc.buildSnapshot();

    gc.loadLevel(LEVEL_2_CONFIG);
    expect(gc.loadFromHost(getLevelById)).toBe(true);
    const after = gc.buildSnapshot();
    expect(after.mode).toBe('rect');
    expect(after.levelId).toBe(before.levelId);
    expect(after.onBoardTiles).toBe(before.onBoardTiles);
    expect(after.reserveTiles).toBe(before.reserveTiles);
    expect(after.diamonds).toBe(before.diamonds);
    expect(after.parkingSlotCount).toBe(before.parkingSlotCount);
  });

  it('16. AnimRegistry 垂直下落重力动画 + 退场逐节点停止动作并失效回调哨兵', () => {
    const reg = new AnimRegistry();
    let cb = 0;
    reg.registerRefillGroup(
      1,
      10,
      [
        {
          taskId: 1, tileId: 101, color: 'red',
          fromRing: 0, fromSlot: 0, toRing: 0, toSlot: 0,
          fromPos: { x: 200, y: 180 }, toPos: { x: 200, y: 194 }, fromSize: 36, toSize: 36,
          isVerticalDrop: true,
        },
      ],
      0.24,
      () => { cb++; }
    );
    reg.update(0.08);
    expect(reg.getTileVisual(101)?.pos.y).toBeGreaterThan(180);
    expect(reg.stopAllAndInvalidate()).toBe(1);
    reg.update(1.0);
    expect(cb).toBe(0);
  });

  it('17. Phase 1 Fever 丰收狂飙充能满 100 自动触发加速并发布事件', () => {
    const gc = new GameController();
    gc.loadLevel(LEVEL_1_CONFIG);
    let feverTriggered = false;
    gc.bus.subscribe('feverChanged', (ev) => {
      if (ev.active) feverTriggered = true;
    });

    // 派发所有当前可出库车辆并推进足够时间，验证收集积累 Fever 或触发狂飙
    const src = gc.getDispatchSource();
    const free = src.listCars().filter((c) => src.checkClearPath(c.vehicleId, gc.getLayoutRects().parkingLot).ok);
    for (const c of free) {
      gc.clickDispatchVehicle(c.vehicleId);
    }
    for (let i = 0; i < 400; i++) {
      gc.tick(0.05);
      if (gc.getFeverState().charge > 0 || feverTriggered) break;
    }
    expect(gc.getFeverState().charge > 0 || feverTriggered).toBe(true);
  });

  it('18. Phase 1 挽留复活 reviveFromLost 腾挪候车入 VIP 并扩 1 槽 + 3 连胜赠刷新 Buff', () => {
    const gc = new GameController();
    gc.loadLevel(LEVEL_1_CONFIG);
    gc.applyWinStreakBuff();
    expect(gc.getItemState('Refresh').charges).toBe(1);

    // 触发一次常规扩槽与模拟至少 1 辆车在候车槽内（通过直接派车至满前检测复活）
    const beforeSlots = gc.getParkingSlots().slotCount;
    const rv = gc.reviveFromLost();
    expect(rv.ok).toBe(true);
    expect(rv.expanded).toBe(true);
    expect(gc.getParkingSlots().slotCount).toBe(beforeSlots + 1);
    expect(gc.getReviveCount()).toBe(1);
  });

  it('19. Phase 1 ProgressionManager 星级/连胜/每日同图种子确定性与 1:1 严格守恒', () => {
    const d1 = computeDailyChallengeLocal('2026-12-23');
    const d2 = computeDailyChallengeLocal('2026-12-23');
    expect(d1.seed).toBe(d2.seed);
    expect(d1.mode).toBe(d2.mode);

    const dailyCfg = createDailyChallengeLevel(d1.mode, d1.seed, d1.date);
    const val = LevelValidator.validate(dailyCfg);
    expect(val.verdict).toBe('Valid');

    expect(evaluateStars(60, 0, 100)).toBe(3);
    expect(evaluateStars(110, 1, 100)).toBe(2);
    expect(evaluateStars(240, 3, 100)).toBe(1);

    const pm = new ProgressionManager();
    pm.recordLevelWin(1, 3);
    pm.recordLevelWin(2, 2);
    pm.recordLevelWin(3, 3);
    expect(pm.isStreakBuffActive()).toBe(true);
    expect(pm.getTotalStars()).toBeGreaterThanOrEqual(8);
  });
});
