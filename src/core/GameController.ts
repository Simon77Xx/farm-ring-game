import { AnimLockGuard } from './AnimLockGuard';
import { BoardModel, RingNearFirstRefillStrategy, type IRefillStrategy } from './BoardModel';
import {
  ColumnQueueSource,
  ParkingJamSource,
  gridDirToDir8,
  type IDispatchSource,
} from './DispatchSource';
import { EventBus } from './EventBus';
import { BrowserHostAdapter, type IGameHostAdapter } from './HostAdapter';
import { ItemController } from './ItemController';
import { ParkingSlotModel } from './ParkingSlotModel';
import { GameStateSerializer, type SerializedGameState } from './Serializer';
import { DefaultStateEvaluator, type IGameStateEvaluator } from './StateEvaluator';
import { OmegaRingTrackPath, type ITrackPath } from './TrackPath';
import type {
  AnimEndReason,
  AnimTaskId,
  AnimToken,
  CapacityPolicy,
  EventMap,
  FruitColor,
  GameRuntimeSnapshot,
  GameStatus,
  GridDir,
  ItemType,
  LevelConfig,
  Vec2,
  VehicleColor,
  VehicleId,
  VehicleModel,
  VehicleSize,
} from './types';

export interface LayoutRects {
  parkingLot: { x: number; y: number; w: number; h: number };
  parkingSlotsY: number;
  parkingSlotsLeft: number;
  parkingSlotsWidth: number;
}

export const DEFAULT_LAYOUT_RECTS: LayoutRects = {
  parkingLot: { x: 48, y: 896, w: 654, h: 282 },
  parkingSlotsY: 822,
  parkingSlotsLeft: 56,
  parkingSlotsWidth: 638,
};

interface CapacityReservation {
  id: number;
  vehicleId: VehicleId;
  target: 'track' | 'parking';
}

/**
 * 核心主循环协调器 GameController（纯 TypeScript，零 DOM/Canvas 依赖）：
 * - 统一编排：停车场/队列交接协议 → 轨道弧长推进 → 区间扫描成组收集 → 严格近圈优先补位
 *   → 3 同色合车 → 带 canMakeProgress 的终局快照评估；
 * - 统一时间缩放（Pause / ×1 / ×2 同步作用于逻辑推进、动画与超时计时）；
 * - 完整支持存档/读档与大型 App 宿主接入契约。
 */
export class GameController {
  readonly bus = new EventBus<EventMap>();
  readonly animLock = new AnimLockGuard();
  readonly host: IGameHostAdapter;

  private config!: LevelConfig;
  private board!: BoardModel;
  private track!: ITrackPath;
  private parkingSlots!: ParkingSlotModel;
  private dispatchSource!: IDispatchSource;
  private itemCtrl!: ItemController;
  private refillStrategy: IRefillStrategy = new RingNearFirstRefillStrategy();
  private evaluator: IGameStateEvaluator = new DefaultStateEvaluator();

  private vehicles = new Map<VehicleId, VehicleModel>();
  private reservations = new Map<number, CapacityReservation>();
  private nextVehicleId = 1;
  private nextReservationId = 1;
  private nextRouteProgress = 1000;
  private levelGen = 0;

  private status: GameStatus = 'Running';
  private speedScale = 1;
  private elapsedSec = 0;
  private usedItems = 0;
  private comboCount = 0;
  private comboDecayTimer = 0;
  private layoutRects: LayoutRects = DEFAULT_LAYOUT_RECTS;
  private rngSeed = 1337;

  constructor(host?: IGameHostAdapter, layoutRects?: LayoutRects) {
    this.host = host ?? new BrowserHostAdapter();
    if (layoutRects) this.layoutRects = layoutRects;
  }

  // ------------------ 生命周期与关卡初始化 ------------------

