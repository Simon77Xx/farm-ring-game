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

/** 矩形 / 折线模式中的单条水平果蔬通道 */
export interface RectLaneConfig {
  laneIndex: number;
  row: number;
  side: 'left' | 'right';
  /** 直接接触道路外轮廓的前排第 0 格 (depth=0) 中心坐标 */
  frontPos: Vec2;
  /** 朝向道路的水平推进方向：左侧通道 +1 (向右)，右侧通道 -1 (向左) */
  pushDirX: 1 | -1;
  /** 本通道场上可见的固定列数 */
  visibleDepth: number;
  /** 墙边入口箭头坐标 */
  spawnerPos: Vec2;
  /** 是否有补充入口箭头 */
  hasSpawner: boolean;
}

/** 矩形 / Z 字折线棋盘配置 */
export interface RectBoardConfig {
  frameX: number;
  frameY: number;
  frameW: number;
  frameH: number;
  wallThickness: number;
  tileSize: number;
  stepX: number;
  stepY: number;
  roadWidth: number;
  /** 进场引道 -> Z 字折线收集段 -> 隧道离场段的关键折点 */
  roadWaypoints: Vec2[];
  /** 圆角折弯半径 */
  cornerRadius: number;
  /** 入口弧长占比/终点索引 */
  collectStartWaypointIndex: number;
  collectEndWaypointIndex: number;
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

export interface ParkingGridCarConfig {
  color: FruitColor;
  size: VehicleSize;
  dir: GridDir;
  row: number;
  col: number;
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
  /** 棋盘玩法模式：circular（同心环）或 rect（矩形折线） */
  mode?: BoardMode;
  /** 当前模式内的显示关号（1, 2, 3...） */
  modeLevelIndex?: number;
  name: string;
  subtitle: string;
  isTutorial?: boolean;
  /** 可选：候车区 3 辆同色自动合车开关（默认关闭） */
  enableThreeMerge?: boolean;
  colors: FruitColor[];
  /** 圆形模式棋盘配置（矩形模式亦可留默认占位以兼容快照中心点） */
  board: CircularBoardConfig;
  initialRings: (FruitColor | null)[][];
  /** 矩形折线模式棋盘配置与初始通道/入口候选池 */
  rectBoard?: RectBoardConfig;
  initialRectLanes?: (FruitColor | null)[][];
  rectSpawnerPools?: FruitColor[][];
  vehicleSpecs: VehicleSpecConfig;
  capacity: CapacityConfig;
  vehicleSpeed: number;
  minVehicleGap: number;
  animTimeoutSec: number;
  dispatchMode: 'ParkingJam' | 'ColumnQueue';
  parkingGrid: ParkingGridConfig;
  columnQueues?: { color: FruitColor; size: VehicleSize }[][];
}

export interface TileModel {
  id: TileId;
  color: FruitColor;
  state: TileState;
  lockToken: AnimToken;
  /** 圆形模式：圈号 (0=最内圈)；矩形模式：距道路深度 (0=直接接触道路) */
  ring: number;
  /** 圆形模式：角槽索引；矩形模式：水平通道 laneIndex */
  slot: number;
  logicalPos: Vec2;
  targetSize: number;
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
  /** true 表示由矩形模式入口箭头新弹出的果蔬，false/undefined 表示已有块直线平移 */
  isSpawn?: boolean;
  /** 逐层/弹出微延迟（秒），呈现整齐的依次掉落与先推后弹节奏 */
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
  /** 总剩余果蔬数（= 场上活跃果蔬 + 矩形入口候选池储备） */
  remainingTiles: number;
  /** 当前场上可见的活跃果蔬数 */
  onBoardTiles: number;
  /** 入口箭头候选池剩余未弹出储备数（圆形模式恒为 0） */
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
  gameStatusChanged: { status: GameStatus; reason: string };
  stateRestored: { levelId: number; mode: BoardMode; levelGen: number };
}
