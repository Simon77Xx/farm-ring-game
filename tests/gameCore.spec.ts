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
import {
  BoardModel,
  RadialStraightRefillStrategy,
  RingNearFirstRefillStrategy,
} from '../src/core/BoardModel';
import { EventBus } from '../src/core/EventBus';
import { GameController } from '../src/core/GameController';
import type { HostLevelResultPayload, IGameHostAdapter } from '../src/core/HostAdapter';
import { RectBoardModel, RectLineRefillStrategy } from '../src/core/RectBoardModel';
import { OmegaRingTrackPath, PolylineTrackPath } from '../src/core/TrackPath';
import type { FruitColor, LevelConfig, RectBoardConfig } from '../src/core/types';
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

describe('Farm Ring 双模式（圆形 + 矩形）核心逻辑、防侧滑与 1:1 守恒全量自测', () => {
  it('1. 圆形第1关(32果6车)与第2关(8圈9色含cyan/brown 272果 + 9×10 42车)均通过严格1:1校验', () => {
    expect(DEFAULT_VEHICLE_SPECS.S.capacity).toBe(4);
    expect(DEFAULT_VEHICLE_SPECS.M.capacity).toBe(8);
    expect(DEFAULT_VEHICLE_SPECS.L.capacity).toBe(12);

    const r1 = LevelValidator.validate(LEVEL_1_CONFIG);
    expect(r1.errors).toEqual([]);
    expect(r1.verdict).toBe('Valid');
    expect(LEVEL_1_CONFIG.boardMode).toBe('circular');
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

  it('2. 圆形第1关纯手动发车全清通关：候车区不自动发车，手点后车与果蔬 0:0 精准归零', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_1_CONFIG);

    for (let step = 0; step < 35 && gc.getStatus() === 'Running'; step++) {
      const inner = new Set(gc.getBoard().innerRingIdleColors());
      for (const pv of gc.buildSnapshot().parkedVehicles) {
        if (inner.has(pv.color as FruitColor)) {
          gc.clickParkedVehicle(pv.id);
        }
      }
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

  it('3. 圆形严格同角径向直线下落防侧滑验证：绝不从隔壁角位 (1, i±1) 侧滑借果', () => {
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
    // slot 0: 有 (1,0)=yellow 和 (2,0)=red -> 只能同列直落到 (0,0)/(1,0)
    // slot 1: 第 0,1,2 圈全空（假设已被同列吃空） -> 旁边的 (1,2)=green 绝不能侧滑补到 (0,1)!
    const rings: (FruitColor | null)[][] = [
      [null, null, 'blue', 'blue'],
      ['yellow', null, 'green', null],
      ['red', null, null, null],
    ];
    const board = new BoardModel(cfg, rings);
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(1);
    const radial = new RadialStraightRefillStrategy();

    const plan = radial.buildAndApplyPlan(board, guard, 1, 3.0)!;
    expect(plan).not.toBeNull();
    expect(plan.spawns).toEqual([]);
    for (const m of plan.moves) {
      expect(m.fromSlot).toBe(m.toSlot);
      expect(m.fromRing).toBeGreaterThan(m.toRing);
    }

    // (0,0) 由 (1,0) yellow 直落填充；(1,0) 由 (2,0) red 直落填充
    expect(board.getTileAt(0, 0)?.color).toBe('yellow');
    expect(board.getTileAt(1, 0)?.color).toBe('red');
    // 铁律：(0,1) 与 (1,1) 保持空位，旁边的 (1,2) green 纹丝不动留在原角位！
    expect(board.getTileAt(0, 1)).toBeNull();
    expect(board.getTileAt(1, 1)).toBeNull();
    expect(board.getTileAt(1, 2)?.color).toBe('green');
  });

  it('4. 候车区绝不自动发车验证：内圈露出同色 Idle 果蔬且推进 200 帧仍保持 Parked，直到手动点击才出车', () => {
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

  it('5. 严格内圈消除铁律 & 绝不跨 Moving 外层越层补位 Bug 防护', () => {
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

    const outerTile = board.getTileAt(1, 0)!;
    expect(board.removeTile(outerTile.id)).toBeNull();

    // 让第 0 射线的 (1,0) 处于 Moving 状态，RadialStraightRefillStrategy 绝不能让第 0 射线越层抓 (2,0)！
    // 同时 (1,1)->(0,1) 仅在自身第 1 射线直线下落，绝不跨射线干涉 slot 0！
    const lockTok = guard.openGroup(1, [outerTile.id], [guard.allocateTaskId()], 3.0);
    board.moveTileLogical(outerTile.id, 1, 0, lockTok);
    const blockedRadial = new RadialStraightRefillStrategy().buildAndApplyPlan(board, guard, 1, 3.0);
    if (blockedRadial) {
      expect(blockedRadial.moves.every((m) => m.fromSlot === 1 && m.toSlot === 1)).toBe(true);
    }
    expect(board.getTileAt(0, 0)).toBeNull();
    expect(board.getTileAt(2, 0)?.color).toBe('red');

    // RingNearFirst 扩展策略也同样禁止跨越有 Moving 的外层
    const t1 = board.getTileAt(1, 1)!;
    const t2 = board.getTileAt(1, 2)!;
    const t3 = board.getTileAt(1, 3)!;
    board.moveTileLogical(t1.id, 1, 1, lockTok);
    board.moveTileLogical(t2.id, 1, 2, lockTok);
    board.moveTileLogical(t3.id, 1, 3, lockTok);
    expect(new RingNearFirstRefillStrategy().buildAndApplyPlan(board, guard, 1, 3.0)).toBeNull();
  });

  it('6. VIP 特权消除严格只消最内圈 + 独立 VIP 专位（不占 5 个普通候车槽）', () => {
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

  it('7. 圆形万能车道具原地变身 + 外圈静默色差配平 + 全程 1:1 严格守恒压测', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const cfg: LevelConfig = {
      ...LEVEL_1_CONFIG,
      levelId: 95,
      colors: ['red', 'blue'],
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [150, 204], ringTileSizes: [38, 42], tilesPerRing: 4 },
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

  it('8. 候车槽 5 基础槽 + 当前关看广告临时扩容 + 切关自动重置回 5 槽', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_1_CONFIG);
    expect(gc.getParkingSlots().slotCount).toBe(5);
    expect(gc.unlockExtraParkingSlotByAd()).toBe(true);
    expect(gc.unlockExtraParkingSlotByAd()).toBe(true);
    expect(gc.getParkingSlots().slotCount).toBe(7);

    gc.loadLevel(LEVEL_2_CONFIG);
    expect(gc.getParkingSlots().slotCount).toBe(5);
  });

  it('9. 四大道具商业化完整链路：0/3 上限、刷新转发、其余广告、第2次扣 60 钻与商店充值', () => {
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

  it('10. 可选配置开关 enableThreeMerge=true 时支持候车区 3 辆同色车合并上轨', () => {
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

  it('11. 任务级幂等动画屏障 + EventBus 同次分发退订跳过', () => {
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

  it('12. 圆形弧长区间扫描覆盖全部 34 个马蹄槽 + AnimRegistry 退场逐节点停止与哨兵保护', () => {
    const track = new OmegaRingTrackPath(LEVEL_2_CONFIG.board);
    const hits = track.scanContactIntervals(track.entryLength - 1, track.entryLength + track.ringLength + 1);
    expect(hits.length).toBe(34);
    for (let i = 1; i < hits.length; i++) {
      expect(hits[i].hitTimeFraction).toBeGreaterThanOrEqual(hits[i - 1].hitTimeFraction);
    }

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

  // ======================= 矩形模式新增测试 (13 ~ 18) =======================

  it('13. 矩形第1关(48=36+12)与第2关(216=108+108, 9色含cyan/brown)通过几何零穿模与1:1校验', () => {
    const r1 = LevelValidator.validate(RECT_LEVEL_1_CONFIG);
    expect(r1.errors).toEqual([]);
    expect(r1.verdict).toBe('Valid');
    expect(RECT_LEVEL_1_CONFIG.boardMode).toBe('rect');

    const r2 = LevelValidator.validate(RECT_LEVEL_2_CONFIG);
    expect(r2.errors).toEqual([]);
    expect(r2.verdict).toBe('Valid');
    expect(RECT_LEVEL_2_CONFIG.colors).toContain('cyan');
    expect(RECT_LEVEL_2_CONFIG.colors).toContain('brown');

    const track1 = new PolylineTrackPath(RECT_LEVEL_1_CONFIG.rectBoard!);
    const hits1 = track1.scanContactIntervals(track1.entryLength - 1, track1.entryLength + track1.ringLength + 1);
    expect(hits1.length).toBe(RECT_LEVEL_1_CONFIG.rectBoard!.lanes.length);
  });

  it('14. 矩形直线平移、Move/Spawn分离、严格前排可消与无箭头队列不补位验证', () => {
    const rb: RectBoardConfig = {
      originX: 100,
      originY: 100,
      cellSize: 50,
      tileSize: 42,
      rows: 2,
      cols: 7,
      roadSpanCols: 3,
      roadWidth: 56,
      roadStartCols: [2, 2],
      lanes: [
        { laneIndex: 0, row: 0, side: 'left', cells: 2, hasSpawner: true },
        { laneIndex: 1, row: 0, side: 'right', cells: 2, hasSpawner: false },
        { laneIndex: 2, row: 1, side: 'left', cells: 2, hasSpawner: false },
        { laneIndex: 3, row: 1, side: 'right', cells: 2, hasSpawner: false },
      ],
    };
    const board = new RectBoardModel(
      rb,
      [
        ['green', 'yellow'],
        ['orange', 'red'],
        ['blue', 'blue'],
        ['purple', 'purple'],
      ],
      [['blue', 'cyan'], [], [], []]
    );
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(1);

    // 隔块不可收：depth=1 的 yellow 与 red 不可直接 removeTile
    expect(board.removeTile(board.getTileAt(1, 0)!.id)).toBeNull();
    expect(board.removeTile(board.getTileAt(1, 1)!.id)).toBeNull();

    // 仅消掉各自 depth=0 的贴路果蔬（lane 0 的 green 与 lane 1 的 orange）
    expect(board.removeTile(board.getTileAt(0, 0)!.id)?.color).toBe('green');
    expect(board.removeTile(board.getTileAt(0, 1)!.id)?.color).toBe('orange');

    const plan = new RectLineRefillStrategy().buildAndApplyPlan(board, guard, 1, 3.0)!;
    expect(plan).not.toBeNull();
    // 已有方块直线前移（lane 0: yellow->0, lane 1: red->0）
    expect(plan.moves.length).toBe(2);
    for (const m of plan.moves) {
      expect(m.fromSlot).toBe(m.toSlot);
      expect(m.toRing).toBe(0);
    }
    // 只有带箭头的 lane 0 从储备池顺序弹出第一颗 'blue'，无箭头 lane 1 不产生新生！
    expect(plan.spawns.length).toBe(1);
    expect(plan.spawns[0].laneIndex).toBe(0);
    expect(plan.spawns[0].toDepth).toBe(1);
    expect(plan.spawns[0].color).toBe('blue');
    expect(board.getReserveCount(0)).toBe(1);
    expect(board.peekNextReserve(0)).toBe('cyan');

    // 动画锁定未结束前新移动/新生的果蔬均处于 Moving，绝不允许抢消
    expect(board.getTileAt(0, 0)?.state).toBe('Moving');
    expect(board.getTileAt(1, 0)?.state).toBe('Moving');
    expect(board.getTileAt(0, 1)?.state).toBe('Moving');
    expect(board.getTileAt(1, 1)).toBeNull(); // 无箭头尾部留空！
    expect(board.removeTile(board.getTileAt(0, 0)!.id)).toBeNull();

    // 动画组全部完成后统一解锁为 Idle
    const allTileIds = [...plan.moves.map((m) => m.tileId), ...plan.spawns.map((s) => s.tileId)];
    board.unlockTiles(allTileIds, plan.token);
    expect(board.getTileAt(0, 0)?.state).toBe('Idle');
    expect(board.getTileAt(1, 0)?.state).toBe('Idle');
    expect(board.getTileAt(0, 1)?.state).toBe('Idle');
  });

  it('15. 矩形第1关全手动通关：可见与箭头储备共48果 + 8车（含大中小）0:0 精准归零', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(RECT_LEVEL_1_CONFIG);
    expect(gc.buildSnapshot().boardMode).toBe('rect');
    expect(gc.buildSnapshot().visibleRemainingTiles).toBe(36);
    expect(gc.buildSnapshot().reserveRemainingTiles).toBe(12);
    expect(gc.buildSnapshot().remainingTiles).toBe(48);

    for (let step = 0; step < 50 && gc.getStatus() === 'Running'; step++) {
      const inner = new Set(gc.getBoard().innerRingIdleColors());
      for (const pv of gc.buildSnapshot().parkedVehicles) {
        if (inner.has(pv.color as FruitColor)) {
          gc.clickParkedVehicle(pv.id);
        }
      }
      const src = gc.getDispatchSource();
      const freeCars = src
        .listCars()
        .filter((c) => !c.reservedExiting && src.checkClearPath(c.vehicleId, gc.getLayoutRects().parkingLot).ok);
      freeCars.sort((a, b) => (inner.has(b.color) ? 1 : 0) - (inner.has(a.color) ? 1 : 0));
      for (const car of freeCars) {
        gc.clickDispatchVehicle(car.vehicleId);
      }
      for (let f = 0; f < 130 && gc.getStatus() === 'Running'; f++) {
        gc.tick(0.03);
      }
    }

    expect(gc.getStatus()).toBe('Won');
    const snap = gc.buildSnapshot();
    expect(snap.visibleRemainingTiles).toBe(0);
    expect(snap.reserveRemainingTiles).toBe(0);
    expect(snap.remainingTiles).toBe(0);
    expect(snap.remainingParkingCars).toBe(0);
    expect(snap.parkedVehicles.length).toBe(0);
    expect(snap.onTrackCount).toBe(0);
  });

  it('16. 矩形万能车优先从箭头储备池静默配平 1:1 供需，保证清盘不剩车', () => {
    const gc = new GameController(new MemoryHostAdapter());
    const rb: RectBoardConfig = {
      originX: 100,
      originY: 100,
      cellSize: 50,
      tileSize: 42,
      rows: 2,
      cols: 7,
      roadSpanCols: 3,
      roadWidth: 56,
      roadStartCols: [2, 2],
      lanes: [
        { laneIndex: 0, row: 0, side: 'left', cells: 2, hasSpawner: true },
        { laneIndex: 1, row: 0, side: 'right', cells: 2, hasSpawner: false },
        { laneIndex: 2, row: 1, side: 'left', cells: 2, hasSpawner: false },
        { laneIndex: 3, row: 1, side: 'right', cells: 2, hasSpawner: false },
      ],
    };
    // 总果蔬 8 颗：前排全是 blue(4颗)，里排+储备有 red(4颗)；把 red 车变万能吃掉 blue -> 储备与里排的 red 自动配平成 blue！
    const cfg: LevelConfig = {
      ...RECT_LEVEL_1_CONFIG,
      levelId: 199,
      colors: ['red', 'blue'],
      rectBoard: rb,
      initialRectLanes: [
        ['blue', 'red'],
        ['blue', null],
        ['blue', null],
        ['blue', null],
      ],
      initialRectReserves: [['red', 'red', 'red'], [], [], []],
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

    for (let i = 0; i < 260; i++) gc.tick(0.03);
    expect(gc.getBoard().countRemainingByColor()).toEqual({ blue: 4 });

    const blueCar = gc.getDispatchSource().listCars().find((c) => c.color === 'blue')!;
    gc.clickDispatchVehicle(blueCar.vehicleId);
    for (let wave = 0; wave < 10 && gc.getStatus() === 'Running'; wave++) {
      for (let i = 0; i < 140 && gc.getStatus() === 'Running'; i++) gc.tick(0.03);
      if (gc.getStatus() === 'Running') {
        const parkedBlue = gc.buildSnapshot().parkedVehicles.find((pv) => pv.id === blueCar.vehicleId);
        if (parkedBlue && gc.getBoard().innerRingIdleColors().includes('blue')) {
          gc.clickParkedVehicle(parkedBlue.id);
        }
      }
    }

    expect(gc.getStatus()).toBe('Won');
    expect(gc.buildSnapshot().remainingTiles).toBe(0);
    expect(gc.buildSnapshot().remainingParkingCars).toBe(0);
  });

  it('17. v4 存档与读档往返一致（覆盖圆形与矩形模式含储备队列顺序恢复）', () => {
    const host = new MemoryHostAdapter();
    const gc = new GameController(host);
    gc.loadLevel(RECT_LEVEL_1_CONFIG);
    gc.purchaseDiamondPackage('pack_200');
    gc.unlockExtraParkingSlotByAd();
    const rbBefore = gc.getBoard() as RectBoardModel;
    const nextRes0 = rbBefore.peekNextReserve(0);
    gc.saveToHost();
    const snapBefore = gc.buildSnapshot();

    gc.loadLevel(LEVEL_2_CONFIG);
    expect(gc.loadFromHost(getLevelById)).toBe(true);
    const snapAfter = gc.buildSnapshot();
    expect(snapAfter.levelId).toBe(snapBefore.levelId);
    expect(snapAfter.boardMode).toBe('rect');
    expect(snapAfter.diamonds).toBe(snapBefore.diamonds);
    expect(snapAfter.parkingSlotCount).toBe(snapBefore.parkingSlotCount);
    expect(snapAfter.reserveRemainingTiles).toBe(snapBefore.reserveRemainingTiles);
    expect((gc.getBoard() as RectBoardModel).peekNextReserve(0)).toBe(nextRes0);
  });

  it('18. 圆形/矩形双模式关卡解析器 getLevelById 路由验证', () => {
    expect(getLevelById(1).boardMode).toBe('circular');
    expect(getLevelById(2).boardMode).toBe('circular');
    expect(getLevelById(101).boardMode).toBe('rect');
    expect(getLevelById(102).boardMode).toBe('rect');
    expect(LevelValidator.validate(getLevelById(103)).verdict).toBe('Valid');
  });
});
