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

export interface RectLaneConfig {
  laneIndex: number;
  row: number;
  side: 'left' | 'right';
  cells: number;
  hasSpawner: boolean;
}

export interface RectBoardConfig {
  originX: number;
  originY: number;
  cellSize: number;
  tileSize: number;
  rows: number;
  cols: number;
  roadSpanCols: number;
  roadWidth: number;
  roadStartCols: number[];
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
  name: string;
  subtitle: string;
  boardMode: BoardMode;
  isTutorial?: boolean;
  /** 可选：候车区 3 辆同色自动合车开关（默认关闭） */
  enableThreeMerge?: boolean;
  colors: FruitColor[];
  board: CircularBoardConfig;
  initialRings: (FruitColor | null)[][];
  rectBoard?: RectBoardConfig;
  initialRectLanes?: (FruitColor | null)[][];
  initialRectReserves?: FruitColor[][];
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
  delaySec?: number;
}

export interface TileSpawnStep {
  taskId: AnimTaskId;
  tileId: TileId;
  color: FruitColor;
  laneIndex: number;
  toDepth: number;
  fromPos: Vec2;
  toPos: Vec2;
  size: number;
  delaySec?: number;
}

export interface RefillPlan {
  levelGen: number;
  token: AnimToken;
  moves: TileMoveStep[];
  spawns: TileSpawnStep[];
}

export interface GameRuntimeSnapshot {
  levelId: number;
  levelGen: number;
  boardMode: BoardMode;
  status: GameStatus;
  remainingTiles: number;
  visibleRemainingTiles: number;
  reserveRemainingTiles: number;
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
  stateRestored: { levelId: number; levelGen: number };
}
