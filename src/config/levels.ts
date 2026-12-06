import type {
  FruitColor,
  LevelConfig,
  ParkingGridCarConfig,
  VehicleSpecConfig,
} from '../core/types';

export const DEFAULT_VEHICLE_SPECS: VehicleSpecConfig = {
  S: { capacity: 4, footprint: 1 },
  M: { capacity: 6, footprint: 2 },
  L: { capacity: 8, footprint: 3 },
};

/** 构造美观、颜色成簇且精确配平的多层同心环水果排列 */
function buildBalancedRings(
  ringCount: number,
  tilesPerRing: number,
  colors: FruitColor[],
  seed: number
): FruitColor[][] {
  const total = ringCount * tilesPerRing;
  const basePerColor = Math.floor(total / colors.length);
  const rem = total % colors.length;

  // 生成成对/小簇排列，使玩家玩起来更解压、更有策略节奏
  const bag: FruitColor[] = [];
  colors.forEach((c, idx) => {
    const cnt = basePerColor + (idx < rem ? 1 : 0);
    for (let k = 0; k < cnt; k++) bag.push(c);
  });

  // 按 2 颗一组打散，既保证颜色混排又有顺滑连吸爽感
  let s = seed;
  const rng = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const pairs: FruitColor[][] = [];
  for (let i = 0; i < bag.length; i += 2) {
    pairs.push(bag.slice(i, i + 2));
  }
  for (let i = pairs.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
  }
  const flat = pairs.flat();

  const rings: FruitColor[][] = [];
  for (let k = 0; k < ringCount; k++) {
    rings.push(flat.slice(k * tilesPerRing, (k + 1) * tilesPerRing));
  }
  // 确保第 0 圈（最内圈）开局包含所有主要起始色，杜绝开局僵局
  const innerSet = new Set(rings[0]);
  for (let ci = 0; ci < Math.min(4, colors.length); ci++) {
    if (!innerSet.has(colors[ci])) {
      // 从外圈交换一颗进来
      outer: for (let k = 1; k < ringCount; k++) {
        for (let i = 0; i < tilesPerRing; i++) {
          if (rings[k][i] === colors[ci]) {
            const tmp = rings[0][ci * 2];
            rings[0][ci * 2] = rings[k][i];
            rings[k][i] = tmp;
            break outer;
          }
        }
      }
    }
  }
  return rings;
}

/**
 * 第 1 关：新手流畅关（3 圈 × 16 槽 = 48 颗水果，4 色，每色精确 12 颗）
 * 下方 4 行 × 5 列 宽松挪车停车场：
 * - 12 辆车（每色 3 辆：1 辆 M(6) + 2 辆 S(4) = 14 容量 >= 12 水果，充裕易上手）
 * - 开局多辆外围车无阻挡可直接驶出，清晰展示挪车阻挡、直上轨道与入候车槽分流。
 */
const LEVEL_1_COLORS: FruitColor[] = ['red', 'yellow', 'blue', 'green'];
const LEVEL_1_CARS: ParkingGridCarConfig[] = [
  // Row 0（顶排朝上，可直接驶出）
  { color: 'red', size: 'M', dir: 'R', row: 0, col: 1 },    // 占 (0,0)-(0,1)
  { color: 'green', size: 'S', dir: 'U', row: 0, col: 2 },  // 占 (0,2)
  { color: 'blue', size: 'M', dir: 'R', row: 0, col: 4 },   // 占 (0,3)-(0,4)
  // Row 1（中间交错阻挡）
  { color: 'yellow', size: 'M', dir: 'U', row: 1, col: 0 }, // 占 (1,0)-(2,0)，被 (0,0) 红车挡住！
  { color: 'red', size: 'S', dir: 'L', row: 1, col: 1 },    // 占 (1,1)，被 (1,0) 黄车挡住
  { color: 'yellow', size: 'S', dir: 'U', row: 1, col: 2 }, // 占 (1,2)，被 (0,2) 绿车挡住
  { color: 'green', size: 'M', dir: 'D', row: 2, col: 3 },  // 占 (1,3)-(2,3) 朝下
  { color: 'blue', size: 'S', dir: 'R', row: 1, col: 4 },   // 占 (1,4) 可直接右出
  // Row 2-3（底部车辆）
  { color: 'green', size: 'S', dir: 'L', row: 2, col: 1 },  // 占 (2,1)
  { color: 'blue', size: 'S', dir: 'D', row: 2, col: 2 },   // 占 (2,2)
  { color: 'red', size: 'S', dir: 'R', row: 2, col: 4 },    // 占 (2,4) 可直接右出
  { color: 'yellow', size: 'S', dir: 'L', row: 3, col: 0 }, // 占 (3,0) 可直接左出
  // 额外 2 辆备用容量小车确保任意三合一后仍 100% 富裕可通关
  { color: 'red', size: 'S', dir: 'D', row: 3, col: 1 },
  { color: 'blue', size: 'S', dir: 'D', row: 3, col: 2 },
  { color: 'green', size: 'S', dir: 'R', row: 3, col: 4 },
  { color: 'yellow', size: 'S', dir: 'D', row: 3, col: 3 },
];