  loadLevel(cfg: LevelConfig, policyOverride?: CapacityPolicy): void {
    // 切换关卡前先递增代次并取消所有挂起动画锁，防止旧回调污染新局
    this.animLock.cancelAll('Cancelled');
    this.levelGen++;
    this.animLock.setLevelGeneration(this.levelGen);

    this.config = {
      ...cfg,
      capacity: {
        ...cfg.capacity,
        policy: policyOverride ?? cfg.capacity.policy,
      },
    };
    this.vehicles.clear();
    this.reservations.clear();
    this.nextVehicleId = 1;
    this.nextReservationId = 1;
    this.nextRouteProgress = 1000;
    this.status = 'Running';
    this.elapsedSec = 0;
    this.usedItems = 0;
    this.comboCount = 0;
    this.comboDecayTimer = 0;
    this.rngSeed = 202600 + cfg.levelId * 97;

    this.board = new BoardModel(this.config.board, this.config.initialRings);
    this.track = new OmegaRingTrackPath(this.config.board);
    this.parkingSlots = new ParkingSlotModel(
      this.config.capacity.baseParkingSlots,
      this.config.capacity.maxParkingSlots
    );
    this.itemCtrl = new ItemController(this.config.initialItems);

    const alloc = (color: VehicleColor, size: VehicleSize, dir: GridDir): VehicleId => {
      const id = this.nextVehicleId++;
      const cap = this.config.vehicleSpecs[size].capacity;
      this.vehicles.set(id, {
        id,
        color,
        size,
        state: 'InDispatch',
        capacity: cap,
        remaining: cap,
        trackDist: 0,
        prevTrackDist: 0,
        routeProgress: 0,
        goToParkingAfterTrack: true,
        loadedFruits: [],
        dir8: gridDirToDir8(dir),
        worldPos: { x: 0, y: 0 },
      });
      return id;
    };

    if (this.config.dispatchMode === 'ColumnQueue' && this.config.columnQueues) {
      this.dispatchSource = new ColumnQueueSource(this.config.columnQueues, alloc);
    } else {
      this.dispatchSource = new ParkingJamSource(
        this.config.parkingGrid,
        this.config.vehicleSpecs,
        alloc
      );
    }

    // 同步初始化每辆待选车的世界坐标
    for (const lotCar of this.dispatchSource.listCars()) {
      const v = this.vehicles.get(lotCar.vehicleId);
      if (v) {
        v.worldPos = this.dispatchSource.getCarWorldCenter(lotCar, this.layoutRects.parkingLot);
        v.dir8 = gridDirToDir8(lotCar.dir);
      }
    }

    this.host.onModuleMounted(this.config.levelId);
    this.bus.publish('levelLoaded', {
      levelId: this.config.levelId,
      levelGen: this.levelGen,
      config: this.config,
    });
  }

  dispose(): void {
    this.cancelAllAnimations();
    this.bus.clear();
    this.host.onModuleWillUnmount();
  }

  // ------------------ 访问器 ------------------

  getConfig(): LevelConfig { return this.config; }
  getBoard(): BoardModel { return this.board; }
  getTrack(): ITrackPath { return this.track; }
  getParkingSlots(): ParkingSlotModel { return this.parkingSlots; }
  getDispatchSource(): IDispatchSource { return this.dispatchSource; }
  getLayoutRects(): LayoutRects { return this.layoutRects; }
  getLevelGen(): number { return this.levelGen; }
  getSpeedScale(): number { return this.speedScale; }
  getStatus(): GameStatus { return this.status; }
  getVehicle(id: VehicleId): VehicleModel | undefined { return this.vehicles.get(id); }
  getAllVehicles(): VehicleModel[] { return Array.from(this.vehicles.values()); }
  getCapacityPolicy(): CapacityPolicy { return this.config.capacity.policy; }

  setCapacityPolicy(policy: CapacityPolicy): void {
    this.config.capacity.policy = policy;
  }

  setSpeedScale(scale: number): void {
    this.speedScale = Math.max(0.5, Math.min(3, scale));
  }

  setPaused(paused: boolean, reason: 'user' | 'background' = 'user'): void {
    if (this.status === 'Won' || this.status === 'Lost') return;
    const next: GameStatus = paused ? 'Paused' : 'Running';
    if (next === this.status) return;
    this.status = next;
    this.host.onPauseChanged(paused, reason);
    this.bus.publish('gameStatusChanged', { status: this.status, reason });
  }

  getParkingSlotWorldPos(slotIndex: number): Vec2 {
    const count = Math.max(1, this.parkingSlots.slotCount);
    const cellW = this.layoutRects.parkingSlotsWidth / count;
    return {
      x: this.layoutRects.parkingSlotsLeft + (slotIndex + 0.5) * cellW,
      y: this.layoutRects.parkingSlotsY,
    };
  }

  // ------------------ 统一容量仲裁与预约协议（预约与交接协议） ------------------

  private countOnTrackActive(): number {
    let n = 0;
    for (const v of this.vehicles.values()) {
      if (v.state === 'OnTrack') n++;
    }
    return n;
  }

  private countReservations(target: 'track' | 'parking'): number {
    let n = 0;
    for (const r of this.reservations.values()) {
      if (r.target === target) n++;
    }
    return n;
  }

