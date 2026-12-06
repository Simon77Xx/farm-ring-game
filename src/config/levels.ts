import type {
  CircularBoardConfig,
  FruitColor,
  GridDir,
  LevelConfig,
  ParkingGridCarConfig,
  VehicleSize,
  VehicleSpecConfig,
} from '../core/types';

export const DEFAULT_VEHICLE_SPECS: VehicleSpecConfig = {
  S: { capacity: 4, footprint: 1 },
  M: { capacity: 6, footprint: 2 },
  L: { capacity: 8, footprint: 3 },
};

function makeRng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dirDelta(d: GridDir): { dr: number; dc: number } {
  switch (d) {
    case 'U': return { dr: -1, dc: 0 };
    case 'D': return { dr: 1, dc: 0 };
    case 'L': return { dr: 0, dc: -1 };
    case 'R': return { dr: 0, dc: 1 };
  }
}

/**
 * 逆向剥洋葱算法：从网格中心向边缘依次放车，要求新车朝向到边缘的射线上没有任何已放置车辆。
 * 数学保证正向必存在 100% 无死锁全清序列！
 */
function generatePeelableParkingCars(
  rows: number,
  cols: number,
  targetL: number,
  targetM: number,
  targetS: number,
  colors: FruitColor[],
  baseSeed: number
): ParkingGridCarConfig[] {
  const dirs: GridDir[] = ['U', 'D', 'L', 'R'];

  for (let attempt = 0; attempt < 180; attempt++) {
    const rng = makeRng(baseSeed + attempt * 7919);
    const grid: (number | null)[][] = Array.from({ length: rows }, () => Array(cols).fill(null));
    const placedCars: Array<{ size: VehicleSize; dir: GridDir; row: number; col: number }> = [];

    const specs: VehicleSize[] = [
      ...Array<VehicleSize>(targetL).fill('L'),
      ...Array<VehicleSize>(targetM).fill('M'),
      ...Array<VehicleSize>(targetS).fill('S'),
    ];
    for (let i = specs.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [specs[i], specs[j]] = [specs[j], specs[i]];
    }

    const cells: Array<{ r: number; c: number }> = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) cells.push({ r, c });
    }

    let okAll = true;
    for (const sz of specs) {
      const fp = DEFAULT_VEHICLE_SPECS[sz].footprint;
      cells.sort((a, b) => {
        const da = Math.abs(a.r - (rows - 1) / 2) + Math.abs(a.c - (cols - 1) / 2) + rng() * 2.2;
        const db = Math.abs(b.r - (rows - 1) / 2) + Math.abs(b.c - (cols - 1) / 2) + rng() * 2.2;
        return da - db;
      });

      let placed = false;
      for (const { r, c } of cells) {
        if (grid[r][c] !== null) continue;
        const dOrder = dirs.slice();
        for (let i = dOrder.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          [dOrder[i], dOrder[j]] = [dOrder[j], dOrder[i]];
        }
        for (const dir of dOrder) {
          const { dr, dc } = dirDelta(dir);
          const fpCells: Array<{ nr: number; nc: number }> = [];
          let validFootprint = true;
          for (let step = 0; step < fp; step++) {
            const nr = r - dr * step;
            const nc = c - dc * step;
            if (nr < 0 || nr >= rows || nc < 0 || nc >= cols || grid[nr][nc] !== null) {
              validFootprint = false;
              break;
            }
            fpCells.push({ nr, nc });
          }
          if (!validFootprint) continue;

          let cr = r + dr;
          let cc = c + dc;
          let clear = true;
          while (cr >= 0 && cr < rows && cc >= 0 && cc < cols) {
            if (grid[cr][cc] !== null) {
              clear = false;
              break;
            }
            cr += dr;
            cc += dc;
          }
          if (clear) {
            const cid = placedCars.length + 1;
            for (const fpc of fpCells) grid[fpc.nr][fpc.nc] = cid;
            placedCars.push({ size: sz, dir, row: r, col: c });
            placed = true;
            break;
          }
        }
        if (placed) break;
      }
      if (!placed) {
        okAll = false;
        break;
      }
    }

    if (!okAll) continue;

    // 校验开局外围可出库车辆足够丰富（至少 10 辆可调遣）
    let firstWaveFree = 0;
    for (const pc of placedCars) {
      const { dr, dc } = dirDelta(pc.dir);
      let cr = pc.row + dr;
      let cc = pc.col + dc;
      let free = true;
      while (cr >= 0 && cr < rows && cc >= 0 && cc < cols) {
        if (grid[cr][cc] !== null) {
          free = false;
          break;
        }
        cr += dr;
        cc += dc;
      }
      if (free) firstWaveFree++;
    }
    if (firstWaveFree < Math.min(10, Math.floor(placedCars.length * 0.25))) continue;

    // 均衡轮转分配 9 种水果颜色（让每种颜色既有 L/M 也有 S，策略感强）
    const sortedBySize = placedCars
      .map((pc, idx) => ({ ...pc, origIdx: idx }))
      .sort((a, b) => a.size.localeCompare(b.size));
    const colorAssigned = new Array<FruitColor>(placedCars.length);
    const offset = Math.floor(rng() * colors.length);
    sortedBySize.forEach((item, rank) => {
      colorAssigned[item.origIdx] = colors[(rank + offset) % colors.length];
    });

    return placedCars.map((pc, idx) => ({
      color: colorAssigned[idx],
      size: pc.size,
      dir: pc.dir,
      row: pc.row,
      col: pc.col,
    }));
  }

  throw new Error('Failed to generate peelable parking grid');
}