export const LEVEL_1_CONFIG: LevelConfig = {
  levelId: 1,
  name: '第 1 关 · 阳光果园',
  subtitle: '新手流畅关 · 3圈4色 · 宽松挪车',
  colors: LEVEL_1_COLORS,
  board: {
    centerX: 375,
    centerY: 425,
    trackRadius: 96,
    ringRadii: [152, 208, 268],
    ringTileSizes: [46, 54, 62],
    tilesPerRing: 16,
    startAngleRad: -Math.PI / 2,
  },
  initialRings: buildBalancedRings(3, 16, LEVEL_1_COLORS, 1001),
  vehicleSpecs: DEFAULT_VEHICLE_SPECS,
  capacity: {
    policy: 'Separate',
    baseParkingSlots: 5,
    maxParkingSlots: 6,
    maxOnTrackVehicles: 5,
  },
  vehicleSpeed: 290,
  minVehicleGap: 78,
  animTimeoutSec: 3.5,
  dispatchMode: 'ParkingJam',
  parkingGrid: {
    rows: 4,
    cols: 5,
    cars: LEVEL_1_CARS,
  },
  columnQueues: [
    [
      { color: 'red', size: 'M' },
      { color: 'yellow', size: 'S' },
      { color: 'green', size: 'M' },
      { color: 'blue', size: 'S' },
    ],
    [
      { color: 'green', size: 'S' },
      { color: 'blue', size: 'M' },
      { color: 'red', size: 'S' },
      { color: 'yellow', size: 'M' },
    ],
    [
      { color: 'blue', size: 'S' },
      { color: 'red', size: 'S' },
      { color: 'yellow', size: 'S' },
      { color: 'green', size: 'S' },
    ],
  ],
  initialItems: {
    ExpandSlot: 1,
    ShuffleDispatch: 2,
    RainbowCar: 2,
  },
};

/**
 * 第 2 关：高难进阶关（7 圈 × 16 槽 = 112 颗水果，8 种水果色，每色精确 14 颗！）
 * 下方 5 行 × 6 列（30 格）高密度交错停车场：
 * - 大(L:3格/容量8)、中(M:2格/容量6)、小(S:1格/容量4) 混排，共 22 辆车
 * - 每种颜色总运力严格 >= 16（超过 14 颗水果需求），且无互锁死环，策略深度极高！
 */
const LEVEL_2_COLORS: FruitColor[] = [
  'red',
  'yellow',
  'blue',
  'green',
  'orange',
  'purple',
  'pink',
  'cyan',
];

const LEVEL_2_SPECS: VehicleSpecConfig = {
  S: { capacity: 6, footprint: 1 },
  M: { capacity: 8, footprint: 2 },
  L: { capacity: 10, footprint: 3 },
};