  private countEnteringParking(): number {
    let n = 0;
    for (const v of this.vehicles.values()) {
      if (v.state === 'EnteringParking') n++;
    }
    return n;
  }

  canReserveCapacity(target: 'track' | 'parking', fromParking = false): boolean {
    const cfg = this.config.capacity;
    const onTrack = this.countOnTrackActive() + this.countReservations('track');
    const parked = this.parkingSlots.occupiedCount() + this.countEnteringParking() + this.countReservations('parking');

    if (cfg.policy === 'Separate') {
      if (target === 'track') {
        return onTrack < cfg.maxOnTrackVehicles;
      }
      return parked < this.parkingSlots.slotCount;
    }

    // SharedTotal 模式：在轨 + 候车共享当前可用总额度（基准上限随扩位递增）
    const sharedLimit = this.parkingSlots.slotCount;
    if (fromParking && target === 'track') {
      // 从候车槽释放 1 槽再入轨道，总占用不变，仅校验不超硬轨道上限
      return onTrack < cfg.maxOnTrackVehicles;
    }
    if (target === 'parking' && parked >= this.parkingSlots.slotCount) return false;
    if (target === 'track' && onTrack >= cfg.maxOnTrackVehicles) return false;
    return onTrack + parked < sharedLimit;
  }

  private createReservation(vehicleId: VehicleId, target: 'track' | 'parking'): number | null {
    if (!this.canReserveCapacity(target)) return null;
    const id = this.nextReservationId++;
    this.reservations.set(id, { id, vehicleId, target });
    return id;
  }

  private releaseReservation(resId?: number): void {
    if (resId !== undefined) this.reservations.delete(resId);
  }

  /**
   * 玩家点击停车场内车辆（一体化规则：检查通路 → 颜色智能分流 → 预留名额 → 预约出库 → 车尾清场交接）
   */
  clickDispatchVehicle(vehicleId: VehicleId): { ok: boolean; reason: string; directToTrack?: boolean } {
    if (this.status !== 'Running') return { ok: false, reason: 'game_not_running' };
    const v = this.vehicles.get(vehicleId);
    if (!v || v.state !== 'InDispatch') return { ok: false, reason: 'invalid_vehicle' };

    // 1. 直线射线阻挡检测
    const check = this.dispatchSource.checkClearPath(vehicleId, this.layoutRects.parkingLot);
    if (!check.ok) {
      this.bus.publish('vehicleBlocked', {
        vehicleId,
        blockerId: check.blockerId,
        dir: check.dir,
      });
      return { ok: false, reason: 'blocked_by_other_car' };
    }

    // 2. 颜色智能分流：同色匹配当前最内圈 -> 直接进入轨道收集；否则 -> 直接驶入候车槽暂存
    const directToTrack = this.board.hasInnerRingColor(v.color, true);
    const target: 'track' | 'parking' = directToTrack ? 'track' : 'parking';

    // 3. 预留名额（统一按 CapacityPolicy 仲裁）
    const resId = this.createReservation(vehicleId, target);
    if (resId === null) {
      return { ok: false, reason: directToTrack ? 'track_capacity_full' : 'parking_slots_full' };
    }

    // 4. 预约出库（此时车辆在停车场网格仍占格，直到车尾清场才释放，防止冲突预约）
    if (!this.dispatchSource.reserveExit(vehicleId)) {
      this.releaseReservation(resId);
      return { ok: false, reason: 'already_reserved' };
    }

    v.state = 'ExitingDispatch';
    v.reservationId = resId;
    v.goToParkingAfterTrack = true;
    v.transitionFrom = { ...v.worldPos };
    v.transitionTo = { ...check.exitPoint };
    v.transitionProgress = 0;
    v.dir8 = gridDirToDir8(check.dir);

    this.bus.publish('vehicleDispatched', {
      vehicleId,
      directToTrack,
      fromPos: { ...v.transitionFrom },
      toPos: { ...v.transitionTo },
    });
    return { ok: true, reason: directToTrack ? 'dispatched_to_track' : 'dispatched_to_parking', directToTrack };
  }

  /** 异常路径回滚：在车尾清场前撤销出库预约、归还网格占格并释放预留名额 */
  rollbackExitReservation(vehicleId: VehicleId): boolean {
    const v = this.vehicles.get(vehicleId);
    if (!v || v.state !== 'ExitingDispatch') return false;
    this.releaseReservation(v.reservationId);
    v.reservationId = undefined;
    this.dispatchSource.rollbackExit(vehicleId);
    v.state = 'InDispatch';
    if (v.transitionFrom) v.worldPos = { ...v.transitionFrom };
    v.transitionFrom = undefined;
    v.transitionTo = undefined;
    v.transitionProgress = undefined;
    return true;
  }

