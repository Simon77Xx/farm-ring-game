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
export type ItemType = 'ExpandSlot' | 'ShuffleDispatch' | 'RainbowCar';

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
  /** 车头所在格（含朝向足迹向后延伸 footprint 格） */
  row: number;
  col: number;
}

export interface ParkingGridConfig {
  rows: number;
  cols: number;
  cars: ParkingGridCarConfig[];
}

export interface LevelConfig {
  levelId: number;
  name: string;
  subtitle: string;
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
  /** 可选 3 列队列模式配置（证明上下区策略可热切） */
  columnQueues?: { color: VehicleColor; size: VehicleSize }[][];
  initialItems: Record<ItemType, number>;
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
  /** 轨道模长坐标（位姿采样用） */
  trackDist: number;
  /** 上一帧轨道模长坐标（区间扫描用） */
  prevTrackDist: number;
  /** 全车共享坐标系单调递增全局进度（排序与防追尾用） */
  routeProgress: number;
  /** 离开轨道后是否去候车槽 */
  goToParkingAfterTrack: boolean;
  /** 车厢内已装载水果颜色记录（供车厢视觉反馈） */
  loadedFruits: FruitColor[];
  /** 出库/入槽插值用起点与终点 */
  transitionFrom?: Vec2;
  transitionTo?: Vec2;
  transitionProgress?: number;
  /** 预留名额句柄 ID（车尾清场交接/回滚协议用） */
  reservationId?: number;
  /** 当前展示朝向 */
  dir8: Dir8;
  worldPos: Vec2;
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

export interface MergeResult {
  mergedVehicleId: VehicleId;
  consumedIds: VehicleId[];
  color: VehicleColor;
  newSize: VehicleSize;
  newCapacity: number;
  newRemaining: number;
  slotIndices: number[];
}

export interface GameRuntimeSnapshot {
  levelId: number;
  levelGen: number;
  status: GameStatus;
  remainingTiles: number;
  totalInitialTiles: number;
  innerRingColors: FruitColor[];
  parkedVehicles: { id: VehicleId; color: VehicleColor; remaining: number; slot: number }[];
  parkingSlotCount: number;
  parkingMaxSlots: number;
  onTrackCount: number;
  maxOnTrack: number;
  dispatchableCount: number;
  hasMergeCandidate: boolean;
  hasPendingAnimation: boolean;
  /** 核心显式计算的可推进性判定（解决“满位但下一步可收”不误判失败） */
  canMakeProgress: boolean;
  speedScale: number;
  items: Record<ItemType, number>;
  comboCount: number;
}

// ---------------- 强类型事件集合 ----------------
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
  vehiclesMerged: MergeResult;
  refillPlanned: { plan: RefillPlan };
  animGroupClosed: { levelGen: number; token: AnimToken; reason: AnimEndReason; unlockedTileIds: TileId[] };
  itemUsed: { type: ItemType; detail: string; spawnVehicleId?: VehicleId };
  gameStatusChanged: { status: GameStatus; reason: string };
  stateRestored: { levelId: number; levelGen: number };
}
