import type {
  CapacityPolicy,
  FruitColor,
  GameStatus,
  ItemSlotState,
  ItemType,
  VehicleModel,
} from './types';

export interface SerializedGameState {
  version: 3;
  savedAt: number;
  levelId: number;
  policy: CapacityPolicy;
  speedScale: number;
  elapsedSec: number;
  usedItems: number;
  comboCount: number;
  diamonds: number;
  nextVehicleId: number;
  nextRouteProgress: number;
  rings: (FruitColor | null)[][];
  vehicles: VehicleModel[];
  parkingSlots: (number | null)[];
  vipSlots: number[];
  dispatchData: unknown;
  itemStates: Record<ItemType, ItemSlotState>;
  status: GameStatus;
}

export class GameStateSerializer {
  static readonly STORAGE_KEY = 'farm_ring_game_save_v3';

  static stringify(state: SerializedGameState): string {
    return JSON.stringify(state);
  }

  static parse(json: string): SerializedGameState | null {
    try {
      const obj = JSON.parse(json) as Partial<SerializedGameState>;
      if (!obj || obj.version !== 3 || typeof obj.levelId !== 'number' || !Array.isArray(obj.rings)) {
        return null;
      }
      return obj as SerializedGameState;
    } catch {
      return null;
    }
  }
}
