export type TileId = number;
export type VehicleId = number;
export type AnimToken = number;
export type AnimTaskId = number;

export type BoardMode = 'circular' | 'rect';

export type FruitColor =
  | 'red'
  | 'yellow'
  | 'blue'
  | 'green'
  | 'orange'
  | 'purple'
  | 'pink'
  | 'cyan'
  | 'brown';

export type VehicleColor = FruitColor | 'rainbow';
export type VehicleSize = 'S' | 'M' | 'L';
export type Dir8 = 'U' | 'UR' | 'R' | 'DR' | 'D' | 'DL' | 'L' | 'UL';
export type GridDir = 'U' | 'D' | 'L' | 'R';

export type VehicleState =
  | 'InDispatch'
  | 'ExitingDispatch'
  | 'OnTrack'
  | 'EnteringParking'
  | 'Parked'
  | 'ExitingFull'
  | 'Exited';

export type TileState = 'Idle' | 'Moving' | 'Removed';
export type GameStatus = 'Running' | 'Paused' | 'Won' | 'Lost';
export type CapacityPolicy = 'Separate' | 'SharedTotal';
export type AnimEndReason = 'Completed' | 'TimedOut' | 'Cancelled';
export type ItemType = 'Refresh' | 'VipRemove' | 'Sort' | 'RainbowCar';
export type UnlockMethod = 'share' | 'ad';
export type SelectionMode = 'none' | 'vip' | 'rainbow';

export interface Vec2 {
  x: number;
  y: number;
}

export interface TrackPose {
  pos: Vec2;
  tangentDeg: number;
  dir8: Dir8;
  phase: 'entry' | 'ring' | 'exit';
}

export interface CircularBoardConfig {
  centerX: number;
  centerY: number;
  trackRadius: number;
  ringRadii: number[];
  ringTileSizes: number[];
  tilesPerRing: number;
  startAngleRad: number;
  arcStartDeg?: number;
  arcSpanDeg?: number;
}

/** 矩形 / 三拐弯蛇形模式中的单条水平果蔬通道 */
export interface RectLaneConfig {
  laneIndex: number;
  row: number;
  side: 'left' | 'right';
  /** 直接接触道路外轮廓的前排第 0 格 (depth=0) 地面中心坐标 */
  frontPos: Vec2;
  /** 朝向道路的水平推进方向：+1 向右，-1 向左 */
  pushDirX: 1 | -1;
  /** 本通道场上可见的水平格数（1 或 2） */
  visibleDepth: number;
  /** 墙边入口箭头坐标 */
  spawnerPos: Vec2;
  /** 是否靠外墙并配有三角形补充入口箭头 */
  hasSpawner: boolean;
  /** 该通道面向哪一条竖直道路（0=左竖道, 1=中竖道, 2=右竖道），用于精确绑定接触弧长 */
  roadCorridorIndex: number;
}

/** 矩形 / 三处 90° 拐弯蛇形道路 + 多层立体堆叠棋盘配置 */
export interface RectBoardConfig {
  frameX: number;
  frameY: number;
  frameW: number;
  frameH: number;
  wallThickness: number;
  tileSize: number;
  stepX: number;
  stepY: number;
  /** 每层立体堆叠的纵向视觉抬高像素（z 轴高度间距） */
  stackOffsetY: number;
  /** 入口弹出新摞时的目标层高 */
  spawnStackHeight: number;
  roadWidth: number;
  /** 左下隧道进场 -> 弯1(上) -> 弯2(顶U下) -> 弯3(底U上) -> 右上隧道出口 */
  roadWaypoints: Vec2[];
  cornerRadius: number;
  collectStartWaypointIndex: number;
  collectEndWaypointIndex: number;
  /** 三条竖直道路的 [startDistRatio, endDistRatio] 或 waypoint 索引区间，用于无歧义绑定通道 */
  corridorWaypointRanges: Array<[number, number]>;
  lanes: RectLaneConfig[];
}

export interface VehicleSpecConfig {
  S: { capacity: number; footprint: number };
  M: { capacity: number; footprint: number };
  L: { capacity: number; footprint: number };
}

export interface CapacityConfig {
  policy: CapacityPolicy;
  baseParkingSlots: number;
  maxParkingSlots: number;
  maxOnTrackVehicles: number;
}

export type MechanicTag = 'mystery' | 'ice' | 'key_lock';

