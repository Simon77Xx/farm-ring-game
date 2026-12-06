import type { Dir8, FruitColor, VehicleColor, VehicleSize } from '../core/types';

export const FRUIT_ASSET_MAP: Record<FruitColor, string> = {
  peach: './assets/fruits/fruit_1.png',
  purple: './assets/fruits/fruit_2.png',
  pink: './assets/fruits/fruit_3.png',
  yellow: './assets/fruits/fruit_4.png',
  blue: './assets/fruits/fruit_5.png',
  orange: './assets/fruits/fruit_6.png',
  green: './assets/fruits/fruit_7.png',
  red: './assets/fruits/fruit_8.png',
  cyan: './assets/fruits/fruit_9.png',
};

export const COLOR_HEX_MAP: Record<VehicleColor, string> = {
  red: '#ef4444',
  yellow: '#facc15',
  blue: '#3b82f6',
  green: '#22c55e',
  orange: '#f97316',
  purple: '#a855f7',
  pink: '#ec4899',
  cyan: '#84cc16',
  peach: '#fb7185',
};

export const COLOR_LABEL_CN: Record<VehicleColor, string> = {
  red: '草莓红',
  yellow: '柠檬黄',
  blue: '蓝莓蓝',
  green: '西瓜绿',
  orange: '甜橙',
  purple: '葡萄紫',
  pink: '火龙果粉',
  cyan: '青苹果',
  peach: '水蜜桃',
};

export const TRACK_ASSET_URL = './assets/track/track_omega.png';

export function getCarAssetUrl(size: VehicleSize, dir: Dir8, color: VehicleColor): string {
  return `./assets/cars/car_${size}_${dir}_${color}.png`;
}

export const ALL_SIZES: VehicleSize[] = ['S', 'M', 'L'];
export const ALL_DIRS: Dir8[] = ['U', 'UR', 'R', 'DR', 'D', 'DL', 'L', 'UL'];
export const ALL_VEHICLE_COLORS: VehicleColor[] = [
  'red',
  'yellow',
  'blue',
  'green',
  'orange',
  'purple',
  'pink',
  'cyan',
  'peach',
];
