import { AnimLockGuard } from './AnimLockGuard';
import {
  BoardModel,
  RingRadialColumnRefillStrategy,
  type IBoardModel,
  type IBoardRefillStrategy,
} from './BoardModel';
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
import { RectBoardModel, RectLaneRefillStrategy } from './RectBoardModel';
import { GameStateSerializer, type SerializedGameState } from './Serializer';
import { DefaultStateEvaluator, type IGameStateEvaluator } from './StateEvaluator';
import { OmegaRingTrackPath, PolylineTrackPath, type ITrackPath } from './TrackPath';
import type {
  AnimEndReason,
  AnimTaskId,
  AnimToken,
  BoardMode,
  CapacityPolicy,
  EventMap,
  FruitColor,
  GameRuntimeSnapshot,
  GameStatus,
  GridDir,
  ItemSlotState,
  ItemType,
  LevelConfig,
  SelectionMode,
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
  vipAreaCenter: Vec2;
}

export const DEFAULT_LAYOUT_RECTS: LayoutRects = {
  parkingLot: { x: 34, y: 842, w: 682, h: 360 },
  parkingSlotsY: 778,
  parkingSlotsLeft: 56,
  parkingSlotsWidth: 638,
  vipAreaCenter: { x: 56, y: 682 },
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
  private mode: BoardMode = 'circular';
  private board!: IBoardModel;
  private track!: ITrackPath;
  private parkingSlots!: ParkingSlotModel;
  private dispatchSource!: IDispatchSource;
  private itemCtrl!: ItemController;
  private refillStrategy: IBoardRefillStrategy = new RingRadialColumnRefillStrategy();
  private evaluator: IGameStateEvaluator = new DefaultStateEvaluator();

  private vehicles = new Map<VehicleId, VehicleModel>();
  private reservations = new Map<number, CapacityReservation>();
  private vipSlots: VehicleId[] = [];
  readonly maxVipSlots = 3;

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
  private feverCharge = 0;
  private feverActiveTimer = 0;
  private feverDecayDelay = 0;
  private reviveCount = 0;
  private diamonds = 30;
  private selectionMode: SelectionMode = 'none';
  private layoutRects: LayoutRects = DEFAULT_LAYOUT_RECTS;
  private rngSeed = 1337;

  constructor(host?: IGameHostAdapter, layoutRects?: LayoutRects) {
    this.host = host ?? new BrowserHostAdapter();
    if (layoutRects) this.layoutRects = layoutRects;
  }

  loadLevel(cfg: LevelConfig, policyOverride?: CapacityPolicy): void {
    this.animLock.cancelAll('Cancelled');
    this.levelGen++;
    this.animLock.setLevelGeneration(this.levelGen);

    this.mode = cfg.mode ?? 'circular';
    this.config = {
      ...cfg,
      mode: this.mode,
      modeLevelIndex: cfg.modeLevelIndex ?? (this.mode === 'rect' ? Math.max(1, cfg.levelId - 100) : cfg.levelId),
      capacity: {
        ...cfg.capacity,
        policy: policyOverride ?? cfg.capacity.policy,
      },
    };
    this.vehicles.clear();
    this.reservations.clear();
    this.vipSlots = [];
    this.nextVehicleId = 1;
    this.nextReservationId = 1;
    this.nextRouteProgress = 1000;
    this.status = 'Running';
    this.elapsedSec = 0;
    this.usedItems = 0;
    this.comboCount = 0;
    this.comboDecayTimer = 0;
    this.feverCharge = 0;
    this.feverActiveTimer = 0;
    this.feverDecayDelay = 0;
    this.reviveCount = 0;
    this.selectionMode = 'none';
    this.rngSeed = 202600 + cfg.levelId * 97;

    if (this.mode === 'rect' && this.config.rectBoard && this.config.initialRectStacks) {
      this.board = new RectBoardModel(
        this.config.rectBoard,
        this.config.initialRectStacks,
        this.config.rectSpawnerPools ?? []
      );
      this.track = new PolylineTrackPath(this.config.rectBoard);
      this.refillStrategy = new RectLaneRefillStrategy();
    } else {
      this.mode = 'circular';
      this.board = new BoardModel(
        this.config.board,
        this.config.initialRings,
        this.config.circularOuterPools
      );
      this.track = new OmegaRingTrackPath(this.config.board);
      this.refillStrategy = new RingRadialColumnRefillStrategy();
    }

    this.parkingSlots = new ParkingSlotModel(
      this.config.capacity.baseParkingSlots,
      this.config.capacity.maxParkingSlots
    );
    this.itemCtrl = new ItemController();

    const alloc = (color: FruitColor, size: VehicleSize, dir: GridDir): VehicleId => {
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

    this.applyLevelMechanics(cfg.mechanics);

    this.host.onModuleMounted(this.config.levelId);
    this.bus.publish('levelLoaded', {
      levelId: this.config.levelId,
      mode: this.mode,
      levelGen: this.levelGen,
      config: this.config,
    });
  }

  dispose(): void {
    this.cancelAllAnimations();
    this.bus.clear();
    this.host.onModuleWillUnmount();
  }

  getConfig(): LevelConfig { return this.config; }
  getMode(): BoardMode { return this.mode; }
  getBoard(): IBoardModel { return this.board; }
  getTrack(): ITrackPath { return this.track; }
  getParkingSlots(): ParkingSlotModel { return this.parkingSlots; }
  getDispatchSource(): IDispatchSource { return this.dispatchSource; }
  getLayoutRects(): LayoutRects { return this.layoutRects; }
  getLevelGen(): number { return this.levelGen; }
  getSpeedScale(): number { return this.speedScale; }
  getStatus(): GameStatus { return this.status; }
  getVehicle(id: VehicleId): VehicleModel | undefined { return this.vehicles.get(id); }
  getAllVehicles(): VehicleModel[] { return Array.from(this.vehicles.values()); }
  getVipSlotIds(): readonly VehicleId[] { return this.vipSlots; }
  getCapacityPolicy(): CapacityPolicy { return this.config.capacity.policy; }
  getDiamonds(): number { return this.diamonds; }
  getSelectionMode(): SelectionMode { return this.selectionMode; }
  getItemState(type: ItemType): ItemSlotState { return this.itemCtrl.getState(type); }
  getElapsedSec(): number { return this.elapsedSec; }
  getUsedItems(): number { return this.usedItems; }
  getFeverState(): { charge: number; active: boolean; remainSec: number } {
    return {
      charge: this.feverCharge,
      active: this.feverActiveTimer > 0,
      remainSec: this.feverActiveTimer,
    };
  }
  getReviveCount(): number { return this.reviveCount; }

  /**
   * 按关卡机关配置自动布设「盲盒车」「锁链车 ↔ 钥匙果」「隔格冰冻果蔬」，严格保证防死锁与 1:1 守恒。
   */
  private applyLevelMechanics(mech?: LevelConfig['mechanics']): void {
    if (!mech) return;
    const cars = this.dispatchSource.listCars();
    const blockedCars = cars.filter(
      (c) => !this.dispatchSource.checkClearPath(c.vehicleId, this.layoutRects.parkingLot).ok
    );

    // 1) 锁链车：优先挑选被阻挡的大/中车（确保可玩性与明确视觉目标）
    const lockedKeyWant = Math.min(mech.keyLockCount ?? 0, Math.max(0, blockedCars.length - 1));
    const lockedVehicleIds = new Set<VehicleId>();
    const lockedCandidates = blockedCars
      .slice()
      .sort((a, b) => (b.size === 'L' ? 3 : b.size === 'M' ? 2 : 1) - (a.size === 'L' ? 3 : a.size === 'M' ? 2 : 1));
    const chosenLockCars: typeof cars = [];
    for (let i = 0; i < lockedCandidates.length && chosenLockCars.length < lockedKeyWant; i++) {
      chosenLockCars.push(lockedCandidates[i]);
      lockedVehicleIds.add(lockedCandidates[i].vehicleId);
    }

    // 计算所有未被锁定的车辆颜色（确保钥匙果放在未锁车可收集的颜色上，防死锁）
    const allowedKeyColors: FruitColor[] = [];
    for (const c of cars) {
      if (!lockedVehicleIds.has(c.vehicleId) && !allowedKeyColors.includes(c.color)) {
        allowedKeyColors.push(c.color);
      }
    }

    // 2) 在棋盘上放置冰冻果蔬与钥匙果
    const assignedKeys = this.board.applyMechanics(
      { iceCount: mech.iceCount, keyCount: chosenLockCars.length },
      allowedKeyColors,
      () => this.nextRng()
    );
    assignedKeys.forEach((k, idx) => {
      const targetCar = chosenLockCars[idx];
      if (!targetCar) return;
      const v = this.vehicles.get(targetCar.vehicleId);
      if (v) v.lockedByKeyId = k.keyId;
    });

    // 3) 盲盒车：只挑被阻挡且未加锁的车，避免同一辆车叠过多干扰符号
    const mysteryWant = mech.mysteryCount ?? 0;
    if (mysteryWant > 0) {
      const mysPool = blockedCars.filter((c) => !lockedVehicleIds.has(c.vehicleId));
      for (let i = mysPool.length - 1; i > 0; i--) {
        const j = Math.floor(this.nextRng() * (i + 1));
        [mysPool[i], mysPool[j]] = [mysPool[j], mysPool[i]];
      }
      for (let i = 0; i < Math.min(mysteryWant, mysPool.length); i++) {
        const v = this.vehicles.get(mysPool[i].vehicleId);
        if (v) v.mystery = true;
      }
    }
  }

  /**
   * 每当有车腾挪出库，立即检测所有已畅通的盲盒车并闪光揭晓真实颜色！
   */
  private revealClearMysteries(): void {
    for (const car of this.dispatchSource.listCars()) {
      if (car.reservedExiting) continue;
      const v = this.vehicles.get(car.vehicleId);
      if (!v || !v.mystery || v.state !== 'InDispatch') continue;
      const chk = this.dispatchSource.checkClearPath(car.vehicleId, this.layoutRects.parkingLot);
      if (chk.ok) {
        v.mystery = false;
        this.bus.publish('mysteryRevealed', {
          vehicleId: v.id,
          pos: { ...v.worldPos },
          color: v.color as FruitColor,
        });
      }
    }
  }

  /** 解除被指定 keyId 锁住的所有车辆 */
  private unlockVehiclesByKeyId(keyId: number): Array<{ vehicleId: VehicleId; pos: Vec2 }> {
    const unlocked: Array<{ vehicleId: VehicleId; pos: Vec2 }> = [];
    for (const v of this.vehicles.values()) {
      if (v.lockedByKeyId === keyId) {
        delete v.lockedByKeyId;
        unlocked.push({ vehicleId: v.id, pos: { ...v.worldPos } });
        this.bus.publish('vehicleUnlocked', { vehicleId: v.id, keyId, pos: { ...v.worldPos } });
      }
    }
    return unlocked;
  }

  setDiamondsDirect(amount: number): void {
    this.diamonds = Math.max(0, Math.floor(amount));
  }

  /**
   * 3 连胜开局加持 Buff：免费赠予 1 次「刷新」道具使用权（不占首免额度）
   */
  applyWinStreakBuff(): void {
    this.itemCtrl.grantStreakBonusCharge('Refresh');
  }

  /**
   * 失败挽留复活：将候车槽内最多 2 辆车腾挪至独立 VIP 专位，并尽可能临时扩 1 槽，立即恢复对局。
   */
  reviveFromLost(): { ok: boolean; movedToVip: number; expanded: boolean } {
    let movedToVip = 0;
    const slots = this.parkingSlots.getSlotsReadonly();
    for (let i = 0; i < slots.length && movedToVip < 2; i++) {
      const vid = slots[i];
      if (vid === null) continue;
      if (this.vipSlots.length >= this.maxVipSlots) break;
      const v = this.vehicles.get(vid);
      if (!v || v.state !== 'Parked') continue;
      this.parkingSlots.release(vid);
      v.isVip = true;
      if (!this.vipSlots.includes(vid)) {
        this.vipSlots.push(vid);
      }
      v.worldPos = this.getVipSlotWorldPos(this.vipSlots.indexOf(vid));
      movedToVip++;
    }
    const expanded = this.parkingSlots.expandSlot();
    if (movedToVip === 0 && !expanded) {
      return { ok: false, movedToVip: 0, expanded: false };
    }
    this.reviveCount += 1;
    if (expanded) {
      this.bus.publish('slotExpanded', {
        newSlotCount: this.parkingSlots.slotCount,
        maxSlots: this.parkingSlots.maxSlots,
      });
    }
    if (this.status === 'Lost') {
      this.status = 'Running';
      this.bus.publish('gameStatusChanged', { status: 'Running', reason: 'revived' });
    }
    return { ok: true, movedToVip, expanded };
  }

  /**
   * 获取首关 FTUE 推荐点击的无阻挡车辆（优先颜色与临路前排匹配的车辆）。
   */
  getRecommendedDispatchVehicle(): { vehicleId: VehicleId; rect: { x: number; y: number; w: number; h: number } } | null {
    const inner = new Set<FruitColor>(this.board.innerRingIdleColors());
    const cars = this.dispatchSource.listCars();
    const clearCars = cars.filter((c) => {
      const vm = this.vehicles.get(c.vehicleId);
      return (
        !c.reservedExiting &&
        vm?.lockedByKeyId === undefined &&
        this.dispatchSource.checkClearPath(c.vehicleId, this.layoutRects.parkingLot).ok
      );
    });
    if (clearCars.length === 0) return null;
    clearCars.sort((a, b) => (inner.has(b.color) ? 1 : 0) - (inner.has(a.color) ? 1 : 0));
    const pick = clearCars[0];
    const center = this.dispatchSource.getCarWorldCenter(pick, this.layoutRects.parkingLot);
    const cellW = this.layoutRects.parkingLot.w / this.config.parkingGrid.cols;
    const cellH = this.layoutRects.parkingLot.h / this.config.parkingGrid.rows;
    const fp = this.config.vehicleSpecs[pick.size].footprint;
    const horiz = pick.dir === 'L' || pick.dir === 'R';
    const w = (horiz ? fp : 1) * cellW;
    const h = (horiz ? 1 : fp) * cellH;
    return {
      vehicleId: pick.vehicleId,
      rect: { x: center.x - w / 2, y: center.y - h / 2, w, h },
    };
  }

  setCapacityPolicy(policy: CapacityPolicy): void {
    this.config.capacity.policy = policy;
  }

  setSpeedScale(scale: number): void {
    this.speedScale = Math.max(0.5, Math.min(3, scale));
  }

  setSelectionMode(mode: SelectionMode): void {
    this.selectionMode = mode;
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

  getVipSlotWorldPos(idx = 0): Vec2 {
    const base = this.layoutRects.vipAreaCenter;
    return { x: base.x + idx * 10, y: base.y };
  }

  // ------------------ 临时扩位、转发/广告解锁与钻石商店 ------------------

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

  addDiamonds(delta: number, reason = 'reward'): void {
    this.diamonds = Math.max(0, this.diamonds + delta);
    this.bus.publish('diamondsChanged', { diamonds: this.diamonds, delta, reason });
  }

  unlockItemFreeOnce(type: ItemType): { ok: boolean; detail: string } {
    return this.itemCtrl.grantFreeUnlock(type);
  }

  buyItemWithDiamonds(type: ItemType): { ok: boolean; detail: string; needTopUp?: boolean } {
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

  executeItem(
    type: ItemType,
    targetVehicleId?: VehicleId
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

    if (type === 'VipRemove' && targetVehicleId === undefined) {
      this.selectionMode = this.selectionMode === 'vip' ? 'none' : 'vip';
      return {
        ok: true,
        needTarget: true,
        detail: this.selectionMode === 'vip' ? '请点击停车场内任意 1 辆车触发 VIP 特权提车' : '已取消 VIP 选车',
      };
    }

    if (type === 'RainbowCar' && targetVehicleId === undefined) {
      this.selectionMode = this.selectionMode === 'rainbow' ? 'none' : 'rainbow';
      return {
        ok: true,
        needTarget: true,
        detail:
          this.selectionMode === 'rainbow'
            ? '请点击停车场或候车槽任意 1 辆车变身为炫彩万能车！'
            : '已取消万能车选车',
      };
    }

    const wasLost = this.status === 'Lost';
    const res = this.itemCtrl.consumeAndExecute(
      type,
      {
        refreshParkingColors: () => this.performRefreshColors(),
        activateVipVehicle: (vid) => this.performVipActivate(vid),
        sortBoardFruits: () => this.performSortFruits(),
        activateRainbowVehicle: (vid) => this.performRainbowActivate(vid),
      },
      targetVehicleId
    );

    if (res.ok) {
      this.usedItems++;
      this.selectionMode = 'none';
      if (wasLost) {
        this.status = 'Running';
        this.bus.publish('gameStatusChanged', { status: 'Running', reason: 'revived_by_item' });
      }
      this.bus.publish('itemUsed', { type, detail: res.detail });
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

  private performVipActivate(vehicleId: VehicleId): boolean {
    const car = this.dispatchSource.getCar(vehicleId);
    const v = this.vehicles.get(vehicleId);
    if (!car || !v || v.state !== 'InDispatch' || car.reservedExiting) return false;

    const canTrackNow =
      this.hasUnclaimedInnerIdleFruit(v.color) && this.canReserveCapacity('track');
    if (!canTrackNow && this.vipSlots.length >= this.maxVipSlots) {
      return false;
    }

    const okRemove = this.dispatchSource.forceRemoveCar(vehicleId);
    if (!okRemove) return false;

    v.isVip = true;
    const fromPos = { ...v.worldPos };

    if (canTrackNow) {
      this.launchVehicleOntoTrack(v);
      this.bus.publish('vipVehicleActivated', {
        vehicleId,
        color: v.color,
        fromPos,
        directToTrack: true,
      });
    } else {
      this.startEnteringVipParking(v);
      this.bus.publish('vipVehicleActivated', {
        vehicleId,
        color: v.color,
        fromPos,
        directToTrack: false,
      });
    }
    return true;
  }

  private performRainbowActivate(vehicleId: VehicleId): boolean {
    const v = this.vehicles.get(vehicleId);
    if (!v || v.color === 'rainbow' || v.remaining <= 0) return false;
    if (v.state !== 'InDispatch' && v.state !== 'Parked') return false;

    if (v.state === 'InDispatch') {
      const removed = this.dispatchSource.forceRemoveCar(vehicleId);
      if (!removed) return false;
      delete v.mystery;
      delete v.lockedByKeyId;
      this.revealClearMysteries();
    } else {
      this.parkingSlots.release(vehicleId);
      const vipIdx = this.vipSlots.indexOf(vehicleId);
      if (vipIdx >= 0) this.vipSlots.splice(vipIdx, 1);
    }

    v.color = 'rainbow';
    v.isVip = true;
    const fromPos = { ...v.worldPos };

    if (this.canReserveCapacity('track') && this.board.countInnerRingColor('rainbow') > 0) {
      this.launchVehicleOntoTrack(v);
      this.bus.publish('rainbowVehicleActivated', {
        vehicleId,
        fromPos,
        directToTrack: true,
      });
    } else {
      this.startEnteringVipParking(v);
      this.bus.publish('rainbowVehicleActivated', {
        vehicleId,
        fromPos,
        directToTrack: false,
      });
    }
    return true;
  }

  private performSortFruits(): number {
    this.cancelAllAnimations();
    const prio: FruitColor[] = [];
    for (const vid of this.vipSlots) {
      const v = this.vehicles.get(vid);
      if (v && v.color !== 'rainbow' && !prio.includes(v.color)) prio.push(v.color);
    }
    for (const vid of this.parkingSlots.getSlotsReadonly()) {
      if (vid === null) continue;
      const v = this.vehicles.get(vid);
      if (v && v.state === 'Parked' && v.color !== 'rainbow' && !prio.includes(v.color)) {
        prio.push(v.color);
      }
    }
    for (const car of this.dispatchSource.listCars()) {
      if (car.reservedExiting) continue;
      const cv = this.vehicles.get(car.vehicleId);
      if (cv?.lockedByKeyId !== undefined) continue;
      const chk = this.dispatchSource.checkClearPath(car.vehicleId, this.layoutRects.parkingLot);
      if (chk.ok && !prio.includes(car.color)) {
        prio.push(car.color);
      }
    }

    const movedCount = this.board.sortFruitsForPriority(prio);
    this.bus.publish('boardSorted', { movedCount });
    return movedCount;
  }

  // ------------------ 容量统计、余量防空跑判定与预约协议 ------------------

  private computePureVehicleDemandByColor(): Partial<Record<FruitColor, number>> {
    const dem: Partial<Record<FruitColor, number>> = {};
    for (const v of this.vehicles.values()) {
      if (v.state === 'Exited' || v.remaining <= 0 || v.color === 'rainbow') continue;
      dem[v.color] = (dem[v.color] ?? 0) + v.remaining;
    }
    return dem;
  }

  private hasUnclaimedInnerIdleFruit(color: VehicleColor): boolean {
    const avail = this.board.countInnerRingColor(color);
    if (avail <= 0) return false;
    if (color === 'rainbow') return avail > 0;

    let claimed = 0;
    for (const tv of this.vehicles.values()) {
      if (tv.remaining <= 0) continue;
      if (tv.state === 'OnTrack' && tv.color === color) {
        claimed += tv.remaining;
      } else if (tv.state === 'ExitingDispatch' && tv.color === color && tv.reservationId !== undefined) {
        if (this.reservations.get(tv.reservationId)?.target === 'track') {
          claimed += tv.remaining;
        }
      }
    }
    return avail > claimed;
  }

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
      if (v.state === 'EnteringParking' && !v.isVip) n++;
    }
    return n;
  }

  canReserveCapacity(target: 'track' | 'parking', fromParking = false): boolean {
    const cfg = this.config.capacity;
    const onTrack = this.countOnTrackActive() + this.countReservations('track');
    const parked =
      this.parkingSlots.occupiedCount() + this.countEnteringParking() + this.countReservations('parking');

    if (cfg.policy === 'Separate') {
      if (target === 'track') return onTrack < cfg.maxOnTrackVehicles;
      return parked < this.parkingSlots.slotCount;
    }

    const sharedLimit = this.parkingSlots.slotCount;
    if (fromParking && target === 'track') return onTrack < cfg.maxOnTrackVehicles;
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

    if (this.selectionMode === 'vip') {
      const r = this.executeItem('VipRemove', vehicleId);
      return { ok: r.ok, reason: r.ok ? 'vip_activated' : r.detail };
    }
    if (this.selectionMode === 'rainbow') {
      const r = this.executeItem('RainbowCar', vehicleId);
      return { ok: r.ok, reason: r.ok ? 'rainbow_activated' : r.detail };
    }

    const check = this.dispatchSource.checkClearPath(vehicleId, this.layoutRects.parkingLot);
    if (v.lockedByKeyId !== undefined) {
      this.bus.publish('vehicleBlocked', {
        vehicleId,
        blockerId: null,
        dir: check.dir,
      });
      return { ok: false, reason: 'locked_by_key' };
    }
    if (!check.ok) {
      this.bus.publish('vehicleBlocked', {
        vehicleId,
        blockerId: check.blockerId,
        dir: check.dir,
      });
      return { ok: false, reason: 'blocked_by_other_car' };
    }
    if (v.mystery) {
      v.mystery = false;
      this.bus.publish('mysteryRevealed', {
        vehicleId: v.id,
        pos: { ...v.worldPos },
        color: v.color as FruitColor,
      });
    }

    const directToTrack = this.hasUnclaimedInnerIdleFruit(v.color);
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

  /**
   * 玩家手动点击候车槽（或 VIP 专属车位）车辆发车上轨：
   * - 候车区绝不自动发车，完全由玩家自主判断并手动点击。
   */
  clickParkedVehicle(vehicleId: VehicleId): { ok: boolean; reason: string } {
    if (this.status !== 'Running') return { ok: false, reason: 'game_not_running' };
    const v = this.vehicles.get(vehicleId);
    if (!v || v.state !== 'Parked') return { ok: false, reason: 'not_parked' };

    if (this.selectionMode === 'rainbow') {
      const r = this.executeItem('RainbowCar', vehicleId);
      return { ok: r.ok, reason: r.ok ? 'rainbow_activated' : r.detail };
    }

    if (v.color !== 'rainbow' && !this.board.hasInnerRingColor(v.color, false)) {
      return { ok: false, reason: 'no_matching_inner_fruit' };
    }
    if (!this.canReserveCapacity('track', true)) {
      return { ok: false, reason: 'track_capacity_full' };
    }

    const vipIdx = this.vipSlots.indexOf(vehicleId);
    if (vipIdx >= 0) {
      this.vipSlots.splice(vipIdx, 1);
    } else {
      this.parkingSlots.release(vehicleId);
    }
    this.launchVehicleOntoTrack(v);
    return { ok: true, reason: 'redispatched_from_parking' };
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
    this.tryTriggerRefill();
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

    if (this.feverActiveTimer > 0) {
      this.feverActiveTimer = Math.max(0, this.feverActiveTimer - dt);
      this.bus.publish('feverChanged', {
        active: this.feverActiveTimer > 0,
        charge: this.feverCharge,
        remainSec: this.feverActiveTimer,
      });
    } else if (this.feverDecayDelay > 0) {
      this.feverDecayDelay -= dt;
    } else if (this.feverCharge > 0) {
      this.feverCharge = Math.max(0, this.feverCharge - 4.0 * dt);
    }

    const feverBoost = this.feverActiveTimer > 0 ? 1.55 : 1.0;
    this.stepTransitions(dt * (this.feverActiveTimer > 0 ? 1.2 : 1.0));
    this.stepOnTrackVehicles(dt * feverBoost);

    const collectedAny = this.stepIntervalCollect();
    if (collectedAny) {
      this.tryTriggerRefill();
    }

    const expired = this.animLock.collectExpiredTokens(dt);
    for (const tok of expired) {
      this.forceCloseAnimGroup(tok, 'TimedOut');
    }

    if (this.config.enableThreeMerge) {
      this.tryMergeThreeSameColor();
    }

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
          this.revealClearMysteries();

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
          this.bus.publish('vehicleParked', {
            vehicleId: v.id,
            slotIndex: slotIdx,
            isVip: Boolean(v.isVip && slotIdx < 0),
          });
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
    if (v.isVip && this.vipSlots.length < this.maxVipSlots && !this.vipSlots.includes(v.id)) {
      this.startEnteringVipParking(v);
      return;
    }
    const slotIdx = this.parkingSlots.occupyEmpty(v.id);
    if (slotIdx < 0) {
      if (v.isVip && this.vipSlots.length < this.maxVipSlots) {
        this.startEnteringVipParking(v);
      } else {
        this.reloopVehicleOnTrack(v);
      }
      return;
    }
    const targetPos = this.getParkingSlotWorldPos(slotIdx);
    v.state = 'EnteringParking';
    v.transitionFrom = { ...v.worldPos };
    v.transitionTo = targetPos;
    v.transitionProgress = 0;
  }

  private startEnteringVipParking(v: VehicleModel): void {
    if (!this.vipSlots.includes(v.id)) {
      this.vipSlots.push(v.id);
    }
    const idx = this.vipSlots.indexOf(v.id);
    const targetPos = this.getVipSlotWorldPos(idx);
    v.state = 'EnteringParking';
    v.transitionFrom = { ...v.worldPos };
    v.transitionTo = targetPos;
    v.transitionProgress = 0;
  }

  private reloopVehicleOnTrack(v: VehicleModel): void {
    let minOtherDist = Infinity;
    for (const other of this.vehicles.values()) {
      if (other.id !== v.id && other.state === 'OnTrack') {
        if (other.trackDist < minOtherDist) minOtherDist = other.trackDist;
      }
    }
    const baseDist = this.track.entryLength;
    const safeDist =
      minOtherDist < baseDist + this.config.minVehicleGap
        ? Math.max(-this.config.minVehicleGap * 2, minOtherDist - this.config.minVehicleGap)
        : baseDist;
    v.state = 'OnTrack';
    v.trackDist = safeDist;
    v.prevTrackDist = safeDist;
    const loopPose = this.track.sample(Math.max(0, v.trackDist));
    v.worldPos = loopPose.pos;
    v.dir8 = loopPose.dir8;
  }

  private stepOnTrackVehicles(dt: number): void {
    // 严格按轨道空间位置 trackDist 降序排序防追尾（避免领头车回绕起点后反锁中段车辆！）
    const onTrack = Array.from(this.vehicles.values())
      .filter((v) => v.state === 'OnTrack')
      .sort((a, b) => b.trackDist - a.trackDist || b.routeProgress - a.routeProgress || a.id - b.id);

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

      const pose = this.track.sample(Math.max(0, v.trackDist));
      v.worldPos = pose.pos;
      v.dir8 = pose.dir8;
      this.bus.publish('vehicleMoved', { vehicleId: v.id, pose });

      if (v.trackDist >= ringEnd) {
        if (v.remaining <= 0 || !v.goToParkingAfterTrack) {
          v.state = 'ExitingFull';
        } else if (v.isVip && this.vipSlots.length < this.maxVipSlots) {
          this.startEnteringVipParking(v);
        } else if (!this.parkingSlots.isFull()) {
          this.startEnteringParking(v);
        } else {
          const hadGain = (v.collectedThisLoop ?? 0) > 0;
          v.stalledLoops = hadGain ? 0 : (v.stalledLoops ?? 0) + 1;
          v.collectedThisLoop = 0;
          this.reloopVehicleOnTrack(v);
        }
        // 该车已离场/进槽/回绕到队尾，不再作为后方车辆的 frontDist 阻挡者
      } else {
        frontDist = v.trackDist;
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
        // 严格只消除临路第 0 层 (圆形 ring=0 / 矩形 depth=0) 且 Idle 的果蔬
        const tile = this.board.getTileAt(0, hit.slotIndex);
        if (!tile || tile.state !== 'Idle' || (tile.iceLayers && tile.iceLayers > 0)) continue;
        if (v.color !== 'rainbow' && tile.color !== v.color) continue;

        const removed = this.board.removeTile(tile.id);
        if (!removed) continue;
        if (removed.keyId !== undefined) {
          const unlockedTargets = this.unlockVehiclesByKeyId(removed.keyId);
          this.bus.publish('keyCollected', {
            keyId: removed.keyId,
            fromPos: { ...removed.logicalPos },
            unlockedTargets,
          });
        }
        const thawedList = this.board.thawAdjacentTiles(0, hit.slotIndex);
        for (const th of thawedList) {
          this.bus.publish('tileThawed', th);
        }
        v.remaining -= 1;
        v.collectedThisLoop = (v.collectedThisLoop ?? 0) + 1;
        v.stalledLoops = 0;
        v.loadedFruits.push(removed.color);
        this.comboCount += 1;
        this.comboDecayTimer = 2.2;
        if (this.feverActiveTimer <= 0) {
          this.feverDecayDelay = 2.6;
          this.feverCharge = Math.min(100, this.feverCharge + 10);
          if (this.feverCharge >= 100) {
            this.feverCharge = 0;
            this.feverActiveTimer = 7.0;
            this.bus.publish('feverChanged', {
              active: true,
              charge: 0,
              remainSec: this.feverActiveTimer,
            });
          } else {
            this.bus.publish('feverChanged', {
              active: false,
              charge: this.feverCharge,
              remainSec: 0,
            });
          }
        }
        collectedAny = true;

        if (v.color === 'rainbow') {
          this.board.rebalanceForRainbowCollection(removed.color, this.computePureVehicleDemandByColor());
        }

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
    if (this.animLock.hasPending()) return;
    const plan = this.refillStrategy.buildAndApplyPlan(
      this.board,
      this.animLock,
      this.levelGen,
      this.config.animTimeoutSec
    );
    if (!plan) return;
    for (const sp of plan.spawnedEvents) {
      this.bus.publish('tileSpawned', sp);
    }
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

    const mergedId = this.nextVehicleId++;
    const merged: VehicleModel = {
      id: mergedId,
      color: candidate.color,
      size: 'L',
      state: 'OnTrack',
      capacity: totalRemain,
      remaining: totalRemain,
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

    const vipVehicles: GameRuntimeSnapshot['vipVehicles'] = [];
    for (const vid of this.vipSlots) {
      const v = this.vehicles.get(vid);
      if (v && v.state === 'Parked') {
        vipVehicles.push({
          id: v.id,
          color: v.color,
          remaining: v.remaining,
          capacity: v.capacity,
          size: v.size,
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
          (v.stalledLoops ?? 0) < 2 ||
          this.board.hasInnerRingColor(v.color, true))
    );

    const parkedCanMatch =
      this.canReserveCapacity('track', true) &&
      (parkedVehicles.some((pv) => pv.color === 'rainbow' || innerSet.has(pv.color)) ||
        vipVehicles.some((vv) => vv.color === 'rainbow' || innerSet.has(vv.color)));

    let dispatchCanAdvance = false;
    for (const car of this.dispatchSource.listCars()) {
      if (car.reservedExiting) continue;
      const cv = this.vehicles.get(car.vehicleId);
      if (cv?.lockedByKeyId !== undefined) continue;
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
      mode: this.mode,
      modeLevelIndex: this.config.modeLevelIndex ?? 1,
      levelGen: this.levelGen,
      status: this.status,
      remainingTiles: this.board.remainingCount(),
      onBoardTiles: this.board.onBoardCount(),
      reserveTiles: this.board.reserveCount(),
      totalInitialTiles: this.board.totalInitialTiles,
      remainingParkingCars: this.dispatchSource.listCars().length,
      innerRingColors: innerColors,
      parkedVehicles,
      vipVehicles,
      parkingSlotCount: this.parkingSlots.slotCount,
      parkingMaxSlots: this.parkingSlots.maxSlots,
      onTrackCount,
      maxOnTrack: this.config.capacity.maxOnTrackVehicles,
      dispatchableCount: this.dispatchSource.countDispatchable(),
      hasPendingAnimation: this.animLock.hasPending() || transitionActive,
      canMakeProgress,
      speedScale: this.speedScale,
      diamonds: this.diamonds,
      selectionMode: this.selectionMode,
      itemStates: this.itemCtrl.getAllStates(),
      comboCount: this.comboCount,
      elapsedSec: this.elapsedSec,
      usedItems: this.usedItems,
      feverCharge: this.feverCharge,
      feverActive: this.feverActiveTimer > 0,
      feverRemainSec: this.feverActiveTimer,
      reviveCount: this.reviveCount,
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

  // ------------------ 存档与读档 (v4 双模式) ------------------

  exportSave(): SerializedGameState {
    const vehiclesSnap = Array.from(this.vehicles.values()).map((v) => ({
      ...v,
      loadedFruits: v.loadedFruits.slice(),
      worldPos: { ...v.worldPos },
      transitionFrom: v.transitionFrom ? { ...v.transitionFrom } : undefined,
      transitionTo: v.transitionTo ? { ...v.transitionTo } : undefined,
    }));

    return {
      version: 4,
      savedAt: Date.now(),
      levelId: this.config.levelId,
      mode: this.mode,
      policy: this.config.capacity.policy,
      speedScale: this.speedScale,
      elapsedSec: this.elapsedSec,
      usedItems: this.usedItems,
      comboCount: this.comboCount,
      diamonds: this.diamonds,
      nextVehicleId: this.nextVehicleId,
      nextRouteProgress: this.nextRouteProgress,
      boardData: this.board.serialize(),
      vehicles: vehiclesSnap,
      parkingSlots: this.parkingSlots.serialize().slots,
      vipSlots: this.vipSlots.slice(),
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
    this.board.restore(state.boardData);
    this.parkingSlots.restore(state.parkingSlots);
    this.vipSlots = state.vipSlots.slice();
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
      mode: this.mode,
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
