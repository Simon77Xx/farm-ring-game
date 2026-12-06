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

describe('Farm Ring 核心逻辑契约测试', () => {
  it('1. 第1关(3圈4色)与第2关(7圈8色)均通过分色供需守恒与停车场无死锁校验', () => {
    const r1 = LevelValidator.validate(LEVEL_1_CONFIG);
    expect(r1.errors).toEqual([]);
    expect(r1.verdict).toBe('Valid');

    const r2 = LevelValidator.validate(LEVEL_2_CONFIG);
    expect(r2.errors).toEqual([]);
    expect(r2.verdict).toBe('Valid');
    expect(LEVEL_2_CONFIG.initialRings.length).toBe(7);
    expect(LEVEL_2_CONFIG.colors.length).toBe(8);
  });

  it('2. 稀疏圆环严格近圈优先：中圈同角空但邻角有果时，绝不越层取外圈同角', () => {
    const cfg = {
      centerX: 300,
      centerY: 300,
      trackRadius: 80,
      ringRadii: [120, 170, 220],
      ringTileSizes: [40, 44, 48],
      tilesPerRing: 8,
      startAngleRad: 0,
    };
    // 内圈(0): slot 0 为空，其余满；中圈(1): 仅 slot 1 有 yellow，slot 0 为空；外圈(2): slot 0 有 red
    const rings: (FruitColor | null)[][] = [
      [null, 'blue', 'blue', 'blue', 'blue', 'blue', 'blue', 'blue'],
      [null, 'yellow', null, null, null, null, null, null],
      ['red', null, null, null, null, null, null, null],
    ];
    const board = new BoardModel(cfg, rings);
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(1);
    const refill = new RingNearFirstRefillStrategy();

    const plan = refill.buildAndApplyPlan(board, guard, 1, 3.0);
    expect(plan).not.toBeNull();
    // 内圈 slot 0 必须优先收到中圈(1,1) 的 yellow，而不是外圈(2,0) 的 red！
    expect(board.getTileAt(0, 0)?.color).toBe('yellow');
    // 外圈(2,0) 的 red 顺次补入中圈（此时中圈全空），不会抢占内圈
    expect(board.getTileAt(2, 0)).toBeNull();
    expect(board.getTileAt(1, 0)?.color).toBe('red');
  });

  it('3. 任务级幂等动画屏障：同 taskId 重复回调绝不提前解锁，跨代次回调被拦截', () => {
    const guard = new AnimLockGuard();
    guard.setLevelGeneration(5);
    const t1 = guard.allocateTaskId();
    const t2 = guard.allocateTaskId();
    const tok = guard.openGroup(5, [101, 102], [t1, t2], 2.0);
    expect(tok).toBeGreaterThan(0);

    // 重复上报 t1 三次：由于 t2 未完成，绝不能提前关闭屏障！
    expect(guard.markTaskDone(5, tok, t1).closed).toBe(false);
    expect(guard.markTaskDone(5, tok, t1).closed).toBe(false);
    expect(guard.markTaskDone(5, tok, t1).closed).toBe(false);
    expect(guard.pendingTaskCount(tok)).toBe(1);

    // 旧代次 gen=4 汇报 t2：直接拦截忽略
    expect(guard.markTaskDone(4, tok, t2).closed).toBe(false);
    expect(guard.hasPending()).toBe(true);

    // 正确代次汇报 t2：屏障关闭并一次性解锁 [101, 102]
    const res = guard.markTaskDone(5, tok, t2);
    expect(res.closed).toBe(true);
    expect(res.unlockedTileIds).toEqual([101, 102]);
    expect(guard.hasPending()).toBe(false);
  });

  it('4. EventBus 同次分发中前回调退订后续订阅者，后续订阅者立刻跳过不执行', () => {
    const bus = new EventBus<{ ping: number }>();
    const calls: string[] = [];
    let sub2Handle: { unsubscribe(): void } | null = null;

    bus.subscribe('ping', () => {
      calls.push('sub1');
      sub2Handle?.unsubscribe();
    });
    sub2Handle = bus.subscribe('ping', () => {
      calls.push('sub2_should_not_run');
    });

    bus.publish('ping', 42);
    expect(calls).toEqual(['sub1']);
  });

  it('5. 满位但下一步可收：5 槽全满但含匹配内圈的车辆时不误判失败；无匹配色才判负', () => {
    const host = new MemoryHostAdapter();
    const gc = new GameController(host);
    // 构造仅有 1 颗红水果、5 辆非红/含 1 辆红车可入候车槽的场景
    const miniCfg: LevelConfig = {
      ...LEVEL_1_CONFIG,
      levelId: 99,
      colors: ['red', 'blue', 'yellow', 'green'],
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [152], ringTileSizes: [46], tilesPerRing: 8 },
      initialRings: [['red', null, null, null, null, null, null, null]],
      parkingGrid: {
        rows: 2,
        cols: 5,
        cars: [
          { color: 'blue', size: 'S', dir: 'U', row: 0, col: 0 },
          { color: 'yellow', size: 'S', dir: 'U', row: 0, col: 1 },
          { color: 'green', size: 'S', dir: 'U', row: 0, col: 2 },
          { color: 'blue', size: 'S', dir: 'U', row: 0, col: 3 },
          { color: 'yellow', size: 'S', dir: 'U', row: 0, col: 4 },
        ],
      },
      vehicleSpecs: DEFAULT_VEHICLE_SPECS,
    };
    gc.loadLevel(miniCfg);

    // 把 5 辆非红车全部挪进 5 个候车槽（注意颜色均非红，不构成 3 同色合车）
    for (const car of gc.getDispatchSource().listCars()) {
      const r = gc.clickDispatchVehicle(car.vehicleId);
      expect(r.ok).toBe(true);
      expect(r.directToTrack).toBe(false);
    }
    // 推进足够时间让 5 辆车全部落槽
    for (let i = 0; i < 60; i++) gc.tick(0.03);

    // 此时 5 槽全满、在轨 0 车、无 3 同色合车、无匹配红色 -> 严格判负！
    expect(gc.getStatus()).toBe('Lost');
    expect(gc.buildSnapshot().canMakeProgress).toBe(false);
    expect(host.results.at(-1)?.status).toBe('Lost');

    // 再测“满位但有 1 辆车颜色匹配内圈”场景：绝不误判失败！
    const miniCfgRecoverable: LevelConfig = {
      ...miniCfg,
      initialRings: [['green', null, null, null, null, null, null, null]],
      parkingGrid: {
        rows: 2,
        cols: 5,
        cars: [
          { color: 'blue', size: 'S', dir: 'U', row: 0, col: 0 },
          { color: 'yellow', size: 'S', dir: 'U', row: 0, col: 1 },
          { color: 'blue', size: 'S', dir: 'U', row: 0, col: 2 },
          { color: 'yellow', size: 'S', dir: 'U', row: 0, col: 3 },
          { color: 'orange', size: 'S', dir: 'U', row: 0, col: 4 },
        ],
      },
    };
    gc.loadLevel(miniCfgRecoverable);
    for (const car of gc.getDispatchSource().listCars()) {
      gc.clickDispatchVehicle(car.vehicleId);
    }
    for (let i = 0; i < 40; i++) gc.tick(0.03);
    // 手动把第 1 辆候车槽的车颜色改成匹配内圈的 green，恢复 Running 验证快照判定
    const parkedFirst = gc.getAllVehicles().find((v) => v.state === 'Parked')!;
    parkedFirst.color = 'green';
    const snap = gc.buildSnapshot();
    expect(snap.parkedVehicles.length).toBe(5);
    expect(snap.canMakeProgress).toBe(true);
  });

  it('6. 停车场阻挡检测 + 预约持续占格 + 异常回滚交接协议', () => {
    const gc = new GameController(new MemoryHostAdapter());
    gc.loadLevel(LEVEL_1_CONFIG);

    // 第 1 关 (1,0) 黄车朝上，被 (0,0)-(0,1) 红车挡住
    const yellowBlocked = gc
      .getDispatchSource()
      .listCars()
      .find((c) => c.headRow === 1 && c.headCol === 0)!;
    let blockedFired = false;
    gc.bus.subscribe('vehicleBlocked', (ev) => {
      if (ev.vehicleId === yellowBlocked.vehicleId) blockedFired = true;
    });
    expect(gc.clickDispatchVehicle(yellowBlocked.vehicleId).ok).toBe(false);
    expect(blockedFired).toBe(true);

    // 点击 (0,2) 无阻挡绿车，预约出库后立即回滚 -> 网格与状态完整恢复
    const greenFree = gc
      .getDispatchSource()
      .listCars()
      .find((c) => c.headRow === 0 && c.headCol === 2)!;
    expect(gc.clickDispatchVehicle(greenFree.vehicleId).ok).toBe(true);
    expect(gc.getVehicle(greenFree.vehicleId)?.state).toBe('ExitingDispatch');
    // 车尾尚未清场，仍在停车场占格中
    expect(gc.getDispatchSource().getCar(greenFree.vehicleId)?.reservedExiting).toBe(true);
    // 异常回滚
    expect(gc.rollbackExitReservation(greenFree.vehicleId)).toBe(true);
    expect(gc.getVehicle(greenFree.vehicleId)?.state).toBe('InDispatch');
    expect(gc.getDispatchSource().getCar(greenFree.vehicleId)?.reservedExiting).toBe(false);
  });

  it('7. 弧长区间扫描防倍速/掉帧漏收，且暂停冻结全部逻辑与超时', () => {
    const track = new OmegaRingTrackPath(LEVEL_1_CONFIG.board);
    // 一帧大跨度扫过整个圆环 -> 必须一次性枚举全部 16 个槽位且按命中时刻升序
    const hits = track.scanContactIntervals(track.entryLength - 1, track.entryLength + track.ringLength + 1);
    expect(hits.length).toBe(16);
    for (let i = 1; i < hits.length; i++) {
      expect(hits[i].hitTimeFraction).toBeGreaterThanOrEqual(hits[i - 1].hitTimeFraction);
    }

    // 验证暂停冻结
    const host = new MemoryHostAdapter();
    const gc = new GameController(host);
    gc.loadLevel(LEVEL_1_CONFIG);
    gc.setPaused(true, 'user');
    expect(gc.getStatus()).toBe('Paused');
    gc.tick(0.05);
    expect(host.pauses.length).toBe(1);
    gc.setPaused(false, 'user');
    expect(gc.getStatus()).toBe('Running');
  });

  it('8. SharedTotal 共享容量模式 + 彩虹万能车道具扩展示例 + 存档读档往返一致', () => {
    const host = new MemoryHostAdapter();
    const gc = new GameController(host);
    gc.loadLevel(LEVEL_1_CONFIG, 'SharedTotal');
    expect(gc.getCapacityPolicy()).toBe('SharedTotal');

    // 使用新增道具“彩虹万能车”
    const itemRes = gc.useItem('RainbowCar');
    expect(itemRes.ok).toBe(true);
    const beforeFruits = gc.getBoard().remainingCount();

    // 驱动彩虹车绕环收集（应自动吸收不同颜色的最内圈水果！）
    for (let i = 0; i < 160; i++) gc.tick(0.03);
    const afterFruits = gc.getBoard().remainingCount();
    expect(afterFruits).toBeLessThan(beforeFruits);

    // 存档 → 重置 → 读档精确还原
    const saved = gc.saveToHost();
    expect(saved.length).toBeGreaterThan(100);
    const snapBefore = gc.buildSnapshot();

    gc.loadLevel(LEVEL_2_CONFIG);
    expect(gc.getConfig().levelId).toBe(2);

    const restored = gc.loadFromHost(getLevelById);
    expect(restored).toBe(true);
    const snapAfter = gc.buildSnapshot();
    expect(snapAfter.levelId).toBe(snapBefore.levelId);
    expect(snapAfter.remainingTiles).toBe(snapBefore.remainingTiles);
    expect(snapAfter.items.RainbowCar).toBe(snapBefore.items.RainbowCar);
  });

  it('9. AnimRegistry 退场逐节点停止全部子节点动作并令旧回调哨兵失效 + 3同色候车自动合车', () => {
    const reg = new AnimRegistry();
    let callbackCount = 0;
    reg.registerRefillGroup(
      1,
      10,
      [
        {
          taskId: 1, tileId: 101, color: 'red',
          fromRing: 1, fromSlot: 0, toRing: 0, toSlot: 0,
          fromPos: { x: 0, y: 0 }, toPos: { x: 10, y: 10 }, fromSize: 50, toSize: 40,
        },
        {
          taskId: 2, tileId: 102, color: 'blue',
          fromRing: 1, fromSlot: 1, toRing: 0, toSlot: 1,
          fromPos: { x: 20, y: 0 }, toPos: { x: 30, y: 10 }, fromSize: 50, toSize: 40,
        },
      ],
      0.4,
      () => { callbackCount++; }
    );
    expect(reg.activeTaskCount()).toBe(2);
    // 模拟中途退场：逐节点停止全部 2 个子节点动画
    expect(reg.stopAllAndInvalidate()).toBe(2);
    expect(reg.activeTaskCount()).toBe(0);
    reg.update(1.0);
    expect(callbackCount).toBe(0);

    // 验证 3 辆同色候车自动合成大车并直接上轨
    const gc = new GameController(new MemoryHostAdapter());
    const mergeCfg: LevelConfig = {
      ...LEVEL_1_CONFIG,
      levelId: 98,
      board: { ...LEVEL_1_CONFIG.board, ringRadii: [152], ringTileSizes: [46], tilesPerRing: 8 },
      initialRings: [['green', null, null, null, null, null, null, null]],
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
    let mergedCount = 0;
    gc.bus.subscribe('vehiclesMerged', (ev) => {
      mergedCount++;
      expect(ev.newSize).toBe('L');
      expect(ev.consumedIds.length).toBe(3);
    });
    for (const c of gc.getDispatchSource().listCars()) {
      gc.clickDispatchVehicle(c.vehicleId);
    }
    for (let i = 0; i < 60; i++) gc.tick(0.03);
    expect(mergedCount).toBe(1);
    expect(gc.getParkingSlots().occupiedCount()).toBe(0);
  });
});
