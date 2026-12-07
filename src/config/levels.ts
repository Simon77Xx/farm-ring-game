import type {
  CircularBoardConfig,
  FruitColor,
  GridDir,
  LevelConfig,
  ParkingGridCarConfig,
  RectBoardConfig,
  RectLaneConfig,
  VehicleSize,
  VehicleSpecConfig,
} from '../core/types';

/** 车型运输容量与停车场占地规格：小车 4、中车 8、大车 12 */
export const DEFAULT_VEHICLE_SPECS: VehicleSpecConfig = {
  S: { capacity: 4, footprint: 1 },
  M: { capacity: 8, footprint: 2 },
  L: { capacity: 12, footprint: 3 },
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

  for (let attempt = 0; attempt < 260; attempt++) {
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
    if (firstWaveFree < Math.min(8, Math.floor(placedCars.length * 0.25))) continue;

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

function getFreeCarColors(
  cars: ParkingGridCarConfig[],
  specs: VehicleSpecConfig,
  gridRows: number,
  gridCols: number
): FruitColor[] {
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
  return freeColors;
}

function buildGroupedFruitPool(
  cars: ParkingGridCarConfig[],
  specs: VehicleSpecConfig,
  seed: number
): FruitColor[] {
  const rng = makeRng(seed + 4242);
  const bag: FruitColor[] = [];
  for (const car of cars) {
    const cap = specs[car.size].capacity;
    for (let k = 0; k < cap; k++) bag.push(car.color);
  }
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
  return chunks.flat();
}

function buildExactFruitsFromCars(
  board: CircularBoardConfig,
  cars: ParkingGridCarConfig[],
  specs: VehicleSpecConfig,
  seed: number,
  gridRows: number,
  gridCols: number
): (FruitColor | null)[][] {
  const ringCount = board.ringRadii.length;
  const tilesPerRing = board.tilesPerRing;
  const totalSlots = ringCount * tilesPerRing;
  const flat = buildGroupedFruitPool(cars, specs, seed);
  if (flat.length !== totalSlots) {
    throw new Error(`Exact 1:1 circular mismatch: cars cap=${flat.length} != board slots=${totalSlots}`);
  }

  const rings: FruitColor[][] = [];
  for (let k = 0; k < ringCount; k++) {
    rings.push(flat.slice(k * tilesPerRing, (k + 1) * tilesPerRing));
  }

  const freeColors = getFreeCarColors(cars, specs, gridRows, gridCols);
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

function buildExactRectFruitsFromCars(
  rectBoard: RectBoardConfig,
  cars: ParkingGridCarConfig[],
  specs: VehicleSpecConfig,
  reservePerSpawner: number,
  seed: number,
  gridRows: number,
  gridCols: number
): { lanes: (FruitColor | null)[][]; reserves: FruitColor[][] } {
  const flat = buildGroupedFruitPool(cars, specs, seed + 131);
  const visibleSlots = rectBoard.lanes.reduce((acc, l) => acc + l.cells, 0);
  const spawnerCount = rectBoard.lanes.filter((l) => l.hasSpawner).length;
  const expectedTotal = visibleSlots + spawnerCount * reservePerSpawner;

  if (flat.length !== expectedTotal) {
    throw new Error(
      `Exact 1:1 rect mismatch: cars cap=${flat.length} != visible(${visibleSlots}) + reserves(${spawnerCount * reservePerSpawner})`
    );
  }

  let cursor = 0;
  const lanes: FruitColor[][] = rectBoard.lanes.map((lane) => {
    const arr = flat.slice(cursor, cursor + lane.cells);
    cursor += lane.cells;
    return arr;
  });

  const reserves: FruitColor[][] = rectBoard.lanes.map((lane) => {
    if (!lane.hasSpawner || reservePerSpawner <= 0) return [];
    const q = flat.slice(cursor, cursor + reservePerSpawner);
    cursor += reservePerSpawner;
    return q;
  });

  // 确保开局直接贴近公路的前排 (depth = 0) 尽量覆盖首批无阻挡车辆颜色，体验流畅
  const freeColors = getFreeCarColors(cars, specs, gridRows, gridCols);
  const frontColors = new Set(lanes.map((row) => row[0]));
  let replaceLane = 0;
  for (const fc of freeColors.slice(0, 4)) {
    if (frontColors.has(fc)) continue;
    outer: for (let li = 0; li < lanes.length; li++) {
      for (let d = 1; d < lanes[li].length; d++) {
        if (lanes[li][d] === fc) {
          const targetLi = replaceLane % lanes.length;
          const prev = lanes[targetLi][0];
          lanes[targetLi][0] = fc;
          lanes[li][d] = prev;
          frontColors.add(fc);
          replaceLane += 2;
          break outer;
        }
      }
    }
  }

  return { lanes, reserves };
}

function buildRectLanes(
  rows: number,
  cols: number,
  roadSpanCols: number,
  roadStartCols: number[],
  spawnerPredicate: (row: number, side: 'left' | 'right') => boolean
): RectLaneConfig[] {
  const lanes: RectLaneConfig[] = [];
  for (let r = 0; r < rows; r++) {
    const rc = roadStartCols[r];
    const leftCells = rc;
    const rightCells = cols - (rc + roadSpanCols);
    lanes.push({
      laneIndex: lanes.length,
      row: r,
      side: 'left',
      cells: leftCells,
      hasSpawner: leftCells > 0 && spawnerPredicate(r, 'left'),
    });
    lanes.push({
      laneIndex: lanes.length,
      row: r,
      side: 'right',
      cells: rightCells,
      hasSpawner: rightCells > 0 && spawnerPredicate(r, 'right'),
    });
  }
  return lanes;
}

// ======================= 圆形模式关卡 (1, 2, 3...) =======================

const LEVEL_1_COLORS: FruitColor[] = ['red', 'yellow', 'blue', 'green'];
const LEVEL_1_CARS: ParkingGridCarConfig[] = [
  { color: 'red', size: 'M', dir: 'U', row: 0, col: 0 },    // cap 8
  { color: 'green', size: 'S', dir: 'U', row: 0, col: 2 },  // cap 4
  { color: 'blue', size: 'M', dir: 'U', row: 0, col: 3 },   // cap 8
  { color: 'yellow', size: 'S', dir: 'U', row: 1, col: 2 }, // cap 4
  { color: 'green', size: 'S', dir: 'L', row: 2, col: 1 },  // cap 4
  { color: 'yellow', size: 'S', dir: 'R', row: 2, col: 3 }, // cap 4
];

const LEVEL_1_BOARD: CircularBoardConfig = {
  centerX: 375,
  centerY: 332,
  trackRadius: 88,
  ringRadii: [150, 204],
  ringTileSizes: [38, 42],
  tilesPerRing: 16,
  startAngleRad: -Math.PI / 2,
  arcStartDeg: 162,
  arcSpanDeg: 216,
};

export const LEVEL_1_CONFIG: LevelConfig = {
  levelId: 1,
  name: '第 1 关',
  subtitle: '圆形新手 · 2圈4色 · 径向直落',
  boardMode: 'circular',
  isTutorial: true,
  enableThreeMerge: false,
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

export const ALL_9_COLORS: FruitColor[] = [
  'red',
  'yellow',
  'blue',
  'green',
  'orange',
  'purple',
  'pink',
  'cyan',
  'brown',
];

const LEVEL_2_BOARD: CircularBoardConfig = {
  centerX: 375,
  centerY: 394,
  trackRadius: 74,
  ringRadii: [122, 145, 169, 194, 220, 247, 275, 304],
  ringTileSizes: [15, 16.5, 18, 19.5, 21, 22, 23.5, 25],
  tilesPerRing: 34,
  startAngleRad: -Math.PI / 2,
  arcStartDeg: 164,
  arcSpanDeg: 212,
};

export function createHighDensityLevel(levelId: number, seedBase: number): LevelConfig {
  const cars = generatePeelableParkingCars(9, 10, 6, 14, 22, ALL_9_COLORS, seedBase);
  return {
    levelId,
    name: `第 ${levelId} 关`,
    subtitle: '圆形进阶 · 8圈9色 · 高密挪车',
    boardMode: 'circular',
    enableThreeMerge: false,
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

// ======================= 矩形模式关卡 (101, 102, 103...) =======================

const RECT_L1_ROAD_START_COLS = [4, 3, 2, 1, 2, 3];
const RECT_L1_BOARD: RectBoardConfig = {
  originX: 132,
  originY: 100,
  cellSize: 54,
  tileSize: 46,
  rows: 6,
  cols: 9,
  roadSpanCols: 3,
  roadWidth: 66,
  roadStartCols: RECT_L1_ROAD_START_COLS,
  lanes: buildRectLanes(
    6,
    9,
    3,
    RECT_L1_ROAD_START_COLS,
    (row, side) => (side === 'left' ? row % 2 === 0 : row % 2 === 1)
  ),
};

// 4×4 停车场：1L(12) + 2M(8) + 5S(4) = 12 + 16 + 20 = 48（占格 3+4+5 = 12/16）
// 与 6×6=36 可见 + 6箭头×2储备=12 合计 48 颗果蔬严格 1:1，开局即可见 L/M/S 全三类车型！
const RECT_L1_CARS: ParkingGridCarConfig[] = [
  { color: 'red', size: 'L', dir: 'L', row: 0, col: 0 },    // tail -> wait: dir L means head=col0, body extends R -> col0,1,2!
  { color: 'yellow', size: 'S', dir: 'U', row: 0, col: 3 },
  { color: 'blue', size: 'M', dir: 'U', row: 1, col: 0 },   // head=r1,c0, tail=r2,c0 (blocked by red above)
  { color: 'green', size: 'M', dir: 'R', row: 1, col: 2 },  // head=r1,c2, tail=r1,c1 (clear R after S(0,3)? no col2 right is col3!)
  { color: 'red', size: 'S', dir: 'R', row: 1, col: 3 },
  { color: 'green', size: 'S', dir: 'U', row: 2, col: 1 },
  { color: 'yellow', size: 'S', dir: 'D', row: 3, col: 0 },
  { color: 'blue', size: 'S', dir: 'R', row: 3, col: 3 },
];

const RECT_L1_POOL = buildExactRectFruitsFromCars(
  RECT_L1_BOARD,
  RECT_L1_CARS,
  DEFAULT_VEHICLE_SPECS,
  2,
  301,
  4,
  4
);

export const RECT_LEVEL_1_CONFIG: LevelConfig = {
  levelId: 101,
  name: '第 1 关',
  subtitle: '矩形新手 · 折线双侧 · 箭头补位',
  boardMode: 'rect',
  isTutorial: true,
  enableThreeMerge: false,
  colors: LEVEL_1_COLORS,
  board: LEVEL_1_BOARD,
  initialRings: [],
  rectBoard: RECT_L1_BOARD,
  initialRectLanes: RECT_L1_POOL.lanes,
  initialRectReserves: RECT_L1_POOL.reserves,
  vehicleSpecs: DEFAULT_VEHICLE_SPECS,
  capacity: {
    policy: 'Separate',
    baseParkingSlots: 5,
    maxParkingSlots: 7,
    maxOnTrackVehicles: 5,
  },
  vehicleSpeed: 315,
  minVehicleGap: 66,
  animTimeoutSec: 3.0,
  dispatchMode: 'ParkingJam',
  parkingGrid: {
    rows: 4,
    cols: 4,
    cars: RECT_L1_CARS,
  },
};

const RECT_L2_ROAD_START_COLS = [9, 8, 7, 6, 5, 4, 5, 6, 7];
const RECT_L2_LEFT_SPAWN_ROWS = new Set([0, 1, 3, 4, 6, 8]);
const RECT_L2_RIGHT_SPAWN_ROWS = new Set([0, 2, 4, 5, 7, 8]);
const RECT_L2_BOARD: RectBoardConfig = {
  originX: 97.5,
  originY: 96,
  cellSize: 37,
  tileSize: 31,
  rows: 9,
  cols: 15,
  roadSpanCols: 3,
  roadWidth: 46,
  roadStartCols: RECT_L2_ROAD_START_COLS,
  lanes: buildRectLanes(9, 15, 3, RECT_L2_ROAD_START_COLS, (row, side) =>
    side === 'left' ? RECT_L2_LEFT_SPAWN_ROWS.has(row) : RECT_L2_RIGHT_SPAWN_ROWS.has(row)
  ),
};

export function createHighDensityRectLevel(levelId: number, seedBase: number): LevelConfig {
  // 8×9 停车场：6L(72) + 12M(96) + 12S(48) = 216 容量（占 54/72 格）
  // 9×12 = 108 可见 + 12箭头×9储备 = 108 储备 = 216 颗果蔬严格 1:1
  const cars = generatePeelableParkingCars(8, 9, 6, 12, 12, ALL_9_COLORS, seedBase);
  const { lanes, reserves } = buildExactRectFruitsFromCars(
    RECT_L2_BOARD,
    cars,
    DEFAULT_VEHICLE_SPECS,
    9,
    seedBase,
    8,
    9
  );
  const displayNo = levelId >= 100 ? levelId - 100 : levelId;
  return {
    levelId,
    name: `第 ${displayNo} 关`,
    subtitle: '矩形进阶 · 双弯折线 · 9色补位',
    boardMode: 'rect',
    enableThreeMerge: false,
    colors: ALL_9_COLORS,
    board: LEVEL_2_BOARD,
    initialRings: [],
    rectBoard: RECT_L2_BOARD,
    initialRectLanes: lanes,
    initialRectReserves: reserves,
    vehicleSpecs: DEFAULT_VEHICLE_SPECS,
    capacity: {
      policy: 'Separate',
      baseParkingSlots: 5,
      maxParkingSlots: 7,
      maxOnTrackVehicles: 5,
    },
    vehicleSpeed: 335,
    minVehicleGap: 54,
    animTimeoutSec: 3.0,
    dispatchMode: 'ParkingJam',
    parkingGrid: {
      rows: 8,
      cols: 9,
      cars,
    },
  };
}

export const RECT_LEVEL_2_CONFIG: LevelConfig = createHighDensityRectLevel(102, 404608);

export const PRESET_LEVELS: LevelConfig[] = [
  LEVEL_1_CONFIG,
  LEVEL_2_CONFIG,
  RECT_LEVEL_1_CONFIG,
  RECT_LEVEL_2_CONFIG,
];

export function getLevelById(levelId: number): LevelConfig {
  const found = PRESET_LEVELS.find((l) => l.levelId === levelId);
  if (found) return found;
  if (levelId >= 100) {
    return createHighDensityRectLevel(levelId, 404608 + levelId * 997);
  }
  return createHighDensityLevel(levelId, 202606 + levelId * 997);
}
