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
import { DIAMOND_PACKAGES, ItemController } from './ItemController';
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
  ItemSlotState,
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

/** 竖屏 750×1334 五段式黄金坐标布局：上方8圈马蹄环(66..522)、中间7格候车槽(544..616)、下半屏9x10停车场(638..1198)、底3金道具(1214..1320) */
export const DEFAULT_LAYOUT_RECTS: LayoutRects = {
  parkingLot: { x: 38, y: 642, w: 674, h: 552 },
  parkingSlotsY: 580,
  parkingSlotsLeft: 56,
  parkingSlotsWidth: 638,
};

interface CapacityReservation {
  id: number;
  vehicleId: VehicleId;
  target: 'track' | 'parking';
}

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
  private diamonds = 30;
  private vipSelecting = false;
  private layoutRects: LayoutRects = DEFAULT_LAYOUT_RECTS;
  private rngSeed = 1337;

  constructor(host?: IGameHostAdapter, layoutRects?: LayoutRects) {
    this.host = host ?? new BrowserHostAdapter();
    if (layoutRects) this.layoutRects = layoutRects;
  }

  // ------------------ 生命周期与关卡初始化 ------------------

  loadLevel(cfg: LevelConfig, policyOverride?: CapacityPolicy): void {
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
    this.vipSelecting = false;
    this.rngSeed = 202600 + cfg.levelId * 97;

    this.board = new BoardModel(this.config.board, this.config.initialRings);
    this.track = new OmegaRingTrackPath(this.config.board);
    // 每次加载新关卡强制重置为 baseParkingSlots (5个)，上关看广告扩出来的格子不再保留！
    this.parkingSlots = new ParkingSlotModel(
      this.config.capacity.baseParkingSlots,
      this.config.capacity.maxParkingSlots
    );
    // 每次进入新关重置 0/3 与首次免费（转发/广告）资格，保留跨关钻石余额！
    this.itemCtrl = new ItemController();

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
  getDiamonds(): number { return this.diamonds; }
  isVipSelecting(): boolean { return this.vipSelecting; }
  getItemState(type: ItemType): ItemSlotState { return this.itemCtrl.getState(type); }

  setCapacityPolicy(policy: CapacityPolicy): void {
    this.config.capacity.policy = policy;
  }

  setSpeedScale(scale: number): void {
    this.speedScale = Math.max(0.5, Math.min(3, scale));
  }

  setVipSelecting(selecting: boolean): void {
    this.vipSelecting = selecting;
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
    const maxN = Math.max(1, this.parkingSlots.maxSlots);
    const cellW = this.layoutRects.parkingSlotsWidth / maxN;
    return {
      x: this.layoutRects.parkingSlotsLeft + (slotIndex + 0.5) * cellW,
      y: this.layoutRects.parkingSlotsY,
    };
  }

  // ------------------ 临时扩位、转发/广告解锁与钻石商店 ------------------

  /** 模拟看广告解锁当前关额外候车槽（仅本关有效，切关恢复为 5 个） */
  unlockExtraParkingSlotByAd(): boolean {
    const ok = this.parkingSlots.expandSlot();
    if (!ok) return false;
    this.bus.publish('slotExpanded', {
      newSlotCount: this.parkingSlots.slotCount,
      maxSlots: this.parkingSlots.maxSlots,
    });
    if (this.status === 'Lost') {
      this.status = 'Running';
      this.bus.publish('gameStatusChanged', { status: 'Running', reason: 'slot_expanded' });
    }
    return true;
  }

  /** 模拟充值购买钻石包 */
  purchaseDiamondPackage(packageId: string): { ok: boolean; added: number; diamonds: number } {
    const pkg = DIAMOND_PACKAGES.find((p) => p.id === packageId);
    if (!pkg) return { ok: false, added: 0, diamonds: this.diamonds };
    this.diamonds += pkg.diamonds;
    this.bus.publish('diamondsChanged', {
      diamonds: this.diamonds,
      delta: pkg.diamonds,
      reason: `recharge_${pkg.id}`,
    });
    return { ok: true, added: pkg.diamonds, diamonds: this.diamonds };
  }

  /** 直接增加钻石（测试/奖励用） */
  addDiamonds(delta: number, reason = 'reward'): void {
    this.diamonds = Math.max(0, this.diamonds + delta);
    this.bus.publish('diamondsChanged', { diamonds: this.diamonds, delta, reason });
  }

  /** 通过本关首次免费方式（刷新=转发，消除/排序=看广告）解锁 1 次道具 */
  unlockItemFreeOnce(type: ItemType): { ok: boolean; detail: string } {
    return this.itemCtrl.grantFreeUnlock(type);
  }

  /** 花费钻石购买 1 次道具 */
  buyItemWithDiamonds(
    type: ItemType
  ): { ok: boolean; detail: string; needTopUp?: boolean } {
    const res = this.itemCtrl.buyChargeWithDiamonds(type, this.diamonds);
    if (!res.ok) {
      return { ok: false, detail: res.detail, needTopUp: res.needTopUp };
    }
    this.diamonds -= res.cost;
    this.bus.publish('diamondsChanged', {
      diamonds: this.diamonds,
      delta: -res.cost,
      reason: `buy_${type}`,
    });
    return { ok: true, detail: res.detail };
  }

  /** 触发使用已拥有的道具（Refresh / Sort 直接生效；VipRemove 进入点选或直接消除指定 vehicleId） */
  executeItem(
    type: ItemType,
    vipTargetVehicleId?: VehicleId
  ): { ok: boolean; detail: string; needUnlock?: 'free' | 'diamond'; needTarget?: boolean } {
    if (this.status !== 'Running' && this.status !== 'Lost') {
      return { ok: false, detail: '当前状态不可使用道具' };
    }
    const st = this.itemCtrl.getState(type);
    if (st.usedInLevel >= st.maxPerLevel) {
      return { ok: false, detail: `本关「${st.displayName}」已达 ${st.maxPerLevel}/${st.maxPerLevel} 上限` };
    }
    if (st.charges <= 0) {
      return {
        ok: false,
        detail: st.freeUnlockedInLevel ? '请使用钻石解锁次数' : '首次可免费解锁 1 次',
        needUnlock: st.freeUnlockedInLevel ? 'diamond' : 'free',
      };
    }

    if (type === 'VipRemove' && vipTargetVehicleId === undefined) {
      this.vipSelecting = !this.vipSelecting;
      return {
        ok: true,
        needTarget: true,
        detail: this.vipSelecting ? '请点击停车场内任意 1 辆车进行 VIP 直消' : '已取消 VIP 选车',
      };
    }

    const wasLost = this.status === 'Lost';
    const res = this.itemCtrl.consumeAndExecute(
      type,
      {
        refreshParkingColors: () => this.performRefreshColors(),
        eliminateVipVehicle: (vid) => this.performVipEliminate(vid),
        sortBoardFruits: () => this.performSortFruits(),
      },
      vipTargetVehicleId
    );

    if (res.ok) {
      this.usedItems++;
      this.vipSelecting = false;
      if (wasLost) {
        this.status = 'Running';
        this.bus.publish('gameStatusChanged', { status: 'Running', reason: 'revived_by_item' });
      }
      this.bus.publish('itemUsed', { type, detail: res.detail });
      this.tryAutoDispatchParkedVehicles();
      this.evaluateTerminalState();
    }
    return res;
  }

  private performRefreshColors(): boolean {
    const innerColors = this.board.innerRingIdleColors();
    const changed = this.dispatchSource.shuffleSameSizeColors(() => this.nextRng(), innerColors);
    if (changed.size === 0) return false;
    for (const [vid, col] of changed.entries()) {
      const v = this.vehicles.get(vid);
      if (v) v.color = col;
    }
    return true;
  }

  private performVipEliminate(vehicleId: VehicleId): boolean {
    const car = this.dispatchSource.getCar(vehicleId);
    const v = this.vehicles.get(vehicleId);
    if (!car || !v || v.state !== 'InDispatch' || car.reservedExiting) return false;

    // 取消任何进行中的补位锁，保证与果蔬提取同一同步帧完成
    this.animLock.cancelAll('Cancelled');

    const okRemove = this.dispatchSource.forceRemoveCar(vehicleId);
    if (!okRemove) return false;

    const extracted = this.board.extractMatchingFruitsAnywhere(v.color, v.remaining);
    const fromPos = { ...v.worldPos };
    v.remaining = Math.max(0, v.remaining - extracted.length);
    v.state = 'Exited';

    this.bus.publish('vipVehicleEliminated', {
      vehicleId,
      color: v.color,
      fromPos,
      extractedTiles: extracted.map((t) => ({ color: t.color, fromPos: { ...t.logicalPos } })),
    });

    this.tryTriggerRefill();
    return true;
  }

  private performSortFruits(): number {
    this.animLock.cancelAll('Cancelled');
    // 优先集结：候车槽中等待出发的车辆颜色 > 停车场外围无阻挡车辆颜色
    const prio: FruitColor[] = [];
    for (const vid of this.parkingSlots.getSlotsReadonly()) {
      if (vid === null) continue;
      const v = this.vehicles.get(vid);
      if (v && v.state === 'Parked' && !prio.includes(v.color)) {
        prio.push(v.color);
      }
    }
    for (const car of this.dispatchSource.listCars()) {
      if (car.reservedExiting) continue;
      const chk = this.dispatchSource.checkClearPath(car.vehicleId, this.layoutRects.parkingLot);
      if (chk.ok && !prio.includes(car.color)) {
        prio.push(car.color);
      }
    }

    const movedCount = this.board.sortFruitsForPriority(prio);
    this.bus.publish('boardSorted', { movedCount });
    return movedCount;
  }

  // ------------------ 统一容量仲裁与预约协议 ------------------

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
    const parked =
      this.parkingSlots.occupiedCount() + this.countEnteringParking() + this.countReservations('parking');

    if (cfg.policy === 'Separate') {
      if (target === 'track') {
        return onTrack < cfg.maxOnTrackVehicles;
      }
      return parked < this.parkingSlots.slotCount;
    }

    const sharedLimit = this.parkingSlots.slotCount;
    if (fromParking && target === 'track') {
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

  clickDispatchVehicle(vehicleId: VehicleId): { ok: boolean; reason: string; directToTrack?: boolean } {
    if (this.status !== 'Running') return { ok: false, reason: 'game_not_running' };
    const v = this.vehicles.get(vehicleId);
    if (!v || v.state !== 'InDispatch') return { ok: false, reason: 'invalid_vehicle' };

    // 若正处于 VIP 消除选车模式：无视阻挡直接消除！
    if (this.vipSelecting) {
      const vipRes = this.executeItem('VipRemove', vehicleId);
      return { ok: vipRes.ok, reason: vipRes.ok ? 'vip_eliminated' : vipRes.detail };
    }

    const check = this.dispatchSource.checkClearPath(vehicleId, this.layoutRects.parkingLot);
    if (!check.ok) {
      this.bus.publish('vehicleBlocked', {
        vehicleId,
        blockerId: check.blockerId,
        dir: check.dir,
      });
      return { ok: false, reason: 'blocked_by_other_car' };
    }

    const directToTrack = this.board.hasInnerRingColor(v.color, true);
    const target: 'track' | 'parking' = directToTrack ? 'track' : 'parking';

    const resId = this.createReservation(vehicleId, target);
    if (resId === null) {
      return { ok: false, reason: directToTrack ? 'track_capacity_full' : 'parking_slots_full' };
    }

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
    return {
      ok: true,
      reason: directToTrack ? 'dispatched_to_track' : 'dispatched_to_parking',
      directToTrack,
    };
  }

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

  /**
   * 候车槽同色车自动上轨（同时仍兼容玩家手动点击）：
   * 当最内圈露出 Idle 的同色果蔬、且轨道名额允许、且当前轨道未有同色车正在收集时（避免抢同一两颗空跑），
   * 自动派出候车槽里的匹配车辆上轨收水果！
   */
  private tryAutoDispatchParkedVehicles(): void {
    if (this.status !== 'Running') return;
    if (!this.canReserveCapacity('track', true)) return;

    const slots = this.parkingSlots.getSlotsReadonly();
    for (const vid of slots) {
      if (vid === null) continue;
      if (!this.canReserveCapacity('track', true)) break;
      const v = this.vehicles.get(vid);
      if (!v || v.state !== 'Parked') continue;

      const innerAvail = this.board.countInnerRingColor(v.color);
      if (innerAvail <= 0) continue;

      // 计算当前轨道上同色车辆剩余可吸收总容量，若已能吃光现存内圈同色水果就不重复跟发
      let trackSameColorCap = 0;
      for (const tv of this.vehicles.values()) {
        if ((tv.state === 'OnTrack' || tv.state === 'ExitingDispatch') && tv.color === v.color) {
          trackSameColorCap += tv.remaining;
        }
      }
      if (trackSameColorCap >= innerAvail && this.countOnTrackActive() > 0) {
        continue;
      }

      this.clickParkedVehicle(v.id);
    }
  }

  private launchVehicleOntoTrack(v: VehicleModel): void {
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
    v.stalledLoops = 0;
    v.collectedThisLoop = 0;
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
    this.tryTriggerRefill();
    this.tryAutoDispatchParkedVehicles();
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
    this.tryAutoDispatchParkedVehicles();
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

    // 2. 推进在轨车辆
    this.stepOnTrackVehicles(dt);

    // 3. 弧长区间扫描成组收集
    const collectedAny = this.stepIntervalCollect();

    // 4. 严格近圈优先补位
    if (collectedAny) {
      this.tryTriggerRefill();
    }

    // 5. 超时兜底解锁
    const expired = this.animLock.collectExpiredTokens(dt);
    for (const tok of expired) {
      this.forceCloseAnimGroup(tok, 'TimedOut');
    }

    // 6. 候车槽同色车辆自动上轨（最内圈补出同色时自动发车，也兼容玩家手动点）
    this.tryAutoDispatchParkedVehicles();

    // 7. 终局快照评估
    this.evaluateTerminalState();
  }

  private stepTransitions(dt: number): void {
    for (const v of this.vehicles.values()) {
      if (v.state === 'ExitingDispatch') {
        v.transitionProgress = Math.min(1, (v.transitionProgress ?? 0) + dt / 0.2);
        const from = v.transitionFrom!;
        const to = v.transitionTo!;
        const t = v.transitionProgress;
        v.worldPos = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };

        if (t >= 1) {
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
        v.transitionProgress = Math.min(1, (v.transitionProgress ?? 0) + dt / 0.22);
        const from = v.transitionFrom!;
        const to = v.transitionTo!;
        const t = 1 - Math.pow(1 - v.transitionProgress, 3);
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

      if (v.trackDist >= ringEnd) {
        if (v.remaining <= 0 || !v.goToParkingAfterTrack) {
          v.state = 'ExitingFull';
        } else if (!this.parkingSlots.isFull()) {
          this.startEnteringParking(v);
        } else {
          // 候车槽此时已满：绝不销毁未满载车辆，保留其运力继续在圆拱上兜底巡航等待！
          const hadGain = (v.collectedThisLoop ?? 0) > 0;
          v.stalledLoops = hadGain ? 0 : (v.stalledLoops ?? 0) + 1;
          v.collectedThisLoop = 0;
          v.trackDist = this.track.entryLength;
          v.prevTrackDist = this.track.entryLength;
          const loopPose = this.track.sample(v.trackDist);
          v.worldPos = loopPose.pos;
          v.dir8 = loopPose.dir8;
        }
      }
    }
  }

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
        if (tile.color !== v.color) continue;

        const removed = this.board.removeTile(tile.id);
        if (!removed) continue;
        v.remaining -= 1;
        v.collectedThisLoop = (v.collectedThisLoop ?? 0) + 1;
        v.stalledLoops = 0;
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

  // ------------------ 显式可推进性快照与终局评估 ------------------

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
        parkedVehicles.push({
          id: v.id,
          color: v.color,
          remaining: v.remaining,
          capacity: v.capacity,
          size: v.size,
          slot: i,
        });
      }
    }

    const onTrackCount = this.countOnTrackActive() + this.countReservations('track');
    const transitionActive = Array.from(this.vehicles.values()).some(
      (v) => v.state === 'ExitingDispatch' || v.state === 'EnteringParking' || v.state === 'ExitingFull'
    );
    const activeTrackUseful = Array.from(this.vehicles.values()).some(
      (v) =>
        v.state === 'OnTrack' &&
        v.remaining > 0 &&
        (!this.parkingSlots.isFull() ||
          (v.stalledLoops ?? 0) === 0 ||
          this.board.hasInnerRingColor(v.color, true))
    );

    const parkedCanMatch =
      this.canReserveCapacity('track', true) &&
      parkedVehicles.some((pv) => innerSet.has(pv.color));

    let dispatchCanAdvance = false;
    for (const car of this.dispatchSource.listCars()) {
      if (car.reservedExiting) continue;
      const chk = this.dispatchSource.checkClearPath(car.vehicleId, this.layoutRects.parkingLot);
      if (!chk.ok) continue;
      const matchInner = innerSet.has(car.color);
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
      transitionActive || activeTrackUseful || parkedCanMatch || dispatchCanAdvance;

    return {
      levelId: this.config.levelId,
      levelGen: this.levelGen,
      status: this.status,
      remainingTiles: this.board.remainingCount(),
      totalInitialTiles: this.board.totalInitialTiles,
      remainingParkingCars: this.dispatchSource.listCars().length,
      innerRingColors: innerColors,
      parkedVehicles,
      parkingSlotCount: this.parkingSlots.slotCount,
      parkingMaxSlots: this.parkingSlots.maxSlots,
      onTrackCount,
      maxOnTrack: this.config.capacity.maxOnTrackVehicles,
      dispatchableCount: this.dispatchSource.countDispatchable(),
      hasPendingAnimation: this.animLock.hasPending() || transitionActive,
      canMakeProgress,
      speedScale: this.speedScale,
      diamonds: this.diamonds,
      vipSelecting: this.vipSelecting,
      itemStates: this.itemCtrl.getAllStates(),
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

  // ------------------ 存档与读档 ------------------

  exportSave(): SerializedGameState {
    const vehiclesSnap = Array.from(this.vehicles.values()).map((v) => ({
      ...v,
      loadedFruits: v.loadedFruits.slice(),
      worldPos: { ...v.worldPos },
      transitionFrom: v.transitionFrom ? { ...v.transitionFrom } : undefined,
      transitionTo: v.transitionTo ? { ...v.transitionTo } : undefined,
    }));

    return {
      version: 2,
      savedAt: Date.now(),
      levelId: this.config.levelId,
      policy: this.config.capacity.policy,
      speedScale: this.speedScale,
      elapsedSec: this.elapsedSec,
      usedItems: this.usedItems,
      comboCount: this.comboCount,
      diamonds: this.diamonds,
      nextVehicleId: this.nextVehicleId,
      nextRouteProgress: this.nextRouteProgress,
      rings: this.board.serializeRings(),
      vehicles: vehiclesSnap,
      parkingSlots: this.parkingSlots.serialize().slots,
      dispatchData: this.dispatchSource.serialize(),
      itemStates: this.itemCtrl.getAllStates(),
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
    this.itemCtrl.setStates(state.itemStates);
    this.diamonds = state.diamonds;

    this.vehicles.clear();
    for (const v of state.vehicles) {
      this.vehicles.set(v.id, {
        ...v,
        loadedFruits: v.loadedFruits.slice(),
        worldPos: { ...v.worldPos },
        transitionFrom: v.transitionFrom ? { ...v.transitionFrom } : undefined,
        transitionTo: v.transitionTo ? { ...v.transitionTo } : undefined,
      });
    }
    this.nextVehicleId = state.nextVehicleId;
    this.nextRouteProgress = state.nextRouteProgress;
    this.speedScale = state.speedScale;
    this.elapsedSec = state.elapsedSec;
    this.usedItems = state.usedItems;
    this.comboCount = state.comboCount;
    this.status = state.status;

    this.bus.publish('stateRestored', {
      levelId: this.config.levelId,
      levelGen: this.levelGen,
    });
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
    this.rngSeed = (this.rngSeed * 1664525 + 1013904223) >>> 0;
    return this.rngSeed / 4294967296;
  }
}