export interface LevelMechanicsConfig {
  /** 被前方挡住的车辆中隐藏颜色的盲盒车数量 */
  mysteryCount?: number;
  /** 场上临路/前排覆盖冰冻层的果蔬数量（邻格收集即融化） */
  iceCount?: number;
  /** 钥匙果 ↔ 锁链车联动对数 */
  keyLockCount?: number;
}

export interface ParkingGridCarConfig {
  color: FruitColor;
  size: VehicleSize;
  dir: GridDir;
  row: number;
  col: number;
  mystery?: boolean;
  lockedByKeyId?: number;
}

export interface ParkingGridConfig {
  rows: number;
  cols: number;
  cars: ParkingGridCarConfig[];
}

export interface ItemSlotState {
  type: ItemType;
  displayName: string;
  usedInLevel: number;
  maxPerLevel: number;
  charges: number;
  freeUnlockedInLevel: boolean;
  freeUnlockMethod: UnlockMethod;
  diamondCost: number;
}

export interface DiamondPackage {
  id: string;
  title: string;
  diamonds: number;
  priceYuan: number;
  tag?: string;
}

export interface LevelConfig {
  levelId: number;
  mode?: BoardMode;
  modeLevelIndex?: number;
  name: string;
  subtitle: string;
  isTutorial?: boolean;
  /** 可选：候车区 3 辆同色自动合车开关（默认关闭） */
  enableThreeMerge?: boolean;
  colors: FruitColor[];
  /** 圆形模式棋盘配置、初始可见环与最外圈续补储备队列 */
  board: CircularBoardConfig;
  initialRings: (FruitColor | null)[][];
  circularOuterPools?: FruitColor[][];
  /** 矩形三拐弯模式配置、初始立体多层栈 [lane][depth][bottom..top] 与外墙箭头储备队列 */
  rectBoard?: RectBoardConfig;
  initialRectStacks?: FruitColor[][][];
  rectSpawnerPools?: FruitColor[][];
  vehicleSpecs: VehicleSpecConfig;
  capacity: CapacityConfig;
  vehicleSpeed: number;
  minVehicleGap: number;
  animTimeoutSec: number;
  dispatchMode: 'ParkingJam' | 'ColumnQueue';
  parkingGrid: ParkingGridConfig;
  columnQueues?: { color: FruitColor; size: VehicleSize }[][];
  /** Phase 2 可选机关配置（未填或全 0 时完全退回纯净模式） */
  mechanics?: LevelMechanicsConfig;
}

export interface TileModel {
  id: TileId;
  color: FruitColor;
  state: TileState;
  lockToken: AnimToken;
  /** 圆形模式：圈号 (0=最内圈)；矩形模式：距道路水平深度 (0=直接接触道路) */
  ring: number;
  /** 圆形模式：角槽索引；矩形模式：通道 laneIndex */
  slot: number;
  /** 矩形模式：在同一格位竖直栈中的层高 (0=最底层, 越大越靠顶)；圆形模式恒为 0 */
  stackLevel: number;
  logicalPos: Vec2;
  targetSize: number;
  /** 若存在，代表该果蔬携带钥匙，收集后即解锁对应 lockedByKeyId 的锁链车 */
  keyId?: number;
  /** 冰冻层数 (>0 时不可直接收集，相邻果蔬收集时自动融化 1 层) */
  iceLayers?: number;
}

export interface VehicleModel {
  id: VehicleId;
  color: VehicleColor;
  size: VehicleSize;
  state: VehicleState;
  capacity: number;
  remaining: number;
  trackDist: number;
  prevTrackDist: number;
  routeProgress: number;
  goToParkingAfterTrack: boolean;
  loadedFruits: FruitColor[];
  transitionFrom?: Vec2;
  transitionTo?: Vec2;
  transitionProgress?: number;
  reservationId?: number;
  dir8: Dir8;
  worldPos: Vec2;
  isVip?: boolean;
  stalledLoops?: number;
  collectedThisLoop?: number;
  /** true 表示处于盲盒未揭晓状态（被前车挡住时不暴露颜色，前方畅通自动揭晓） */
  mystery?: boolean;
  /** 若存在，表示被铁链锁定，需先收集对应 keyId 的钥匙果解锁 */
  lockedByKeyId?: number;
}