  /** 玩家点击候车槽中的车辆，令其二次发车上轨收集 */
  clickParkedVehicle(vehicleId: VehicleId): { ok: boolean; reason: string } {
    if (this.status !== 'Running') return { ok: false, reason: 'game_not_running' };
    const v = this.vehicles.get(vehicleId);
    if (!v || v.state !== 'Parked') return { ok: false, reason: 'not_parked' };
    if (!this.canReserveCapacity('track', true)) {
      return { ok: false, reason: 'track_capacity_full' };
    }
    this.parkingSlots.release(vehicleId);
    this.launchVehicleOntoTrack(v);
    return { ok: true, reason: 'redispatched_from_parking' };
  }

  /** 统一发车上轨入口：按当前轨道队列重新分配全局 routeProgress（全局坐标系单调排序） */
  private launchVehicleOntoTrack(v: VehicleModel): void {
    // 若起点已有刚出发的车辆，稍微拉开发车初始弧长避免视觉叠车
    let startDist = 0;
    let minExistingDist = Infinity;
    for (const other of this.vehicles.values()) {
      if (other.id !== v.id && other.state === 'OnTrack') {
        if (other.trackDist < minExistingDist) minExistingDist = other.trackDist;
      }
    }
    if (minExistingDist < this.config.minVehicleGap) {
      startDist = Math.max(-this.config.minVehicleGap, minExistingDist - this.config.minVehicleGap);
    }

    v.state = 'OnTrack';
    v.trackDist = startDist;
    v.prevTrackDist = startDist;
    // 新入轨车辆位于当前轨道队尾：赋予比现有所有在轨车都小的全局进度（或随推进递增，按距离起点排序）
    // 约定：routeProgress 越大表示越靠前！
    let minProgress = this.nextRouteProgress;
    for (const other of this.vehicles.values()) {
      if (other.id !== v.id && other.state === 'OnTrack') {
        if (other.routeProgress < minProgress) minProgress = other.routeProgress;
      }
    }
    v.routeProgress = minProgress - this.config.minVehicleGap;
    const pose = this.track.sample(Math.max(0, v.trackDist));
    v.worldPos = pose.pos;
    v.dir8 = pose.dir8;
  }

  // ------------------ 道具系统 ------------------

  useItem(type: ItemType): { ok: boolean; detail: string } {
    if (this.status !== 'Running' && this.status !== 'Lost') {
      return { ok: false, detail: '当前状态不可使用道具' };
    }
    // 若刚进入失败态且玩家使用道具续命，允许恢复 Running
    const wasLost = this.status === 'Lost';
    const res = this.itemCtrl.useItem(type, {
      expandParkingSlot: () => this.parkingSlots.expandSlot(),
      shuffleDispatchColors: () => {
        const innerColors = this.board.innerRingIdleColors();
        const changed = this.dispatchSource.shuffleColors(() => this.nextRng(), innerColors);
        if (changed.size === 0) return false;
        for (const [vid, col] of changed.entries()) {
          const v = this.vehicles.get(vid);
          if (v) v.color = col;
        }
        return true;
      },
      spawnRainbowCarOnTrack: () => {
        if (!this.canReserveCapacity('track')) return null;
        const id = this.nextVehicleId++;
        const cap = this.config.vehicleSpecs.M.capacity;
        const rainbowCar: VehicleModel = {
          id,
          color: 'rainbow',
          size: 'M',
          state: 'OnTrack',
          capacity: cap,
          remaining: cap,
          trackDist: 0,
          prevTrackDist: 0,
          routeProgress: 0,
          goToParkingAfterTrack: false,
          loadedFruits: [],
          dir8: 'UR',
          worldPos: this.track.sample(0).pos,
        };
        this.vehicles.set(id, rainbowCar);
        this.launchVehicleOntoTrack(rainbowCar);
        return id;
      },
      getInnerRingColors: () => this.board.innerRingIdleColors(),
    });

    if (res.ok) {
      this.usedItems++;
      if (wasLost) {
        this.status = 'Running';
        this.bus.publish('gameStatusChanged', { status: 'Running', reason: 'revived_by_item' });
      }
      this.bus.publish('itemUsed', {
        type,
        detail: res.detail,
        spawnVehicleId: res.spawnVehicleId,
      });
    }
    return { ok: res.ok, detail: res.detail };
  }

  // ------------------ 动画回调与取消 ------------------

