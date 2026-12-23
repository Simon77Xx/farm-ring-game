import type { BoardMode, FruitColor, GridDir, ItemType, Vec2, VehicleId } from '../../core/types';

export type AppScreen = 'lobby' | 'playing';

export interface HitRegion {
  id: string;
  kind:
    | 'hud_speed'
    | 'hud_settings'
    | 'hud_diamond_shop'
    | 'hud_mode'
    | 'hud_home'
    | 'hud_theme'
    | 'item'
    | 'parking_slot'
    | 'vip_slot'
    | 'expand_slot'
    | 'dispatch_car'
    | 'modal_btn'
    | 'lobby_btn';
  x: number;
  y: number;
  w: number;
  h: number;
  vehicleId?: VehicleId;
  itemType?: ItemType;
  modeTarget?: BoardMode;
  action?: string;
}

export type ActiveModal =
  | { type: 'none' }
  | {
      type: 'unlock_prompt';
      purpose: 'expand_slot' | 'item_free' | 'item_diamond' | 'revive';
      method: 'ad' | 'share' | 'diamond';
      itemType?: ItemType;
      title: string;
      desc: string;
      costDiamonds?: number;
      watchingProgress?: number;
    }
  | { type: 'diamond_shop'; fromLabel?: string }
  | { type: 'settings' }
  | { type: 'theme_picker' }
  | { type: 'leaderboard' };

export interface FlyingFruitFx {
  color: FruitColor;
  from: Vec2;
  vehicleId: VehicleId;
  fallbackTo: Vec2;
  elapsed: number;
  duration: number;
}

export interface ParticleFx {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  gravity?: number;
  elapsed: number;
  duration: number;
}

export interface FloatTextFx {
  text: string;
  x: number;
  y: number;
  color: string;
  size: number;
  elapsed: number;
  duration: number;
}

export interface BlockedShakeFx {
  vehicleId: VehicleId;
  dir: GridDir;
  elapsed: number;
  duration: number;
}

export interface SpawnerFlashFx {
  laneIndex: number;
  elapsed: number;
  duration: number;
}

export interface CarPopFx {
  vehicleId: VehicleId;
  elapsed: number;
  duration: number;
}

export const LOGICAL_W = 750;
export const LOGICAL_H = 1334;
