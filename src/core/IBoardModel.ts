import type { AnimLockGuard } from './AnimLockGuard';
import type {
  AnimToken,
  BoardMode,
  FruitColor,
  TileId,
  TileModel,
  TileMoveStep,
  TileSpawnStep,
  Vec2,
  VehicleColor,
} from './types';

export type SerializedBoardData =
  | {
      mode: 'circular';
      rings: (FruitColor | null)[][];
    }
  | {
      mode: 'rect';
      lanes: (FruitColor | null)[][];
      reserves: FruitColor[][];
    };

export interface RefillBuildResult {
  token: AnimToken;
  moves: TileMoveStep[];
  spawns: TileSpawnStep[];
}

export interface IBoardModel {
  readonly mode: BoardMode;
  readonly totalInitialTiles: number;
  getBoardCenter(): Vec2;
  allActiveTiles(): TileModel[];
  remainingCount(): number;
  visibleRemainingCount(): number;
  reserveRemainingCount(): number;
  countRemainingByColor(): Record<FruitColor, number>;
  getTileAt(depth: number, slotOrLane: number): TileModel | null;
  getTileById(id: TileId): TileModel | null;
  innerRingIdleColors(): FruitColor[];
  countInnerRingColor(color: VehicleColor): number;
  hasInnerRingColor(color: VehicleColor, includeMoving?: boolean): boolean;
  removeTile(id: TileId): TileModel | null;
  rebalanceForRainbowCollection(
    collectedColor: FruitColor,
    pureVehicleDemandByColor: Partial<Record<FruitColor, number>>
  ): boolean;
  sortFruitsForPriority(priorityColors: FruitColor[]): number;
  unlockTiles(tileIds: TileId[], token: AnimToken): void;
  serializeBoard(): SerializedBoardData;
  restoreBoard(data: SerializedBoardData): void;
}

export interface IRefillStrategy<TBoard extends IBoardModel = IBoardModel> {
  buildAndApplyPlan(
    board: TBoard,
    lockGuard: AnimLockGuard,
    levelGen: number,
    timeoutSec: number
  ): RefillBuildResult | null;
}
