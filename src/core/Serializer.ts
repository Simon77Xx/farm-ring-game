import type {
  CapacityPolicy,
  FruitColor,
  GameStatus,
  ItemType,
  VehicleModel,
} from './types';

export interface SerializedGameState {
  version: 1;
  savedAt: number;
  levelId: number;
  policy: CapacityPolicy;
  speedScale: number;
  elapsedSec: number;
  usedItems: number;
  comboCount: number;
  nextVehicleId: number;
  nextRouteProgress: number;
  rings: (FruitColor | null)[][];
  vehicles: VehicleModel[];
  parkingSlots: (number | null)[];
  dispatchData: unknown;
  inventory: Record<ItemType, number>;
  status: GameStatus;
}

export class GameStateSerializer {
  static readonly STORAGE_KEY = 'farm_ring_demo_save_v1';

  static stringify(state: SerializedGameState): string {
    return JSON.stringify(state);
  }

  static parse(json: string): SerializedGameState | null {
    try {
      const obj = JSON.parse(json) as Partial<SerializedGameState>;
      if (!obj || obj.version !== 1 || typeof obj.levelId !== 'number' || !Array.isArray(obj.rings)) {
        return null;
      }
      return obj as SerializedGameState;
    } catch {
      return null;
    }
  }
}
