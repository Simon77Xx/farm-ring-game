import type { Dir8, FruitColor, VehicleColor, VehicleSize } from '../core/types';

/**
 * 9 种高对比果蔬 ↔ 9 种车模 100% 肉眼对齐映射 + 彩色万能车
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

export type ThemeId = 'orchard' | 'autumn' | 'nightmarket';

export interface GameTheme {
  id: ThemeId;
  name: string;
  desc: string;
  badgeColor: string;
  // 圆形模式背景渐变
  circBgTop: string;
  circBgMid: string;
  // 矩形模式背景渐变
  rectBgTop: string;
  rectBgMid: string;
  // 下方停车场底色
  lowerBgTop: string;
  lowerBgBottom: string;
  // 网格线
  circGridColor: string;
  rectGridColor: string;
  // 棋盘底板与边框
  circPadStroke: string;
  circPadFill: string;
  rectFloorFill: string;
  rectWoodOuter: string;
  rectWoodInner: string;
  // 停车场框色
  lotFill: string;
  lotBorder: string;
  slotTrayFill: string;
  slotTrayBorder: string;
  // 大厅背景
  lobbyTop: string;
  lobbyMid: string;
  lobbyBottom: string;
  lobbyAccent: string;
  // Fever 流光色
  feverColorA: string;
  feverColorB: string;
  // UI 预览色块
  previewSwatches: [string, string, string];
}

export const GAME_THEMES: Record<ThemeId, GameTheme> = {
  orchard: {
    id: 'orchard',
    name: '阳光果园',
    desc: '经典清新草坪 · 原木暖框',
    badgeColor: '#16a34a',
    circBgTop: '#cfe8d5',
    circBgMid: '#e2efe5',
    rectBgTop: '#2c7744',
    rectBgMid: '#3b9056',
    lowerBgTop: '#d6dee8',
    lowerBgBottom: '#c8d3df',
    circGridColor: 'rgba(255, 255, 255, 0.35)',
    rectGridColor: 'rgba(255, 255, 255, 0.08)',
    circPadStroke: 'rgba(255, 255, 255, 0.92)',
    circPadFill: 'rgba(248, 251, 245, 0.88)',
    rectFloorFill: '#ece2cf',
    rectWoodOuter: '#b8834b',
    rectWoodInner: '#d4a36a',
    lotFill: '#f1f5f9',
    lotBorder: '#cbd5e1',
    slotTrayFill: '#6b7280',
    slotTrayBorder: '#9ca3af',
    lobbyTop: '#165232',
    lobbyMid: '#267849',
    lobbyBottom: '#0f3622',
    lobbyAccent: '#bef264',
    feverColorA: '#f59e0b',
    feverColorB: '#facc15',
    previewSwatches: ['#2c7744', '#ece2cf', '#facc15'],
  },
  autumn: {
    id: 'autumn',
    name: '秋日庄园',
    desc: '暖阳枫叶金野 · 胡桃木框',
    badgeColor: '#ea580c',
    circBgTop: '#f3d9b1',
    circBgMid: '#fae8c8',
    rectBgTop: '#92400e',
    rectBgMid: '#b45309',
    lowerBgTop: '#e7ddd0',
    lowerBgBottom: '#d8c9b8',
    circGridColor: 'rgba(255, 247, 237, 0.42)',
    rectGridColor: 'rgba(255, 237, 213, 0.12)',
    circPadStroke: 'rgba(255, 251, 235, 0.95)',
    circPadFill: 'rgba(254, 247, 232, 0.92)',
    rectFloorFill: '#f5ead6',
    rectWoodOuter: '#78350f',
    rectWoodInner: '#a16207',
    lotFill: '#faf5ee',
    lotBorder: '#d6c3ac',
    slotTrayFill: '#78716c',
    slotTrayBorder: '#a8a29e',
    lobbyTop: '#7c2d12',
    lobbyMid: '#b45309',
    lobbyBottom: '#431407',
    lobbyAccent: '#fde047',
    feverColorA: '#ef4444',
    feverColorB: '#fb923c',
    previewSwatches: ['#b45309', '#f5ead6', '#fb923c'],
  },
  nightmarket: {
    id: 'nightmarket',
    name: '暮色夜市',
    desc: '微光靛蓝星夜 · 炫彩对比',
    badgeColor: '#7c3aed',
    circBgTop: '#243056',
    circBgMid: '#314170',
    rectBgTop: '#1e1b4b',
    rectBgMid: '#312e81',
    lowerBgTop: '#334155',
    lowerBgBottom: '#1e293b',
    circGridColor: 'rgba(199, 210, 254, 0.10)',
    rectGridColor: 'rgba(199, 210, 254, 0.08)',
    circPadStroke: 'rgba(165, 180, 252, 0.65)',
    circPadFill: 'rgba(241, 245, 249, 0.92)',
    rectFloorFill: '#e2e8f0',
    rectWoodOuter: '#4c1d95',
    rectWoodInner: '#6d28d9',
    lotFill: '#e2e8f0',
    lotBorder: '#64748b',
    slotTrayFill: '#334155',
    slotTrayBorder: '#64748b',
    lobbyTop: '#17153b',
    lobbyMid: '#2e236c',
    lobbyBottom: '#0f172a',
    lobbyAccent: '#38bdf8',
    feverColorA: '#ec4899',
    feverColorB: '#38bdf8',
    previewSwatches: ['#312e81', '#e2e8f0', '#ec4899'],
  },
};

export const THEME_LIST: GameTheme[] = [
  GAME_THEMES.orchard,
  GAME_THEMES.autumn,
  GAME_THEMES.nightmarket,
];

export const TRACK_ASSET_URL = './assets/track/track_omega.png';

export function getCarAssetUrl(size: VehicleSize, dir: Dir8, color: VehicleColor): string {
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
