export type TileId = number;
export type VehicleId = number;
export type AnimToken = number;
export type AnimTaskId = number;

export type FruitColor =
  | 'red'
  | 'yellow'
  | 'blue'
  | 'green'
  | 'orange'
  | 'purple'
  | 'pink'
  | 'cyan'
  | 'peach';

export type VehicleColor = FruitColor;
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
export type ItemType = 'Refresh' | 'VipRemove' | 'Sort';
export type UnlockMethod = 'share' | 'ad';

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
  /** 闭合环兼容起始弧度；马蹄形开口环优先使用 arcStartDeg + arcSpanDeg */
  startAngleRad: number;
  /** 马蹄形开口环起始角（角度制，屏幕坐标 +X=0°, +Y=90° 顺时针，默认 164°） */
  arcStartDeg?: number;
  /** 马蹄形顺时针跨度角（角度制，默认 212°，即 164° 经顶部 270° 至 16°） */
  arcSpanDeg?: number;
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
  color: VehicleColor;
  size: VehicleSize;
  dir: GridDir;
  /** 车头所在格（含朝向反方向延伸 footprint 格） */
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
  name: string;
  subtitle: string;
  isTutorial?: boolean;
  colors: FruitColor[];
  board: CircularBoardConfig;
  /** rings[k][slotIdx] = FruitColor | null */
  initialRings: (FruitColor | null)[][];
  vehicleSpecs: VehicleSpecConfig;
  capacity: CapacityConfig;
  vehicleSpeed: number;
  minVehicleGap: number;
  animTimeoutSec: number;
  dispatchMode: 'ParkingJam' | 'ColumnQueue';
  parkingGrid: ParkingGridConfig;
  columnQueues?: { color: VehicleColor; size: VehicleSize }[][];
}

export interface TileModel {
  id: TileId;
  color: FruitColor;
  state: TileState;
  lockToken: AnimToken;
  ring: number;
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
  /** 满槽绕圈兜底计数（仅用于在满候车槽且彻底无匹配时识别死局，绝不销毁未满车） */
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
}

export interface RefillPlan {
  levelGen: number;
  token: AnimToken;
  moves: TileMoveStep[];
}

export interface GameRuntimeSnapshot {
  levelId: number;
  levelGen: number;
  status: GameStatus;
  remainingTiles: number;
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
  parkingSlotCount: number;
  parkingMaxSlots: number;
  onTrackCount: number;
  maxOnTrack: number;
  dispatchableCount: number;
  hasPendingAnimation: boolean;
  canMakeProgress: boolean;
  speedScale: number;
  diamonds: number;
  vipSelecting: boolean;
  itemStates: Record<ItemType, ItemSlotState>;
  comboCount: number;
}

export interface EventMap {
  levelLoaded: { levelId: number; levelGen: number; config: LevelConfig };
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
  vehicleParked: { vehicleId: VehicleId; slotIndex: number };
  vehicleExitedFull: { vehicleId: VehicleId; color: VehicleColor; pos: Vec2 };
  vipVehicleEliminated: {
    vehicleId: VehicleId;
    color: FruitColor;
    fromPos: Vec2;
    extractedTiles: { color: FruitColor; fromPos: Vec2 }[];
  };
  boardSorted: { movedCount: number };
  refillPlanned: { plan: RefillPlan };
  animGroupClosed: { levelGen: number; token: AnimToken; reason: AnimEndReason; unlockedTileIds: TileId[] };
  itemUsed: { type: ItemType; detail: string };
  slotExpanded: { newSlotCount: number; maxSlots: number };
  diamondsChanged: { diamonds: number; delta: number; reason: string };
  gameStatusChanged: { status: GameStatus; reason: string };
  stateRestored: { levelId: number; levelGen: number };
}
