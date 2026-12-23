import type {
  BoardMode,
  CircularBoardConfig,
  FruitColor,
  GridDir,
  LevelConfig,
  ParkingGridCarConfig,
  RectBoardConfig,
  RectLaneConfig,
  Vec2,
  VehicleSize,
  VehicleSpecConfig,
} from '../core/types';

/** 车型运输容量与停车场占地规格：小车 4、中车 8、大车 12（每占 1 格 = 4 容量） */
export const DEFAULT_VEHICLE_SPECS: VehicleSpecConfig = {
  S: { capacity: 4, footprint: 1 },
  M: { capacity: 8, footprint: 2 },
  L: { capacity: 12, footprint: 3 },
};

const ALL_9_COLORS: FruitColor[] = [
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

const TUTORIAL_4_COLORS: FruitColor[] = ['red', 'yellow', 'blue', 'green'];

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

function findFirstWaveFreeColors(
  cars: ParkingGridCarConfig[],
  specs: VehicleSpecConfig,
  rows: number,
  cols: number
): FruitColor[] {
  const grid: (number | null)[][] = Array.from({ length: rows }, () => Array(cols).fill(null));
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
    while (cr >= 0 && cr < rows && cc >= 0 && cc < cols) {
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

/**
 * 高密度满格无死锁停车场生成器（逆向剥洋葱算法）：
 * - 先在网格中放足目标数量的 L(3格) / M(2格) / S(1格)，再持续用 M / S 将全部剩余可放置格塞满（占格率 95%~100%）；
 * - 每一辆放入的车辆在放入瞬间均满足“沿车头方向直通边界无阻挡”，因此反序出库数学保证 100% 绝对无死锁！
 */
function generateFullPeelableParkingCars(
  rows: number,
  cols: number,
  minL: number,
  minM: number,
  colors: FruitColor[],
  baseSeed: number
): ParkingGridCarConfig[] {
  const dirs: GridDir[] = ['U', 'D', 'L', 'R'];
  const totalCells = rows * cols;
  let bestCars: ParkingGridCarConfig[] | null = null;
  let bestOccupied = -1;

  for (let attempt = 0; attempt < 90; attempt++) {
    const rng = makeRng(baseSeed + attempt * 7919);
    const grid: (number | null)[][] = Array.from({ length: rows }, () => Array(cols).fill(null));
    const placed: Array<{ size: VehicleSize; dir: GridDir; row: number; col: number }> = [];
    let occupied = 0;

    const tryPlaceOne = (sz: VehicleSize, preferCenter: boolean): boolean => {
      const fp = DEFAULT_VEHICLE_SPECS[sz].footprint;
      const cells: Array<{ r: number; c: number }> = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (grid[r][c] === null) cells.push({ r, c });
        }
      }
      if (cells.length === 0) return false;

      cells.sort((a, b) => {
        const da = Math.abs(a.r - (rows - 1) / 2) + Math.abs(a.c - (cols - 1) / 2);
        const db = Math.abs(b.r - (rows - 1) / 2) + Math.abs(b.c - (cols - 1) / 2);
        const noise = (rng() - 0.5) * 2.2;
        return (preferCenter ? da - db : db - da) + noise;
      });

      for (const { r, c } of cells) {
        const dOrder = dirs.slice();
        for (let i = dOrder.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          [dOrder[i], dOrder[j]] = [dOrder[j], dOrder[i]];
        }
        for (const dir of dOrder) {
          const { dr, dc } = dirDelta(dir);
          const fpCells: Array<{ nr: number; nc: number }> = [];
          let valid = true;
          for (let step = 0; step < fp; step++) {
            const nr = r - dr * step;
            const nc = c - dc * step;
            if (nr < 0 || nr >= rows || nc < 0 || nc >= cols || grid[nr][nc] !== null) {
              valid = false;
              break;
            }
            fpCells.push({ nr, nc });
          }
          if (!valid) continue;

          // 检查沿车头方向至边界是否无阻挡（逆向可剥离）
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
          if (!clear) continue;

          const cid = placed.length + 1;
          for (const fpc of fpCells) grid[fpc.nr][fpc.nc] = cid;
          placed.push({ size: sz, dir, row: r, col: c });
          occupied += fp;
          return true;
        }
      }
      return false;
    };

    // 阶段 1：先向中心放足大巴 L 与中巴 M
    let countL = 0;
    for (let i = 0; i < minL; i++) {
      if (tryPlaceOne('L', true)) countL++;
    }
    let countM = 0;
    for (let i = 0; i < minM; i++) {
      if (tryPlaceOne('M', true)) countM++;
    }
    // 阶段 2：先继续尽量插 M，再用 S 把几乎所有剩格完全塞满至 100%！
    while (tryPlaceOne('M', true)) {
      if (occupied >= totalCells * 0.72) break;
    }
    while (tryPlaceOne('S', false)) {
      // 持续塞满每一格可直通边界的空位
    }
    // 再尝试从内向外扫一遍，确保不遗漏任何可放空位
    while (tryPlaceOne('S', true)) {
      // fill remaining
    }

    if (countL < minL || countM < minM) continue;

    // 统计第一波无阻挡出库车辆数，避免首轮可选项太少
    let firstWaveFree = 0;
    for (const pc of placed) {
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
    if (firstWaveFree < Math.max(4, Math.floor(placed.length * 0.22))) continue;

    if (occupied > bestOccupied) {
      const sortedBySize = placed
        .map((pc, idx) => ({ ...pc, origIdx: idx }))
        .sort((a, b) => a.size.localeCompare(b.size));
      const colorAssigned = new Array<FruitColor>(placed.length);
      const offset = Math.floor(rng() * colors.length);
      sortedBySize.forEach((item, rank) => {
        colorAssigned[item.origIdx] = colors[(rank + offset) % colors.length];
      });
      bestCars = placed.map((pc, idx) => ({
        color: colorAssigned[idx],
        size: pc.size,
        dir: pc.dir,
        row: pc.row,
        col: pc.col,
      }));
      bestOccupied = occupied;
      if (occupied === totalCells) break; // 达成 100% 零空隙满格！
    }
  }

  if (!bestCars) throw new Error('Failed to generate full peelable parking grid');
  return bestCars;
}

/**
 * 圆形模式：由下方满格车阵总运力精确反向装填“场上可见圈 + 最外圈径向储备队列”，
 * 严格满足：场上果蔬 + 外圈储备 === 车辆总运力（分色 1:1）！
 */
function buildCircularFruitsWithOuterPools(
  board: CircularBoardConfig,
  cars: ParkingGridCarConfig[],
  specs: VehicleSpecConfig,
  seed: number,
  gridRows: number,
  gridCols: number,
  chunkSize = 4
): { initialRings: (FruitColor | null)[][]; outerPools: FruitColor[][] } {
  const rng = makeRng(seed + 4242);
  const ringCount = board.ringRadii.length;
  const tilesPerRing = board.tilesPerRing;
  const visibleSlots = ringCount * tilesPerRing;

  const bag: FruitColor[] = [];
  for (const car of cars) {
    const cap = specs[car.size].capacity;
    for (let k = 0; k < cap; k++) bag.push(car.color);
  }
  if (bag.length < visibleSlots) {
    throw new Error(`Circular car capacity ${bag.length} < visible slots ${visibleSlots}`);
  }

  const byColor = new Map<FruitColor, FruitColor[]>();
  for (const c of bag) {
    if (!byColor.has(c)) byColor.set(c, []);
    byColor.get(c)!.push(c);
  }
  const chunks: FruitColor[][] = [];
  for (const arr of byColor.values()) {
    for (let i = 0; i < arr.length; i += chunkSize) {
      chunks.push(arr.slice(i, i + chunkSize));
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

  const outerPools: FruitColor[][] = Array.from({ length: tilesPerRing }, () => []);
  let cursor = visibleSlots;
  let slotCur = 0;
  while (cursor < flat.length) {
    outerPools[slotCur % tilesPerRing].push(flat[cursor++]);
    slotCur++;
  }

  // 保证首波无阻挡车辆的前几种颜色已出现在第 0 圈
  const freeColors = findFirstWaveFreeColors(cars, specs, gridRows, gridCols);
  const innerSet = new Set(rings[0]);
  let replaceCursor = 1;
  for (const fc of freeColors.slice(0, 4)) {
    if (innerSet.has(fc)) continue;
    let swapped = false;
    for (let k = 1; k < ringCount && !swapped; k++) {
      for (let i = 0; i < tilesPerRing; i++) {
        if (rings[k][i] === fc) {
          const targetSlot = Math.min(tilesPerRing - 1, replaceCursor);
          const prev = rings[0][targetSlot];
          rings[0][targetSlot] = fc;
          rings[k][i] = prev;
          innerSet.add(fc);
          replaceCursor += 3;
          swapped = true;
          break;
        }
      }
    }
    for (let s = 0; s < outerPools.length && !swapped; s++) {
      const pi = outerPools[s].indexOf(fc);
      if (pi >= 0) {
        const targetSlot = Math.min(tilesPerRing - 1, replaceCursor);
        const prev = rings[0][targetSlot];
        rings[0][targetSlot] = fc;
        outerPools[s][pi] = prev;
        innerSet.add(fc);
        replaceCursor += 3;
        swapped = true;
        break;
      }
    }
  }

  return { initialRings: rings, outerPools };
}

// ============================================================================
// 圆形模式关卡（levelId = 1, 2, 3...）
// ============================================================================

/**
 * 圆形第 1 关：下方 3×5 = 15/15 格 100% 满格无死锁车阵（0 空位！总运力 = 60）：
 * - 1 辆 L(12) + 3 辆 M(8×3=24) + 6 辆 S(4×6=24) = 60；
 * - 上方 3 圈 × 16 槽 = 48 颗成片排布 + 最外圈储备 12 颗 = 60 颗（消除后最外圈自动续补直至 60:60 归零！）
 */
const LEVEL_1_CARS: ParkingGridCarConfig[] = [
  // Row 0: [red L: 0,1,2 <-] [yellow M: 3,4 ->]
  { color: 'red', size: 'L', dir: 'L', row: 0, col: 0 },    // 占 (0,0)(0,1)(0,2) | cap 12
  { color: 'yellow', size: 'M', dir: 'R', row: 0, col: 4 }, // 占 (0,4)(0,3) | cap 8
  // Row 1: [blue M: 0,1 <-] [green S: 2 ^] [green M: 3,4 ->]
  { color: 'blue', size: 'M', dir: 'L', row: 1, col: 0 },   // 占 (1,0)(1,1) | cap 8
  { color: 'green', size: 'S', dir: 'U', row: 1, col: 2 },  // 被 red(0,2) 挡 | cap 4
  { color: 'green', size: 'M', dir: 'R', row: 1, col: 4 },  // 占 (1,4)(1,3) | cap 8
  // Row 2: 5 辆 S 填满整行 15/15 格！
  { color: 'yellow', size: 'S', dir: 'D', row: 2, col: 0 }, // cap 4
  { color: 'red', size: 'S', dir: 'D', row: 2, col: 1 },    // cap 4
  { color: 'yellow', size: 'S', dir: 'D', row: 2, col: 2 }, // cap 4
  { color: 'blue', size: 'S', dir: 'D', row: 2, col: 3 },   // cap 4
  { color: 'blue', size: 'S', dir: 'R', row: 2, col: 4 },   // cap 4
];
// 分色总运力校验：red=16, yellow=16, blue=16, green=12 -> 总计 60（15/15 满格无死锁）

const LEVEL_1_BOARD: CircularBoardConfig = {
  centerX: 375,
  centerY: 486,
  trackRadius: 102,
  ringRadii: [172, 232, 294],
  ringTileSizes: [40, 46, 52],
  tilesPerRing: 16,
  startAngleRad: -Math.PI / 2,
  arcStartDeg: 162,
  arcSpanDeg: 216,
};

const LEVEL_1_INITIAL_RINGS: FruitColor[][] = [
  [
    'green', 'green', 'green', 'green',
    'yellow', 'yellow', 'yellow', 'yellow',
    'red', 'red', 'red', 'red',
    'blue', 'blue', 'blue', 'blue',
  ],
  [
    'yellow', 'yellow', 'yellow', 'yellow',
    'red', 'red', 'red', 'red',
    'blue', 'blue', 'blue', 'blue',
    'green', 'green', 'green', 'green',
  ],
  [
    'red', 'red', 'red', 'red',
    'blue', 'blue', 'blue', 'blue',
    'green', 'green', 'green', 'green',
    'yellow', 'yellow', 'yellow', 'yellow',
  ],
];
// 场上 48 颗各色正好 12 颗；最外圈补齐剩余 12 颗（red×4, yellow×4, blue×4），总计严格 60 颗！
const LEVEL_1_OUTER_POOLS: FruitColor[][] = [
  ['red'], ['red'], ['red'], ['red'],
  ['yellow'], ['yellow'], ['yellow'], ['yellow'],
  ['blue'], ['blue'], ['blue'], ['blue'],
  [], [], [], [],
];

export const LEVEL_1_CONFIG: LevelConfig = {
  levelId: 1,
  mode: 'circular',
  modeLevelIndex: 1,
  name: '第 1 关',
  subtitle: '圆形同心环 · 满格车阵 · 外圈续补',
  isTutorial: true,
  enableThreeMerge: false,
  colors: TUTORIAL_4_COLORS,
  board: LEVEL_1_BOARD,
  initialRings: LEVEL_1_INITIAL_RINGS,
  circularOuterPools: LEVEL_1_OUTER_POOLS,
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
    rows: 3,
    cols: 5,
    cars: LEVEL_1_CARS,
  },
};

/**
 * 圆形第 2 关：下方 8×10 近 100% 满格无死锁高密车阵（运力 ≈ 312~320）；
 * 上方 6 圈 × 28 槽 = 168 颗大颗粒清晰 9 色果蔬 + 外圈储备队列持续续补至 1:1 全清！
 */
const LEVEL_2_BOARD: CircularBoardConfig = {
  centerX: 375,
  centerY: 498,
  trackRadius: 96,
  ringRadii: [156, 192, 229, 267, 306, 345],
  ringTileSizes: [23, 25.5, 28, 30.5, 33, 35.5],
  tilesPerRing: 28,
  startAngleRad: -Math.PI / 2,
  arcStartDeg: 164,
  arcSpanDeg: 212,
};

export function createHighDensityLevel(levelId: number, seedBase: number): LevelConfig {
  const cars = generateFullPeelableParkingCars(8, 10, 7, 15, ALL_9_COLORS, seedBase);
  const { initialRings, outerPools } = buildCircularFruitsWithOuterPools(
    LEVEL_2_BOARD,
    cars,
    DEFAULT_VEHICLE_SPECS,
    seedBase,
    8,
    10,
    4
  );
  return {
    levelId,
    mode: 'circular',
    modeLevelIndex: levelId,
    name: `第 ${levelId} 关`,
    subtitle: '圆形高密 · 满格车阵 · 外圈持续续补',
    enableThreeMerge: false,
    colors: ALL_9_COLORS,
    board: LEVEL_2_BOARD,
    initialRings,
    circularOuterPools: outerPools,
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
      rows: 8,
      cols: 10,
      cars,
    },
  };
}

export const LEVEL_2_CONFIG: LevelConfig = createHighDensityLevel(2, 202606);

// ============================================================================
// 矩形模式关卡：三处 90° 拐弯 3 竖道蛇形道路 + 同格不同色多层立体高摞（levelId = 101, 102...）
// ============================================================================

/**
 * 构建精确零穿模的三处拐弯 3 竖道蛇形棋盘（复刻原图 3 竖道 + 左右木框三角箭头 + 4 组规整竖条带）：
 * - 左下隧道入口 (122, 474) -> 弯1 (244, 474) 上行竖道1
 * - 顶部弯2 (244, 124) -> (376, 124) 下行竖道2
 * - 底部弯3 (376, 474) -> (508, 474) 上行竖道3 -> 右上顶部隧道出口 (508, 94)
 */
function buildSerpentine3BendRectBoard(params: {
  rows: number;
  tileSize: number;
  stepY: number;
  stackOffsetY: number;
  spawnStackHeight: number;
}): RectBoardConfig {
  const frameX = 104;
  const frameY = 102;
  const frameW = 542;
  const frameH = 624;
  const wallThickness = 24;
  const roadWidth = 44;
  const stepX = 40;
  const { rows, tileSize, stepY, stackOffsetY, spawnStackHeight } = params;

  const roadX1 = 240;
  const roadX2 = 375;
  const roadX3 = 510;
  const topTurnY = 134;
  const botTurnY = 690;

  const roadWaypoints: Vec2[] = [
    { x: frameX + 8, y: botTurnY },    // P0: 左墙底部隧道进场口
    { x: roadX1, y: botTurnY },        // P1: 弯 1 — 90° 上拐进竖道 1
    { x: roadX1, y: topTurnY },        // P2: 弯 2a — 顶部 90° 右拐
    { x: roadX2, y: topTurnY },        // P3: 弯 2b — 顶部 90° 下拐进竖道 2
    { x: roadX2, y: botTurnY },        // P4: 弯 3a — 底部 90° 右拐
    { x: roadX3, y: botTurnY },        // P5: 弯 3b — 底部 90° 上拐进竖道 3
    { x: roadX3, y: topTurnY },        // P6: 竖道 3 终点
    { x: roadX3, y: frameY + 6 },      // P7: 右上顶部隧道出口
  ];

  // 为 2~4 层立体高塔在顶部留足清晰抬头净空
  const topBandStart = topTurnY + roadWidth / 2 + 62;
  const botBandEnd = botTurnY - roadWidth / 2 - 28;
  const totalH = (rows - 1) * stepY;
  const startY = (topBandStart + botBandEnd) / 2 - totalH / 2 + 8;

  const lanes: RectLaneConfig[] = [];
  let li = 0;

  for (let r = 0; r < rows; r++) {
    const y = Math.round(startY + r * stepY);

    // 1) 最左侧 2 列：紧贴竖道 1 左沿 (192) + 靠左木墙箭头 (152)，pushDirX = +1
    lanes.push({
      laneIndex: li++,
      row: r,
      side: 'left',
      frontPos: { x: 192, y },
      pushDirX: 1,
      visibleDepth: 2,
      spawnerPos: { x: frameX + wallThickness * 0.52, y },
      hasSpawner: true,
      roadCorridorIndex: 0,
    });

    // 2) 中左条带左列：紧贴竖道 1 右沿 (288)
    lanes.push({
      laneIndex: li++,
      row: r,
      side: 'right',
      frontPos: { x: 288, y },
      pushDirX: -1,
      visibleDepth: 1,
      spawnerPos: { x: 288, y },
      hasSpawner: false,
      roadCorridorIndex: 0,
    });

    // 3) 中左条带右列：紧贴竖道 2 左沿 (328)
    lanes.push({
      laneIndex: li++,
      row: r,
      side: 'left',
      frontPos: { x: 328, y },
      pushDirX: 1,
      visibleDepth: 1,
      spawnerPos: { x: 328, y },
      hasSpawner: false,
      roadCorridorIndex: 1,
    });

    // 4) 中右条带左列：紧贴竖道 2 右沿 (422)
    lanes.push({
      laneIndex: li++,
      row: r,
      side: 'right',
      frontPos: { x: 422, y },
      pushDirX: -1,
      visibleDepth: 1,
      spawnerPos: { x: 422, y },
      hasSpawner: false,
      roadCorridorIndex: 1,
    });

    // 5) 中右条带右列：紧贴竖道 3 左沿 (462)
    lanes.push({
      laneIndex: li++,
      row: r,
      side: 'left',
      frontPos: { x: 462, y },
      pushDirX: 1,
      visibleDepth: 1,
      spawnerPos: { x: 462, y },
      hasSpawner: false,
      roadCorridorIndex: 2,
    });

    // 6) 最右侧 2 列：紧贴竖道 3 右沿 (558) + 靠右木墙箭头 (598)，pushDirX = -1
    lanes.push({
      laneIndex: li++,
      row: r,
      side: 'right',
      frontPos: { x: 558, y },
      pushDirX: -1,
      visibleDepth: 2,
      spawnerPos: { x: frameX + frameW - wallThickness * 0.52, y },
      hasSpawner: true,
      roadCorridorIndex: 2,
    });
  }

  return {
    frameX,
    frameY,
    frameW,
    frameH,
    wallThickness,
    tileSize,
    stepX,
    stepY,
    stackOffsetY,
    spawnStackHeight,
    roadWidth,
    roadWaypoints,
    cornerRadius: 24,
    collectStartWaypointIndex: 1,
    collectEndWaypointIndex: 6,
    corridorWaypointRanges: [
      [1, 2],
      [3, 4],
      [5, 6],
    ],
    lanes,
  };
}

/**
 * 为矩形三拐弯模式生成“同格竖向叠放不同颜色的立体高摞 + 墙边三角箭头储备队列”，
 * 与下方满格停车场总运力严格分色 1:1 相等！
 */
function buildExactRectMulticolorStacks(
  rectBoard: RectBoardConfig,
  cars: ParkingGridCarConfig[],
  specs: VehicleSpecConfig,
  seed: number,
  gridRows: number,
  gridCols: number,
  baseStackHeight: number
): { initialStacks: FruitColor[][][]; spawnerPools: FruitColor[][] } {
  const rng = makeRng(seed + 9191);
  const poolBag: FruitColor[] = [];
  for (const car of cars) {
    const cap = specs[car.size].capacity;
    for (let k = 0; k < cap; k++) poolBag.push(car.color);
  }

  // 打乱果蔬池
  for (let i = poolBag.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [poolBag[i], poolBag[j]] = [poolBag[j], poolBag[i]];
  }

  // 辅助：从 poolBag 中优先抽取与 avoidColor 不同的果蔬，实现“同一格位竖向叠放不同颜色”
  const drawColor = (avoidColor: FruitColor | null): FruitColor => {
    if (avoidColor !== null) {
      for (let i = poolBag.length - 1; i >= 0; i--) {
        if (poolBag[i] !== avoidColor) {
          const picked = poolBag[i];
          poolBag.splice(i, 1);
          return picked;
        }
      }
    }
    return poolBag.pop()!;
  };

  const totalCells = rectBoard.lanes.reduce((acc, l) => acc + l.visibleDepth, 0);
  const desiredOnBoard = Math.min(poolBag.length, totalCells * baseStackHeight);
  const perCellBase = Math.floor(desiredOnBoard / totalCells);
  let extra = desiredOnBoard - perCellBase * totalCells;

  // 逐格逐层叠起不同颜色立体栈 [bottom .. top]
  const initialStacks: FruitColor[][][] = [];
  for (const lane of rectBoard.lanes) {
    const laneArr: FruitColor[][] = [];
    for (let d = 0; d < lane.visibleDepth; d++) {
      const h = perCellBase + (extra > 0 ? 1 : 0);
      if (extra > 0) extra--;
      const st: FruitColor[] = [];
      let prev: FruitColor | null = null;
      for (let z = 0; z < h && poolBag.length > 0; z++) {
        const c = drawColor(prev);
        st.push(c);
        prev = c;
      }
      laneArr.push(st);
    }
    initialStacks.push(laneArr);
  }

  // 剩余全部果蔬均衡放入两侧带木框箭头的通道储备池 spawnerPools（同队列相邻也尽量异色）
  const spawnerPools: FruitColor[][] = rectBoard.lanes.map(() => []);
  const spawnerLaneIds = rectBoard.lanes.filter((l) => l.hasSpawner).map((l) => l.laneIndex);
  let spIdx = 0;
  while (poolBag.length > 0 && spawnerLaneIds.length > 0) {
    const li = spawnerLaneIds[spIdx % spawnerLaneIds.length];
    const q = spawnerPools[li];
    const last = q.length > 0 ? q[q.length - 1] : null;
    q.push(drawColor(last));
    spIdx++;
  }

  // 保证首波无阻挡车颜色已直接暴露在临路前排 (depth = 0) 的栈顶
  const freeColors = findFirstWaveFreeColors(cars, specs, gridRows, gridCols);
  const frontTopColors = new Set<FruitColor>();
  for (const laneStacks of initialStacks) {
    const st = laneStacks[0];
    if (st && st.length > 0) frontTopColors.add(st[st.length - 1]);
  }

  let cursorLane = 0;
  for (const fc of freeColors.slice(0, 4)) {
    if (frontTopColors.has(fc)) continue;
    let swapped = false;
    // 先尝试从其他格的下层交换到某条通道的 depth=0 栈顶
    for (let li = 0; li < initialStacks.length && !swapped; li++) {
      for (let d = 0; d < initialStacks[li].length && !swapped; d++) {
        const st = initialStacks[li][d];
        for (let z = 0; z < st.length; z++) {
          if (d === 0 && z === st.length - 1) continue;
          if (st[z] === fc) {
            const dstLane = cursorLane % initialStacks.length;
            const dstSt = initialStacks[dstLane][0];
            if (dstSt && dstSt.length > 0) {
              const prevTop = dstSt[dstSt.length - 1];
              dstSt[dstSt.length - 1] = fc;
              st[z] = prevTop;
              frontTopColors.add(fc);
              cursorLane += 3;
              swapped = true;
              break;
            }
          }
        }
      }
    }
    for (let li = 0; li < spawnerPools.length && !swapped; li++) {
      const pi = spawnerPools[li].indexOf(fc);
      if (pi >= 0) {
        const dstLane = cursorLane % initialStacks.length;
        const dstSt = initialStacks[dstLane][0];
        if (dstSt && dstSt.length > 0) {
          const prevTop = dstSt[dstSt.length - 1];
          dstSt[dstSt.length - 1] = fc;
          spawnerPools[li][pi] = prevTop;
          frontTopColors.add(fc);
          cursorLane += 3;
          swapped = true;
          break;
        }
      }
    }
  }

  return { initialStacks, spawnerPools };
}

const DUMMY_CIRCULAR_BOARD: CircularBoardConfig = {
  centerX: 375,
  centerY: 300,
  trackRadius: 76,
  ringRadii: [],
  ringTileSizes: [],
  tilesPerRing: 0,
  startAngleRad: 0,
};

/**
 * 矩形第 1 关：
 * - 三处 90° 拐弯 3 竖道蛇形道路 + 4 行 × 8 列 = 32 平面格，每格立体堆叠 2 层不同色（场上 64 颗）+ 左右木框箭头储备 16 颗 = 80 颗；
 * - 下方 4×5 = 20/20 格 100% 满格无死锁车阵（0 空位！总运力 = 80）：1L(12) + 4M(32) + 9S(36) = 80！
 */
const RECT_LEVEL_1_BOARD: RectBoardConfig = buildSerpentine3BendRectBoard({
  rows: 4,
  tileSize: 38,
  stepY: 112,
  stackOffsetY: 16,
  spawnStackHeight: 2,
});

const RECT_LEVEL_1_CARS: ParkingGridCarConfig[] = [
  // Row 0 (5格满): [green L: 0,1,2 <-] [red M: 3,4 ->]
  { color: 'green', size: 'L', dir: 'L', row: 0, col: 0 },  // 3格 = 12
  { color: 'red', size: 'M', dir: 'R', row: 0, col: 4 },    // 2格 = 8
  // Row 1 (5格满): [yellow M: 0,1 <-] [blue S: 2 ^] [blue M: 3,4 ->]
  { color: 'yellow', size: 'M', dir: 'L', row: 1, col: 0 }, // 2格 = 8
  { color: 'blue', size: 'S', dir: 'U', row: 1, col: 2 },   // 1格 = 4
  { color: 'blue', size: 'M', dir: 'R', row: 1, col: 4 },   // 2格 = 8
  // Row 2 (5格满): [red M: 0,1 <-] [green S: 2 v] [yellow S: 3 ->] [red S: 4 ->]
  { color: 'red', size: 'M', dir: 'L', row: 2, col: 0 },    // 2格 = 8
  { color: 'green', size: 'S', dir: 'D', row: 2, col: 2 },  // 1格 = 4
  { color: 'yellow', size: 'S', dir: 'R', row: 2, col: 3 }, // 1格 = 4
  { color: 'red', size: 'S', dir: 'R', row: 2, col: 4 },    // 1格 = 4
  // Row 3 (5格满): 5 辆 S 全向下/左右直出！
  { color: 'yellow', size: 'S', dir: 'L', row: 3, col: 0 }, // 1格 = 4
  { color: 'blue', size: 'S', dir: 'D', row: 3, col: 1 },   // 1格 = 4
  { color: 'yellow', size: 'S', dir: 'D', row: 3, col: 2 }, // 1格 = 4
  { color: 'green', size: 'S', dir: 'D', row: 3, col: 3 },  // 1格 = 4
  { color: 'blue', size: 'S', dir: 'R', row: 3, col: 4 },   // 1格 = 4
];
// 分色运力：green=20, red=20, yellow=20, blue=20 -> 总计 80（20/20 满格无死锁）

const rect1Data = buildExactRectMulticolorStacks(
  RECT_LEVEL_1_BOARD,
  RECT_LEVEL_1_CARS,
  DEFAULT_VEHICLE_SPECS,
  301,
  4,
  5,
  2
);

export const RECT_LEVEL_1_CONFIG: LevelConfig = {
  levelId: 101,
  mode: 'rect',
  modeLevelIndex: 1,
  name: '第 1 关',
  subtitle: '矩形三弯 · 多层不同色堆叠 · 满格车阵',
  isTutorial: true,
  enableThreeMerge: false,
  colors: TUTORIAL_4_COLORS,
  board: DUMMY_CIRCULAR_BOARD,
  initialRings: [],
  rectBoard: RECT_LEVEL_1_BOARD,
  initialRectStacks: rect1Data.initialStacks,
  rectSpawnerPools: rect1Data.spawnerPools,
  vehicleSpecs: DEFAULT_VEHICLE_SPECS,
  capacity: {
    policy: 'Separate',
    baseParkingSlots: 5,
    maxParkingSlots: 7,
    maxOnTrackVehicles: 5,
  },
  vehicleSpeed: 340,
  minVehicleGap: 66,
  animTimeoutSec: 3.0,
  dispatchMode: 'ParkingJam',
  parkingGrid: {
    rows: 4,
    cols: 5,
    cars: RECT_LEVEL_1_CARS,
  },
};

/**
 * 矩形第 2 关：
 * - 三处 90° 拐弯 3 竖道 + 5 行 × 8 列 = 40 平面格，每格初始叠 4 层不同颜色（160 颗立体高塔）+ 左右 10 个箭头储备 ~152~160 颗；
 * - 精准匹配下方 8×10 近 100% 满格 9 色无死锁车阵（总运力 ≈ 312~320）！
 */
const RECT_LEVEL_2_BOARD: RectBoardConfig = buildSerpentine3BendRectBoard({
  rows: 5,
  tileSize: 38,
  stepY: 96,
  stackOffsetY: 13.5,
  spawnStackHeight: 3,
});

export function createRectHighDensityLevel(levelId: number, seedBase: number): LevelConfig {
  const modeIdx = Math.max(2, levelId - 100);
  const cars = generateFullPeelableParkingCars(8, 10, 7, 15, ALL_9_COLORS, seedBase);
  const { initialStacks, spawnerPools } = buildExactRectMulticolorStacks(
    RECT_LEVEL_2_BOARD,
    cars,
    DEFAULT_VEHICLE_SPECS,
    seedBase,
    8,
    10,
    4
  );
  return {
    levelId,
    mode: 'rect',
    modeLevelIndex: modeIdx,
    name: `第 ${modeIdx} 关`,
    subtitle: '矩形高密 · 三弯4层异色高塔 · 满格车阵',
    enableThreeMerge: false,
    colors: ALL_9_COLORS,
    board: DUMMY_CIRCULAR_BOARD,
    initialRings: [],
    rectBoard: RECT_LEVEL_2_BOARD,
    initialRectStacks: initialStacks,
    rectSpawnerPools: spawnerPools,
    vehicleSpecs: DEFAULT_VEHICLE_SPECS,
    capacity: {
      policy: 'Separate',
      baseParkingSlots: 5,
      maxParkingSlots: 7,
      maxOnTrackVehicles: 5,
    },
    vehicleSpeed: 360,
    minVehicleGap: 58,
    animTimeoutSec: 3.0,
    dispatchMode: 'ParkingJam',
    parkingGrid: {
      rows: 8,
      cols: 10,
      cars,
    },
  };
}

export const RECT_LEVEL_2_CONFIG: LevelConfig = createRectHighDensityLevel(102, 409612);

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
    return createRectHighDensityLevel(levelId, 409612 + (levelId - 100) * 997);
  }
  return createHighDensityLevel(levelId, 202606 + levelId * 997);
}

export function getLevelByModeAndIndex(mode: BoardMode, modeLevelIndex: number): LevelConfig {
  const idx = Math.max(1, Math.floor(modeLevelIndex));
  return getLevelById(mode === 'rect' ? 100 + idx : idx);
}

/**
 * 根据日期确定性种子创建“每日同图挑战”关卡，保证与 Go 后端下发种子 100% 对应，
 * 且严格满足 1:1 果蔬=车容量与零死锁。
 */
export function createDailyChallengeLevel(mode: BoardMode, seed: number, dateStr: string): LevelConfig {
  const base =
    mode === 'rect'
      ? createRectHighDensityLevel(901, seed)
      : createHighDensityLevel(900, seed);
  return {
    ...base,
    name: `每日挑战 ${dateStr.slice(5)}`,
    subtitle: mode === 'rect' ? '全服同图 · 三弯高塔竞速' : '全服同图 · 九色环轨竞速',
  };
}