  onAnimTaskFinished(levelGen: number, token: AnimToken, taskId: AnimTaskId): void {
    const res = this.animLock.markTaskDone(levelGen, token, taskId);
    if (!res.closed) return;
    this.board.unlockTiles(res.unlockedTileIds, token);
    this.bus.publish('animGroupClosed', {
      levelGen: res.levelGen,
      token: res.token,
      reason: res.reason,
      unlockedTileIds: res.unlockedTileIds,
    });
    // 补位完成后可能新露出可补外圈或触发终局评估
    this.tryTriggerRefill();
    this.evaluateTerminalState();
  }

  forceCloseAnimGroup(token: AnimToken, reason: AnimEndReason): void {
    const res = this.animLock.forceClose(token, reason);
    if (!res.closed) return;
    this.board.unlockTiles(res.unlockedTileIds, token);
    this.bus.publish('animGroupClosed', {
      levelGen: res.levelGen,
      token: res.token,
      reason: res.reason,
      unlockedTileIds: res.unlockedTileIds,
    });
  }

  cancelAllAnimations(): void {
    const closedList = this.animLock.cancelAll('Cancelled');
    for (const res of closedList) {
      this.board.unlockTiles(res.unlockedTileIds, res.token);
      this.bus.publish('animGroupClosed', {
        levelGen: res.levelGen,
        token: res.token,
        reason: res.reason,
        unlockedTileIds: res.unlockedTileIds,
      });
    }
  }

  // ------------------ 单帧主循环 ------------------

  tick(rawDt: number): void {
    if (this.status !== 'Running') return;
    const clampedRaw = Math.max(0, Math.min(rawDt, 0.05));
    const dt = clampedRaw * this.speedScale;
    this.elapsedSec += clampedRaw;

    if (this.comboDecayTimer > 0) {
      this.comboDecayTimer -= dt;
      if (this.comboDecayTimer <= 0) this.comboCount = 0;
    }

    // 1. 推进停车场出库、入候车槽、满载离场过渡车辆
    this.stepTransitions(dt);

    // 2. 推进在轨车辆（按全局 routeProgress 降序 + 保持安全车距）
    this.stepOnTrackVehicles(dt);

    // 3. 弧长区间扫描成组收集（防掉帧与倍速漏收）
    const collectedAny = this.stepIntervalCollect();

    // 4. 严格近圈优先补位
    if (collectedAny) {
      this.tryTriggerRefill();
    }

    // 5. 动画屏障超时兜底（统一使用倍速缩放后的 dt）
    const expired = this.animLock.collectExpiredTokens(dt);
    for (const tok of expired) {
      this.forceCloseAnimGroup(tok, 'TimedOut');
    }

    // 6. 检查候车区 3 辆同色自动合成
    this.tryMergeThreeSameColor();

    // 7. 带可推进性判定的终局快照评估
    this.evaluateTerminalState();
  }

