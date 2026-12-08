import type { SerializedBoardData } from './BoardModel';
import type {
  BoardMode,
  CapacityPolicy,
  GameStatus,
  ItemSlotState,
  ItemType,
  VehicleModel,
} from './types';

export interface SerializedGameState {
  version: 4;
  savedAt: number;
  levelId: number;
  mode: BoardMode;
  policy: CapacityPolicy;
  speedScale: number;
  elapsedSec: number;
  usedItems: number;
  comboCount: number;
  diamonds: number;
  nextVehicleId: number;
  nextRouteProgress: number;
  boardData: SerializedBoardData;
  vehicles: VehicleModel[];
  parkingSlots: (number | null)[];
  vipSlots: number[];
  dispatchData: unknown;
  itemStates: Record<ItemType, ItemSlotState>;
  status: GameStatus;
}

export class GameStateSerializer {
  static readonly STORAGE_KEY = 'farm_ring_game_save_v4';

  static stringify(state: SerializedGameState): string {
    return JSON.stringify(state);
  }

  static parse(json: string): SerializedGameState | null {
    try {
      const obj = JSON.parse(json) as Partial<SerializedGameState>;
      if (
        !obj ||
        obj.version !== 4 ||
        typeof obj.levelId !== 'number' ||
        !obj.boardData ||
        (obj.mode !== 'circular' && obj.mode !== 'rect')
      ) {
        return null;
      }
      return obj as SerializedGameState;
    } catch {
      return null;
    }
  }
}