/**
 * 严格 1:1 守恒反推果蔬环：
 * 精确累加停车场每辆车的实际容量，确保每种颜色“果蔬总数 === 车辆总容量”，
 * 同时按 2~3 颗小簇排布并在最内圈保证包含外围可出库车辆的颜色，杜绝开局卡死。
 */
function buildExactFruitsFromCars(
  board: CircularBoardConfig,
  cars: ParkingGridCarConfig[],
  specs: VehicleSpecConfig,
  seed: number,
  gridRows: number,
  gridCols: number
): (FruitColor | null)[][] {
  const rng = makeRng(seed + 4242);
  const ringCount = board.ringRadii.length;
  const tilesPerRing = board.tilesPerRing;
  const totalSlots = ringCount * tilesPerRing;

  // 1. 按车分色累计精确容量
  const bag: FruitColor[] = [];
  let sumCap = 0;
  for (const car of cars) {
    const cap = specs[car.size].capacity;
    sumCap += cap;
    for (let k = 0; k < cap; k++) bag.push(car.color);
  }
  if (sumCap !== totalSlots) {
    throw new Error(`Exact 1:1 capacity mismatch: cars cap=${sumCap} != board slots=${totalSlots}`);
  }

  // 2. 分色打成 2 颗小簇（兼顾连吸爽感与策略变化）
  const byColor = new Map<FruitColor, FruitColor[]>();
  for (const c of bag) {
    if (!byColor.has(c)) byColor.set(c, []);
    byColor.get(c)!.push(c);
  }
  const chunks: FruitColor[][] = [];
  for (const arr of byColor.values()) {
    for (let i = 0; i < arr.length; i += 2) {
      chunks.push(arr.slice(i, i + 2));
    }
  }
  for (let i = chunks.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [chunks[i], chunks[j]] = [chunks[j], chunks[i]];
  }
  const flat = chunks.flat();

  const rings: FruitColor[][] = [];
  for (let k = 0; k < ringCount; k++) {
    rings.push(flat.slice(k * tilesPerRing, (k + 1) * tilesPerRing));
  }

  // 3. 识别开局外围可直接出库的车辆颜色，确保至少 3 种（第1关至少全部）在最内圈可见
  const grid: (number | null)[][] = Array.from({ length: gridRows }, () => Array(gridCols).fill(null));
  cars.forEach((car, idx) => {
    const { dr, dc } = dirDelta(car.dir);
    for (let step = 0; step < specs[car.size].footprint; step++) {
      grid[car.row - dr * step][car.col - dc * step] = idx + 1;
    }
  });
  const freeColors: FruitColor[] = [];
  for (const car of cars) {
    const { dr, dc } = dirDelta(car.dir);
    let cr = car.row + dr;
    let cc = car.col + dc;
    let clear = true;
    while (cr >= 0 && cr < gridRows && cc >= 0 && cc < gridCols) {
      if (grid[cr][cc] !== null) {
        clear = false;
        break;
      }
      cr += dr;
      cc += dc;
    }
    if (clear && !freeColors.includes(car.color)) {
      freeColors.push(car.color);
    }
  }

  const innerSet = new Set(rings[0]);
  let replaceCursor = 1;
  for (const fc of freeColors.slice(0, 4)) {
    if (innerSet.has(fc)) continue;
    outer: for (let k = 1; k < ringCount; k++) {
      for (let i = 0; i < tilesPerRing; i++) {
        if (rings[k][i] === fc) {
          const targetSlot = Math.min(tilesPerRing - 1, replaceCursor);
          const prev = rings[0][targetSlot];
          rings[0][targetSlot] = fc;
          rings[k][i] = prev;
          innerSet.add(fc);
          replaceCursor += 3;
          break outer;
        }
      }
    }
  }

  return rings;
}

/**
 * 第 1 关：极简新手流畅关（2 圈马蹄环 × 14 槽 = 28 颗果蔬，4 色，6 辆车严格 1:1 合计 28 容量）
 * - 开局可直接体验“红/绿车无阻挡出库 -> 沿 Ω 路收集 -> 外圈顺位跌落 -> 中间黄车阻挡教学”；
 * - 约 12~18 秒即可 1:1 全清，自动升入第 2 关“难度飙升”。
 */
