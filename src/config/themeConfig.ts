import type { Dir8, FruitColor, VehicleColor, VehicleSize } from '../core/types';

/**
 * 9 种高对比果蔬 ↔ 9 种车模 100% 肉眼对齐映射 + 彩色万能车：
 * - cyan / brown 使用与官方车模完全一致的 3D 同风重着色贴图
 * - 其余 7 色均为官方原画一对一天然匹配
 */
export const FRUIT_ASSET_MAP: Record<FruitColor, string> = {
  red: './assets/fruits/fruit_8.png',      // 红草莓 ↔ 红色车
  yellow: './assets/fruits/fruit_4.png',   // 黄柠檬 ↔ 黄色车
  blue: './assets/fruits/fruit_5.png',     // 蓝蓝莓 ↔ 蓝色车
  green: './assets/fruits/fruit_7.png',    // 绿西瓜 ↔ 绿色车
  orange: './assets/fruits/fruit_6.png',   // 甜橙   ↔ 橙色车
  purple: './assets/fruits/fruit_2.png',   // 葡萄   ↔ 紫色车
  pink: './assets/fruits/fruit_3.png',     // 火龙果 ↔ 粉色车
  cyan: './assets/fruits/fruit_cyan.png',  // 湖青果 ↔ 湖青色车
  brown: './assets/fruits/fruit_brown.png',// 可可棕 ↔ 深棕色车
};

export const COLOR_HEX_MAP: Record<VehicleColor, string> = {
  red: '#ef4444',
  yellow: '#facc15',
  blue: '#3b82f6',
  green: '#22c55e',
  orange: '#f97316',
  purple: '#a855f7',
  pink: '#ec4899',
  cyan: '#06b6d4',
  brown: '#7c3f1d',
  rainbow: '#38bdf8',
};

export const COLOR_LABEL_CN: Record<VehicleColor, string> = {
  red: '草莓红',
  yellow: '柠檬黄',
  blue: '蓝莓蓝',
  green: '西瓜绿',
  orange: '甜橙',
  purple: '葡萄紫',
  pink: '火龙果粉',
  cyan: '湖青色',
  brown: '可可棕',
  rainbow: '炫彩万能',
};

export const TRACK_ASSET_URL = './assets/track/track_omega.png';

export function getCarAssetUrl(size: VehicleSize, dir: Dir8, color: VehicleColor): string {
  // 资源包中棕色(原咖)文件后缀为 _peach
  const fileColor = color === 'brown' ? 'peach' : color;
  return `./assets/cars/car_${size}_${dir}_${fileColor}.png`;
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
  'brown',
  'rainbow',
];
