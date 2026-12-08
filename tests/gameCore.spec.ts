import { describe, expect, it } from 'vitest';
import { LevelValidator } from '../src/config/LevelValidator';
import {
  DEFAULT_VEHICLE_SPECS,
  LEVEL_1_CONFIG,
  LEVEL_2_CONFIG,
  RECT_LEVEL_1_CONFIG,
  RECT_LEVEL_2_CONFIG,
  getLevelById,
} from '../src/config/levels';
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

describe('Farm Ring 双模式（圆形 + 矩形折线）核心逻辑与 1:1 全量自测', () => {
  it('1. 圆形 1/2 关 & 矩形 1/2 关全部通过零穿模、无死锁、分色严格 1:1 校验', () => {
    expect(DEFAULT_VEHICLE_SPECS.S.capacity).toBe(4);
    expect(DEFAULT_VEHICLE_SPECS.M.capacity).toBe(8);
    expect(DEFAULT_VEHICLE_SPECS.L.capacity).toBe(12);

    for (const cfg of [LEVEL_1_CONFIG, LEVEL_2_CONFIG, RECT_LEVEL_1_CONFIG, RECT_LEVEL_2_CONFIG]) {
      const rep = LevelValidator.validate(cfg);
      expect(rep.errors).toEqual([]);
      expect(rep.verdict).toBe('Valid');
      expect(cfg.enableThreeMerge).toBe(false);
    }

    expect(LEVEL_1_CONFIG.initialRings.length).toBe(3);
    expect(LEVEL_2_CONFIG.initialRings.length).toBe(8);
    expect(LEVEL_2_CONFIG.colors).toContain('cyan');
    expect(LEVEL_2_CONFIG.colors).toContain('brown');
    expect(RECT_LEVEL_1_CONFIG.rectSpawnerPools!.flat().length).toBeGreaterThan(0);
    expect(RECT_LEVEL_2_CONFIG.rectSpawnerPools!.flat().length).toBeGreaterThan(100);
  });

  it('2. 圆形模式最大 Bug 防护：严格同角径向直线下落，绝不发生 (1,i) -> (0,i-1) 侧滑！', () => {
    const cfg = {
      centerX: 375,
      centerY: 350,
      trackRadius: 78,
      ringRadii: [134, 176, 220],
      ringTileSizes: [30, 34, 38],
      tilesPerRing: 4,
      startAngleRad: 0,
      arcStartDeg: 162,
      arcSpanDeg: 216,
    };
    // 复现用户反馈场景：
    // (0, 0) 被消除为空，且 (1, 0) 和 (2, 0) 也为空；
    // (0, 1) 未被消除，且 (1, 1) 是黄色果蔬、(2, 1) 是橙色果蔬；
    // (0, 2) 被消除为空，(1, 2) 为黄色，(2, 2) 为橙色。
    const rings: (FruitColor | null)[][] = [
      [null, 'green', null, 'blue'],
      [null, 'yellow', 'yellow', 'red'],
      [null, 'orange', 'orange', 'green'],
    ];
    const board = new BoardModel(cfg, rings);
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(1);
    const refill = new RingRadialColumnRefillStrategy();

    const plan = refill.buildAndApplyPlan(board, guard, 1, 3.0);
    expect(plan).not.toBeNull();

    // 关键硬断言：所有移动步骤必须满足 fromSlot === toSlot（严格径向直线，零侧滑！）
    for (const m of plan!.moves) {
      expect(m.fromSlot).toBe(m.toSlot);
    }
    // (0, 0) 所在列无外圈果蔬，必须保持为空！绝不能把 (1, 1) 的 yellow 侧滑过来！
    expect(board.getTileAt(0, 0)).toBeNull();
    expect(board.getTileAt(1, 1)?.color).toBe('yellow');
    expect(board.getTileAt(2, 1)?.color).toBe('orange');

    // (0, 2) 所在列：由 (1, 2) yellow 直线下落到 (0, 2)，再由 (2, 2) orange 直线下落到 (1, 2)
    expect(board.getTileAt(0, 2)?.color).toBe('yellow');
    expect(board.getTileAt(1, 2)?.color).toBe('orange');
    expect(board.getTileAt(2, 2)).toBeNull();
  });

  it('3. 圆形第 1 关（含 S/M/L 大巴 48 果）纯手动发车全清通关，车果 0:0 归零', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const reg = new AnimRegistry();
    gc.bus.subscribe('refillPlanned', ({ plan }) => {
      reg.registerRefillGroup(plan.levelGen, plan.token, plan.moves, 0.24, (g, t, tid) =>
        gc.onAnimTaskFinished(g, t, tid)
      );
    });
    gc.loadLevel(LEVEL_1_CONFIG);

    for (let step = 0; step < 50 && gc.getStatus() === 'Running'; step++) {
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
      for (let f = 0; f < 120 && gc.getStatus() === 'Running'; f++) {
        gc.tick(0.03);
        reg.update(0.03);
      }
    }

    expect(gc.getStatus()).toBe('Won');
    const snap = gc.buildSnapshot();
    expect(snap.remainingTiles).toBe(0);
    expect(snap.remainingParkingCars).toBe(0);
    expect(snap.parkedVehicles.length).toBe(0);
    expect(snap.onTrackCount).toBe(0);
  });

  it('4. 矩形模式严格规则验证：仅直接接触道路(depth=0)可收 + 同行直线推进不跨行 + 箭头候选池按序弹出 + 动画屏障解锁', () => {
    const rb = RECT_LEVEL_1_CONFIG.rectBoard!;
    const lane0 = rb.lanes[0];
    const D = lane0.visibleDepth;
    const initLanes: (FruitColor | null)[][] = rb.lanes.map(() => []);
    const pools: FruitColor[][] = rb.lanes.map(() => []);

    // 仅给第 0 条通道铺满绿色并在入口候选池放入 ['blue', 'red']；第 1 条通道铺满黄色
    initLanes[0] = Array<FruitColor>(D).fill('green');
    pools[0] = ['blue', 'red'];
    initLanes[1] = Array<FruitColor>(rb.lanes[1].visibleDepth).fill('yellow');

    const board = new RectBoardModel(rb, initLanes, pools);
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(1);
    const refill = new RectLaneRefillStrategy();

    // 1) 后排 depth >= 1 隔着果蔬绝不可直接收集
    const backTile = board.getTileAt(1, 0)!;
    expect(board.removeTile(backTile.id)).toBeNull();

    // 2) 前排直接接触道路的 depth=0 绿果可收
    const frontTile = board.getTileAt(0, 0)!;
    const oldSecondId = backTile.id;
    expect(board.removeTile(frontTile.id)?.color).toBe('green');

    // 3) 触发补位：同行后排直线推入 + 入口箭头顺序弹出队头 'blue'，绝不跨行抓 lane 1 的 yellow！
    const plan = refill.buildAndApplyPlan(board, guard, 1, 3.0);
    expect(plan).not.toBeNull();
    expect(plan!.spawnedEvents.length).toBe(1);
    expect(plan!.spawnedEvents[0].color).toBe('blue');
    expect(plan!.spawnedEvents[0].laneIndex).toBe(0);

    // 所有移动与弹出均严格在同一通道 laneIndex=0，绝不跨行，且已有块保色为 green
    for (const m of plan!.moves) {
      expect(m.fromSlot).toBe(0);
      expect(m.toSlot).toBe(0);
    }
    expect(board.getTileAt(0, 0)?.id).toBe(oldSecondId);
    expect(board.getTileAt(0, 0)?.color).toBe('green');
    expect(board.getTileAt(D - 1, 0)?.color).toBe('blue');
    expect(board.getSpawnerRemaining(0)).toBe(1); // 剩余 'red'

    // 4) 动画未结束前，新落位与新弹出块均处于 Moving，不可被提前收集
    expect(board.getTileAt(0, 0)?.state).toBe('Moving');
    expect(board.removeTile(oldSecondId)).toBeNull();

    // 5) 动画组关闭后全部解锁为 Idle 开放收集
    const closed = guard.forceClose(plan!.token, 'Completed');
    board.unlockTiles(closed.unlockedTileIds, plan!.token);
    expect(board.getTileAt(0, 0)?.state).toBe('Idle');
    expect(board.getTileAt(D - 1, 0)?.state).toBe('Idle');
  });

  it('5. 矩形第 1 关全流程清盘通关：入口储备全部弹出并清空，车果 0:0 严格守恒', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const reg = new AnimRegistry();
    let spawnEvents = 0;
    gc.bus.subscribe('tileSpawned', () => { spawnEvents++; });
    gc.bus.subscribe('refillPlanned', ({ plan }) => {
      reg.registerRefillGroup(plan.levelGen, plan.token, plan.moves, 0.24, (g, t, tid) =>
        gc.onAnimTaskFinished(g, t, tid)
      );
    });
    gc.loadLevel(RECT_LEVEL_1_CONFIG);

    const initReserve = gc.buildSnapshot().reserveTiles;
    expect(initReserve).toBeGreaterThan(0);

    for (let step = 0; step < 80 && gc.getStatus() === 'Running'; step++) {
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
    expect(spawnEvents).toBe(initReserve);
  });

  it('6. 候车区绝不自动发车验证：内圈露出同色 Idle 果蔬且推进 200 帧仍保持 Parked，直到手动点击才出车', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const cfg: LevelConfig = {
      ...LEVEL_1_CONFIG,
      levelId: 90,
      colors: ['red', 'blue'],
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [142, 184], ringTileSizes: [34, 38], tilesPerRing: 4 },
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
      ringRadii: [122, 145, 169],
      ringTileSizes: [18, 20, 22],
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

    // (1,0) 正处于 Moving 时，绝不能跳过 (1,0) 去抓取 (2,0) 的 red！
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
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [142, 184], ringTileSizes: [34, 38], tilesPerRing: 4 },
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

    for (let i = 0; i < 240; i++) gc.tick(0.03);

    expect(gc.getBoard().countRemainingByColor()).toEqual({ blue: 4 });
    const blueCar = gc.getDispatchSource().listCars().find((c) => c.color === 'blue')!;
    gc.clickDispatchVehicle(blueCar.vehicleId);
    for (let i = 0; i < 160 && gc.getStatus() === 'Running'; i++) gc.tick(0.03);

    expect(gc.getStatus()).toBe('Won');
    expect(gc.buildSnapshot().remainingTiles).toBe(0);
    expect(gc.buildSnapshot().remainingParkingCars).toBe(0);
  });

  it('10. 万能车道具在矩形模式下优先在候选池深处静默配平，严格维持全色 1:1', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(RECT_LEVEL_1_CONFIG);

    const anyCar = gc.getDispatchSource().listCars()[0];
    expect(gc.unlockItemFreeOnce('RainbowCar').ok).toBe(true);
    expect(gc.executeItem('RainbowCar', anyCar.vehicleId).ok).toBe(true);
    for (let i = 0; i < 120; i++) gc.tick(0.03);

    // 校验总剩余果蔬 === 所有未离场车辆剩余运力总和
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
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [142], ringTileSizes: [34], tilesPerRing: 4 },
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

  it('15. 圆形与 Z 字折线轨道区间扫描均覆盖全部槽/通道且升序 + v4 存档双模式（含矩形储备）往返一致', () => {
    const ringTrack = new OmegaRingTrackPath(LEVEL_2_CONFIG.board);
    const ringHits = ringTrack.scanContactIntervals(
      ringTrack.entryLength - 1,
      ringTrack.entryLength + ringTrack.ringLength + 1
    );
    expect(ringHits.length).toBe(34);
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
    expect(after.reserveTiles).toBe(before.reserveTiles);
    expect(after.diamonds).toBe(before.diamonds);
    expect(after.parkingSlotCount).toBe(before.parkingSlotCount);
  });

  it('16. AnimRegistry 退场逐节点停止动作并失效回调哨兵', () => {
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
          isSpawn: true, delaySec: 0.08,
        },
      ],
      0.3,
      () => { cb++; }
    );
    expect(reg.getTileVisual(101)?.hidden).toBe(true);
    expect(reg.stopAllAndInvalidate()).toBe(1);
    reg.update(1.0);
    expect(cb).toBe(0);
  });
});