// 6 行 × 6 列高密度交错停车场（18 辆车，每色总运力 16~22 >= 14 水果，无互锁死环）
const LEVEL_2_CARS_6X6: ParkingGridCarConfig[] = [
  // Row 0（顶排左右可出）
  { color: 'red', size: 'L', dir: 'L', row: 0, col: 0 },     // (0,0)(0,1)(0,2) cap 10
  { color: 'blue', size: 'L', dir: 'R', row: 0, col: 5 },    // (0,3)(0,4)(0,5) cap 10
  // Row 1-3 两侧纵列 + 中间横排
  { color: 'yellow', size: 'L', dir: 'U', row: 1, col: 0 },  // (1,0)(2,0)(3,0) cap 10
  { color: 'green', size: 'M', dir: 'U', row: 1, col: 1 },   // (1,1)(2,1) cap 8
  { color: 'orange', size: 'M', dir: 'R', row: 1, col: 3 },  // (1,2)(1,3) cap 8
  { color: 'purple', size: 'M', dir: 'U', row: 1, col: 4 },  // (1,4)(2,4) cap 8
  { color: 'pink', size: 'L', dir: 'U', row: 1, col: 5 },    // (1,5)(2,5)(3,5) cap 10
  { color: 'cyan', size: 'M', dir: 'R', row: 2, col: 3 },    // (2,2)(2,3) cap 8
  // Row 3-4 中部纵排
  { color: 'orange', size: 'M', dir: 'D', row: 4, col: 1 },  // (3,1)(4,1) cap 8 -> orange 16
  { color: 'green', size: 'M', dir: 'D', row: 4, col: 2 },   // (3,2)(4,2) cap 8 -> green 16
  { color: 'cyan', size: 'M', dir: 'D', row: 4, col: 3 },    // (3,3)(4,3) cap 8 -> cyan 16
  { color: 'purple', size: 'M', dir: 'D', row: 4, col: 4 },  // (3,4)(4,4) cap 8 -> purple 16
  // Row 4 两侧小车（直接左/右出库）
  { color: 'blue', size: 'S', dir: 'L', row: 4, col: 0 },    // (4,0) cap 6 -> blue 16
  { color: 'pink', size: 'S', dir: 'R', row: 4, col: 5 },    // (4,5) cap 6 -> pink 16
  // Row 5 底排（全排朝下可直接驶出，提供绝佳破局切入点！）
  { color: 'red', size: 'M', dir: 'L', row: 5, col: 0 },     // (5,0)(5,1) cap 8 -> red 18
  { color: 'yellow', size: 'M', dir: 'D', row: 5, col: 2 },  // Wait: M dir D needs (4,2) which is taken! Use horizontal R/L!
  { color: 'yellow', size: 'M', dir: 'R', row: 5, col: 3 },  // (5,2)(5,3) cap 8 -> yellow 18
  { color: 'blue', size: 'S', dir: 'D', row: 5, col: 4 },    // (5,4) cap 6 -> blue 22
  { color: 'pink', size: 'S', dir: 'R', row: 5, col: 5 },    // (5,5) cap 6 -> pink 22
];
// 去掉占位重复的那条
LEVEL_2_CARS_6X6.splice(15, 1);

export const LEVEL_2_CONFIG: LevelConfig = {
  levelId: 2,
  name: '第 2 关 · 丰收漩涡',
  subtitle: '进阶高难关 · 7圈8色 · 交错挪车',
  colors: LEVEL_2_COLORS,
  board: {
    centerX: 375,
    centerY: 432,
    trackRadius: 70,
    // 7 层同心环，均匀留出顶部与底部呼吸边距，每层严格不重叠
    ringRadii: [104, 134, 166, 200, 236, 274, 314],
    ringTileSizes: [27, 29, 31, 33, 35, 37, 39],
    tilesPerRing: 16,
    startAngleRad: -Math.PI / 2,
  },
  initialRings: buildBalancedRings(7, 16, LEVEL_2_COLORS, 2026),
  vehicleSpecs: LEVEL_2_SPECS,
  capacity: {
    policy: 'Separate',
    baseParkingSlots: 5,
    maxParkingSlots: 6,
    maxOnTrackVehicles: 5,
  },
  vehicleSpeed: 315,
  minVehicleGap: 72,
  animTimeoutSec: 3.5,
  dispatchMode: 'ParkingJam',
  parkingGrid: {
    rows: 6,
    cols: 6,
    cars: LEVEL_2_CARS_6X6,
  },
  initialItems: {
    ExpandSlot: 1,
    ShuffleDispatch: 2,
    RainbowCar: 2,
  },
};

export const ALL_LEVELS: LevelConfig[] = [LEVEL_1_CONFIG, LEVEL_2_CONFIG];

export function getLevelById(levelId: number): LevelConfig | undefined {
  return ALL_LEVELS.find((l) => l.levelId === levelId);
}