  private stepTransitions(dt: number): void {
    for (const v of this.vehicles.values()) {
      if (v.state === 'ExitingDispatch') {
        v.transitionProgress = Math.min(1, (v.transitionProgress ?? 0) + dt / 0.22);
        const from = v.transitionFrom!;
        const to = v.transitionTo!;
        const t = v.transitionProgress;
        v.worldPos = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };

        if (t >= 1) {
          // 车尾清场：正式释放停车场网格占格并完成交接！
          const res = v.reservationId !== undefined ? this.reservations.get(v.reservationId) : undefined;
          const target = res?.target ?? 'track';
          this.dispatchSource.commitTailCleared(v.id);
          this.releaseReservation(v.reservationId);
          v.reservationId = undefined;

          if (target === 'track') {
            this.launchVehicleOntoTrack(v);
          } else {
            this.startEnteringParking(v);
          }
        }
      } else if (v.state === 'EnteringParking') {
        v.transitionProgress = Math.min(1, (v.transitionProgress ?? 0) + dt / 0.24);
        const from = v.transitionFrom!;
        const to = v.transitionTo!;
        const t = 1 - Math.pow(1 - v.transitionProgress, 3); // EaseOutCubic
        v.worldPos = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
        v.dir8 = 'U';
        if (v.transitionProgress >= 1) {
          v.state = 'Parked';
          v.worldPos = { ...to };
          const slotIdx = this.parkingSlots.findSlotOf(v.id);
          this.bus.publish('vehicleParked', { vehicleId: v.id, slotIndex: slotIdx });
        }
      } else if (v.state === 'ExitingFull') {
        v.trackDist += this.config.vehicleSpeed * 1.45 * dt;
        const pose = this.track.sample(v.trackDist);
        v.worldPos = pose.pos;
        v.dir8 = pose.dir8;
        this.bus.publish('vehicleMoved', { vehicleId: v.id, pose });
        if (v.trackDist >= this.track.totalLength) {
          v.state = 'Exited';
          this.bus.publish('vehicleExitedFull', {
            vehicleId: v.id,
            color: v.color,
            pos: { ...v.worldPos },
          });
        }
      }
    }
  }

  private startEnteringParking(v: VehicleModel): void {
    const slotIdx = this.parkingSlots.occupyEmpty(v.id);
    if (slotIdx < 0) {
      // 极端容错：若槽位无空，直接退场避免卡死
      v.state = 'Exited';
      return;
    }
    const targetPos = this.getParkingSlotWorldPos(slotIdx);
    v.state = 'EnteringParking';
    v.transitionFrom = { ...v.worldPos };
    v.transitionTo = targetPos;
    v.transitionProgress = 0;
  }

  private stepOnTrackVehicles(dt: number): void {
    const onTrack = Array.from(this.vehicles.values())
      .filter((v) => v.state === 'OnTrack')
      .sort((a, b) => b.routeProgress - a.routeProgress || a.id - b.id);

    const stepDist = this.config.vehicleSpeed * dt;
    const ringEnd = this.track.entryLength + this.track.ringLength;

    let frontDist = Infinity;
    for (const v of onTrack) {
      v.prevTrackDist = v.trackDist;
      let nextDist = v.trackDist + stepDist;
      // 保持与前车的安全间距，降低重叠风险
      if (frontDist !== Infinity && nextDist > frontDist - this.config.minVehicleGap) {
        nextDist = Math.max(v.trackDist, frontDist - this.config.minVehicleGap);
      }
      const delta = nextDist - v.trackDist;
      v.trackDist = nextDist;
      v.routeProgress += delta;
      frontDist = v.trackDist;

      const pose = this.track.sample(Math.max(0, v.trackDist));
      v.worldPos = pose.pos;
      v.dir8 = pose.dir8;
      this.bus.publish('vehicleMoved', { vehicleId: v.id, pose });

      // 绕完完整一圈仍未装满的车辆流转
      if (v.trackDist >= ringEnd) {
        if (v.remaining <= 0 || !v.goToParkingAfterTrack || this.parkingSlots.isFull()) {
          v.state = 'ExitingFull';
        } else {
          this.startEnteringParking(v);
        }
      }
    }
  }

  /**
   * 弧长区间接触扫描 + 跨模型成组校验提交（防掉帧与倍速漏收）：
   * 按全局 routeProgress 降序遍历在轨车辆，枚举本帧跨越的全部最内圈水果接触点并按命中时刻排序。
   */
  private stepIntervalCollect(): boolean {
    const onTrack = Array.from(this.vehicles.values())
      .filter((v) => v.state === 'OnTrack' && v.remaining > 0)
      .sort((a, b) => b.routeProgress - a.routeProgress || a.id - b.id);

    let collectedAny = false;
    for (const v of onTrack) {
      if (v.trackDist <= v.prevTrackDist || v.trackDist < this.track.entryLength) continue;
      const hits = this.track.scanContactIntervals(v.prevTrackDist, v.trackDist);
      for (const hit of hits) {
        if (v.remaining <= 0) break;
        const tile = this.board.getTileAt(0, hit.slotIndex);
        if (!tile || tile.state !== 'Idle') continue;
        if (v.color !== 'rainbow' && tile.color !== v.color) continue;

        // 成组校验通过，同一同步边界内完成删块与扣容量
        const removed = this.board.removeTile(tile.id);
        if (!removed) continue;
        v.remaining -= 1;
        v.loadedFruits.push(removed.color);
        this.comboCount += 1;
        this.comboDecayTimer = 2.2;
        collectedAny = true;

        this.bus.publish('tileCollected', {
          vehicleId: v.id,
          tileId: removed.id,
          color: removed.color,
          fromPos: { ...removed.logicalPos },
          toPos: { ...v.worldPos },
          remainingAfter: v.remaining,
          combo: this.comboCount,
        });

        if (v.remaining <= 0) {
          // 装满立即进入离场引道炫酷驶出！
          v.state = 'ExitingFull';
          v.trackDist = Math.max(v.trackDist, this.track.entryLength + this.track.ringLength);
          break;
        }
      }
    }
    return collectedAny;
  }

  private tryTriggerRefill(): void {
    const plan = this.refillStrategy.buildAndApplyPlan(
      this.board,
      this.animLock,
      this.levelGen,
      this.config.animTimeoutSec
    );
    if (!plan) return;
    this.bus.publish('refillPlanned', {
      plan: {
        levelGen: this.levelGen,
        token: plan.token,
        moves: plan.moves,
      },
    });
  }

  private tryMergeThreeSameColor(): void {
    const candidate = this.parkingSlots.findThreeSameColor(this.vehicles);
    if (!candidate) return;
    if (!this.canReserveCapacity('track', true)) return;

    let totalRemain = 0;
    const loaded: FruitColor[] = [];
    for (const vid of candidate.vehicleIds) {
      const oldV = this.vehicles.get(vid);
      if (oldV) {
        totalRemain += oldV.remaining;
        loaded.push(...oldV.loadedFruits);
        oldV.state = 'Exited';
      }
      this.parkingSlots.release(vid);
    }

    const newCap = Math.min(12, Math.max(this.config.vehicleSpecs.L.capacity, totalRemain));
    const mergedId = this.nextVehicleId++;
    const merged: VehicleModel = {
      id: mergedId,
      color: candidate.color,
      size: 'L',
      state: 'OnTrack',
      capacity: newCap,
      remaining: Math.min(newCap, Math.max(1, totalRemain)),
      trackDist: 0,
      prevTrackDist: 0,
      routeProgress: 0,
      goToParkingAfterTrack: true,
      loadedFruits: loaded.slice(0, 6),
      dir8: 'UR',
      worldPos: this.getParkingSlotWorldPos(candidate.slotIndices[1]),
    };
    this.vehicles.set(mergedId, merged);
    this.launchVehicleOntoTrack(merged);

    this.bus.publish('vehiclesMerged', {
      mergedVehicleId: mergedId,
      consumedIds: candidate.vehicleIds,
      color: candidate.color,
      newSize: 'L',
      newCapacity: merged.capacity,
      newRemaining: merged.remaining,
      slotIndices: candidate.slotIndices,
    });
  }

  // ------------------ 显式可推进性快照与终局评估（可推进性精确评估） ------------------

  buildSnapshot(): GameRuntimeSnapshot {
    const innerColors = this.board.innerRingIdleColors();
    const innerSet = new Set<FruitColor>(innerColors);

    const parkedVehicles: GameRuntimeSnapshot['parkedVehicles'] = [];
    const slots = this.parkingSlots.getSlotsReadonly();
    for (let i = 0; i < slots.length; i++) {
      const vid = slots[i];
      if (vid === null) continue;
      const v = this.vehicles.get(vid);
      if (v && v.state === 'Parked') {
        parkedVehicles.push({ id: v.id, color: v.color, remaining: v.remaining, slot: i });
      }
    }

    const onTrackCount = this.countOnTrackActive() + this.countReservations('track');
    const transitionActive = Array.from(this.vehicles.values()).some(
      (v) => v.state === 'ExitingDispatch' || v.state === 'EnteringParking' || v.state === 'ExitingFull'
    );
    const hasMergeCandidate = this.parkingSlots.findThreeSameColor(this.vehicles) !== null;

    // 显式计算可推进性：
    // 1. 候车槽里只要有车颜色匹配最内圈且轨道允许进车 -> 可点击二次发车推进！
    const parkedCanMatch =
      this.canReserveCapacity('track', true) &&
      parkedVehicles.some((pv) => pv.color === 'rainbow' || innerSet.has(pv.color));

    // 2. 停车场里只要有无阻挡车辆且（匹配内圈能上轨 || 候车槽还有空位可挪出腾路）-> 可推进！
    let dispatchCanAdvance = false;
    for (const car of this.dispatchSource.listCars()) {
      if (car.reservedExiting) continue;
      const chk = this.dispatchSource.checkClearPath(car.vehicleId, this.layoutRects.parkingLot);
      if (!chk.ok) continue;
      const matchInner = car.color === 'rainbow' || innerSet.has(car.color);
      if (matchInner && this.canReserveCapacity('track')) {
        dispatchCanAdvance = true;
        break;
      }
      if (!matchInner && this.canReserveCapacity('parking')) {
        dispatchCanAdvance = true;
        break;
      }
    }

    const canMakeProgress =
      transitionActive || hasMergeCandidate || parkedCanMatch || dispatchCanAdvance;

    return {
      levelId: this.config.levelId,
      levelGen: this.levelGen,
      status: this.status,
      remainingTiles: this.board.remainingCount(),
      totalInitialTiles: this.board.totalInitialTiles,
      innerRingColors: innerColors,
      parkedVehicles,
      parkingSlotCount: this.parkingSlots.slotCount,
      parkingMaxSlots: this.parkingSlots.maxSlots,
      onTrackCount,
      maxOnTrack: this.config.capacity.maxOnTrackVehicles,
      dispatchableCount: this.dispatchSource.countDispatchable(),
      hasMergeCandidate,
      hasPendingAnimation: this.animLock.hasPending() || transitionActive,
      canMakeProgress,
      speedScale: this.speedScale,
      items: this.itemCtrl.getInventory(),
      comboCount: this.comboCount,
    };
  }

  private evaluateTerminalState(): void {
    if (this.status !== 'Running') return;
    const snap = this.buildSnapshot();
    const res = this.evaluator.evaluate(snap);
    if (res.status === 'Won' || res.status === 'Lost') {
      this.status = res.status;
      this.bus.publish('gameStatusChanged', { status: this.status, reason: res.reason });
      this.host.onReportLevelResult({
        levelId: this.config.levelId,
        status: res.status,
        elapsedSec: Number(this.elapsedSec.toFixed(2)),
        collectedTiles: snap.totalInitialTiles - snap.remainingTiles,
        usedItems: this.usedItems,
      });
    }
  }

  // ------------------ 存档与读档（状态持久化） ------------------

  exportSave(): SerializedGameState {
    // 存档时强制归拢瞬态动画锁，确保恢复后状态严格稳定一致
    const vehiclesSnap = Array.from(this.vehicles.values()).map((v) => ({
      ...v,
      loadedFruits: v.loadedFruits.slice(),
      worldPos: { ...v.worldPos },
      transitionFrom: v.transitionFrom ? { ...v.transitionFrom } : undefined,
      transitionTo: v.transitionTo ? { ...v.transitionTo } : undefined,
    }));

    return {
      version: 1,
      savedAt: Date.now(),
      levelId: this.config.levelId,
      policy: this.config.capacity.policy,
      speedScale: this.speedScale,
      elapsedSec: this.elapsedSec,
      usedItems: this.usedItems,
      comboCount: this.comboCount,
      nextVehicleId: this.nextVehicleId,
      nextRouteProgress: this.nextRouteProgress,
      rings: this.board.serializeRings(),
      vehicles: vehiclesSnap,
      parkingSlots: this.parkingSlots.serialize().slots,
      dispatchData: this.dispatchSource.serialize(),
      inventory: this.itemCtrl.getInventory(),
      status: this.status === 'Paused' ? 'Running' : this.status,
    };
  }

  saveToHost(): string {
    const json = GameStateSerializer.stringify(this.exportSave());
    this.host.saveBlob(GameStateSerializer.STORAGE_KEY, json);
    return json;
  }

  restoreFromSave(state: SerializedGameState, levelResolver: (levelId: number) => LevelConfig | undefined): boolean {
    const baseCfg = levelResolver(state.levelId);
    if (!baseCfg) return false;
    this.loadLevel(baseCfg, state.policy);
    this.board.reset(state.rings);
    this.parkingSlots.restore(state.parkingSlots);
    this.dispatchSource.restore(state.dispatchData);
    this.itemCtrl.setInventory(state.inventory);

    this.vehicles.clear();
    for (const v of state.vehicles) {
      this.vehicles.set(v.id, {
        ...v,
        loadedFruits: v.loadedFruits.slice(),
        worldPos: { ...v.worldPos },
      });
    }
    this.nextVehicleId = state.nextVehicleId;
    this.nextRouteProgress = state.nextRouteProgress;
    this.speedScale = state.speedScale;
    this.elapsedSec = state.elapsedSec;
    this.usedItems = state.usedItems;
    this.comboCount = state.comboCount;
    this.status = state.status;

    this.bus.publish('stateRestored', { levelId: this.config.levelId, levelGen: this.levelGen });
    return true;
  }

  loadFromHost(levelResolver: (levelId: number) => LevelConfig | undefined): boolean {
    const raw = this.host.loadBlob(GameStateSerializer.STORAGE_KEY);
    if (!raw) return false;
    const parsed = GameStateSerializer.parse(raw);
    if (!parsed) return false;
    return this.restoreFromSave(parsed, levelResolver);
  }

  private nextRng(): number {
    // 确定性 Mulberry32 伪随机，便于回归测试
    this.rngSeed |= 0;
    this.rngSeed = (this.rngSeed + 0x6d2b79f5) | 0;
    let t = Math.imul(this.rngSeed ^ (this.rngSeed >>> 15), 1 | this.rngSeed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}