const LEVEL_1_COLORS: FruitColor[] = ['red', 'yellow', 'blue', 'green'];
const LEVEL_1_CARS: ParkingGridCarConfig[] = [
  // Row 0 顶排无阻挡（含 M(6) 车与 S(4) 车）
  { color: 'red', size: 'M', dir: 'U', row: 0, col: 0 },    // 占 (0,0)(1,0) | cap 6
  { color: 'green', size: 'S', dir: 'U', row: 0, col: 2 },  // 占 (0,2)      | cap 4
  { color: 'blue', size: 'M', dir: 'U', row: 0, col: 3 },   // 占 (0,3)(1,3) | cap 6
  // Row 1-2 被挡车辆（教你移走顶排车再开下方车）
  { color: 'yellow', size: 'S', dir: 'U', row: 1, col: 2 }, // 被 green(0,2) 挡住 | cap 4
  { color: 'green', size: 'S', dir: 'L', row: 2, col: 1 },  // 向左直接出          | cap 4
  { color: 'yellow', size: 'S', dir: 'R', row: 2, col: 3 }, // 向右直接出          | cap 4
];
// 容量统计：red=6, green=8, blue=6, yellow=8 => 共 6 车 28 容量 === 2×14 28 颗果蔬！
const LEVEL_1_BOARD: CircularBoardConfig = {
  centerX: 375,
  centerY: 332,
  trackRadius: 88,
  ringRadii: [150, 204],
  ringTileSizes: [40, 44],
  tilesPerRing: 14,
  startAngleRad: -Math.PI / 2,
  arcStartDeg: 162,
  arcSpanDeg: 216,
};

export const LEVEL_1_CONFIG: LevelConfig = {
  levelId: 1,
  name: '第 1 关',
  subtitle: '新手引导 · 2圈4色 · 1:1 精准匹配',
  isTutorial: true,
  colors: LEVEL_1_COLORS,
  board: LEVEL_1_BOARD,
  initialRings: buildExactFruitsFromCars(LEVEL_1_BOARD, LEVEL_1_CARS, DEFAULT_VEHICLE_SPECS, 101, 3, 4),
  vehicleSpecs: DEFAULT_VEHICLE_SPECS,
  capacity: {
    policy: 'Separate',
    baseParkingSlots: 5,
    maxParkingSlots: 7,
    maxOnTrackVehicles: 5,
  },
  vehicleSpeed: 315,
  minVehicleGap: 68,
  animTimeoutSec: 3.0,
  dispatchMode: 'ParkingJam',
  parkingGrid: {
    rows: 3,
    cols: 4,
    cars: LEVEL_1_CARS,
  },
};

/**
 * 第 2 关（超大规模极限档）：8 圈马蹄环 × 30 槽 = 240 颗果蔬，官方全部 9 色；
 * 下方 9 行 × 10 列高密度停车场：精确 42 辆车（8 辆 L + 20 辆 M + 14 辆 S = 240 总容量），
 * 与 240 颗果蔬分色严格 1:1 相等，且无任何死锁死环！
 */
const ALL_9_COLORS: FruitColor[] = [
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

const LEVEL_2_BOARD: CircularBoardConfig = {
  centerX: 375,
  centerY: 394,
  trackRadius: 74,
  ringRadii: [120, 144, 169, 195, 222, 250, 279, 308],
  ringTileSizes: [17, 18, 19, 20, 21, 22, 24, 25],
  tilesPerRing: 30,
  startAngleRad: -Math.PI / 2,
  arcStartDeg: 164,
  arcSpanDeg: 212,
};

export function createHighDensityLevel(levelId: number, seedBase: number): LevelConfig {
  const cars = generatePeelableParkingCars(9, 10, 8, 20, 14, ALL_9_COLORS, seedBase);
  return {
    levelId,
    name: `第 ${levelId} 关`,
    subtitle: '难度飙升 · 8圈9色 · 高密挪车',
    colors: ALL_9_COLORS,
    board: LEVEL_2_BOARD,
    initialRings: buildExactFruitsFromCars(LEVEL_2_BOARD, cars, DEFAULT_VEHICLE_SPECS, seedBase, 9, 10),
    vehicleSpecs: DEFAULT_VEHICLE_SPECS,
    capacity: {
      policy: 'Separate',
      baseParkingSlots: 5,
      maxParkingSlots: 7,
      maxOnTrackVehicles: 5,
    },
    vehicleSpeed: 335,
    minVehicleGap: 56,
    animTimeoutSec: 3.0,
    dispatchMode: 'ParkingJam',
    parkingGrid: {
      rows: 9,
      cols: 10,
      cars,
    },
  };
}

export const LEVEL_2_CONFIG: LevelConfig = createHighDensityLevel(2, 202606);

export const PRESET_LEVELS: LevelConfig[] = [LEVEL_1_CONFIG, LEVEL_2_CONFIG];

export function getLevelById(levelId: number): LevelConfig {
  const found = PRESET_LEVELS.find((l) => l.levelId === levelId);
  if (found) return found;
  return createHighDensityLevel(levelId, 202606 + levelId * 997);
}