export interface TileMoveStep {
  taskId: AnimTaskId;
  tileId: TileId;
  color: FruitColor;
  fromRing: number;
  fromSlot: number;
  toRing: number;
  toSlot: number;
  fromPos: Vec2;
  toPos: Vec2;
  fromSize: number;
  toSize: number;
  /** true 表示由入口箭头或最外圈储备新弹入的果蔬 */
  isSpawn?: boolean;
  /** true 表示同格立体栈顶层被消后，下层果蔬触发重力垂直下落动画 */
  isVerticalDrop?: boolean;
  delaySec?: number;
}

export interface RefillPlan {
  levelGen: number;
  token: AnimToken;
  moves: TileMoveStep[];
}

export interface GameRuntimeSnapshot {
  levelId: number;
  mode: BoardMode;
  modeLevelIndex: number;
  levelGen: number;
  status: GameStatus;
  /** 总剩余果蔬数（= 场上活跃果蔬 + 储备队列果蔬） */
  remainingTiles: number;
  /** 当前场上可见的活跃果蔬数（矩形含各格立体叠高全层数） */
  onBoardTiles: number;
  /** 外圈/入口箭头待续补的储备果蔬数 */
  reserveTiles: number;
  totalInitialTiles: number;
  remainingParkingCars: number;
  innerRingColors: FruitColor[];
  parkedVehicles: {
    id: VehicleId;
    color: VehicleColor;
    remaining: number;
    capacity: number;
    size: VehicleSize;
    slot: number;
  }[];
  vipVehicles: {
    id: VehicleId;
    color: VehicleColor;
    remaining: number;
    capacity: number;
    size: VehicleSize;
  }[];
  parkingSlotCount: number;
  parkingMaxSlots: number;
  onTrackCount: number;
  maxOnTrack: number;
  dispatchableCount: number;
  hasPendingAnimation: boolean;
  canMakeProgress: boolean;
  speedScale: number;
  diamonds: number;
  selectionMode: SelectionMode;
  itemStates: Record<ItemType, ItemSlotState>;
  comboCount: number;
  elapsedSec?: number;
  usedItems?: number;
  feverCharge?: number;
  feverActive?: boolean;
  feverRemainSec?: number;
  reviveCount?: number;
}

export interface EventMap {
  levelLoaded: { levelId: number; mode: BoardMode; levelGen: number; config: LevelConfig };
  vehicleDispatched: { vehicleId: VehicleId; directToTrack: boolean; fromPos: Vec2; toPos: Vec2 };
  vehicleBlocked: { vehicleId: VehicleId; blockerId: VehicleId | null; dir: GridDir };
  vehicleMoved: { vehicleId: VehicleId; pose: TrackPose };
  tileCollected: {
    vehicleId: VehicleId;
    tileId: TileId;
    color: FruitColor;
    fromPos: Vec2;
    toPos: Vec2;
    remainingAfter: number;
    combo: number;
  };
  tileSpawned: {
    tileId: TileId;
    laneIndex: number;
    color: FruitColor;
    spawnerPos: Vec2;
    toPos: Vec2;
  };
  vehicleParked: { vehicleId: VehicleId; slotIndex: number; isVip?: boolean };
  vehicleExitedFull: { vehicleId: VehicleId; color: VehicleColor; pos: Vec2 };
  vipVehicleActivated: { vehicleId: VehicleId; color: VehicleColor; fromPos: Vec2; directToTrack: boolean };
  rainbowVehicleActivated: { vehicleId: VehicleId; fromPos: Vec2; directToTrack: boolean };
  boardSorted: { movedCount: number };
  refillPlanned: { plan: RefillPlan };
  animGroupClosed: { levelGen: number; token: AnimToken; reason: AnimEndReason; unlockedTileIds: TileId[] };
  itemUsed: { type: ItemType; detail: string };
  slotExpanded: { newSlotCount: number; maxSlots: number };
  diamondsChanged: { diamonds: number; delta: number; reason: string };
  feverChanged: { active: boolean; charge: number; remainSec: number };
  keyCollected: { keyId: number; fromPos: Vec2; unlockedTargets: Array<{ vehicleId: VehicleId; pos: Vec2 }> };
  vehicleUnlocked: { vehicleId: VehicleId; keyId: number; pos: Vec2 };
  tileThawed: { tileId: TileId; pos: Vec2; color: FruitColor };
  mysteryRevealed: { vehicleId: VehicleId; pos: Vec2; color: FruitColor };
  gameStatusChanged: { status: GameStatus; reason: string };
  stateRestored: { levelId: number; mode: BoardMode; levelGen: number };
}
