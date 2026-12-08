import { buildRoundedPolylinePoints } from '../core/TrackPath';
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

/** 车型运输容量与停车场占地规格：小车 4、中车 8、大车 12 */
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
    if (firstWaveFree < Math.min(10, Math.max(3, Math.floor(placedCars.length * 0.25)))) continue;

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

/** 成片弧段生成圆形果蔬，保证与车辆总容量分色严格 1:1 相等 */
function buildExactFruitsFromCars(
  board: CircularBoardConfig,
  cars: ParkingGridCarConfig[],
  specs: VehicleSpecConfig,
  seed: number,
  gridRows: number,
  gridCols: number,
  chunkSize = 4
): (FruitColor | null)[][] {
  const rng = makeRng(seed + 4242);
  const ringCount = board.ringRadii.length;
  const tilesPerRing = board.tilesPerRing;
  const totalSlots = ringCount * tilesPerRing;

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

  const freeColors = findFirstWaveFreeColors(cars, specs, gridRows, gridCols);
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

// ============================================================================
// 圆形模式关卡（levelId = 1, 2, 3...）
// ============================================================================

/**
 * 圆形第 1 关：新手流畅关（3 圈 × 16 槽 = 48 颗果蔬，4 色每色 12 颗，严格 1:1 = 48 容量）
 * - 成片弧段排布：消除内圈 4 颗同色后，中圈与外圈整排沿径向笔直依次下落，零侧滑！
 * - 包含完整 S(4) / M(8) / L(12) 三种车型，开局即见 12 座大巴贴图。
 */
const LEVEL_1_CARS: ParkingGridCarConfig[] = [
  { color: 'red', size: 'L', dir: 'L', row: 0, col: 0 },    // 占 (0,0)(0,1)(0,2) 向左直出 | cap 12
  { color: 'yellow', size: 'M', dir: 'R', row: 0, col: 4 }, // 占 (0,4)(0,3) 向右直出 | cap 8
  { color: 'blue', size: 'M', dir: 'L', row: 1, col: 0 },   // 占 (1,0)(1,1) 向左直出 | cap 8
  { color: 'green', size: 'S', dir: 'U', row: 1, col: 2 },  // 被 red(0,2) 挡住 | cap 4
  { color: 'green', size: 'S', dir: 'R', row: 1, col: 4 },  // 向右直出 | cap 4
  { color: 'yellow', size: 'S', dir: 'D', row: 2, col: 0 }, // 向下直出 | cap 4
  { color: 'green', size: 'S', dir: 'D', row: 2, col: 2 },  // 向下直出 | cap 4
  { color: 'blue', size: 'S', dir: 'R', row: 2, col: 4 },   // 向右直出 | cap 4
];

const LEVEL_1_BOARD: CircularBoardConfig = {
  centerX: 375,
  centerY: 350,
  trackRadius: 78,
  ringRadii: [134, 176, 220],
  ringTileSizes: [30, 34, 38],
  tilesPerRing: 16,
  startAngleRad: -Math.PI / 2,
  arcStartDeg: 162,
  arcSpanDeg: 216,
};

const LEVEL_1_INITIAL_RINGS: FruitColor[][] = [
  // 内圈 (ring 0)：4 组连片色块，方便直观感受一车收一片
  [
    'green', 'green', 'green', 'green',
    'yellow', 'yellow', 'yellow', 'yellow',
    'red', 'red', 'red', 'red',
    'blue', 'blue', 'blue', 'blue',
  ],
  // 中圈 (ring 1)：外层整齐色带，内圈收空后严格同角径向直落
  [
    'yellow', 'yellow', 'yellow', 'yellow',
    'red', 'red', 'red', 'red',
    'blue', 'blue', 'blue', 'blue',
    'green', 'green', 'green', 'green',
  ],
  // 外圈 (ring 2)：依次直线跟落
  [
    'red', 'red', 'red', 'red',
    'blue', 'blue', 'blue', 'blue',
    'green', 'green', 'green', 'green',
    'yellow', 'yellow', 'yellow', 'yellow',
  ],
];

export const LEVEL_1_CONFIG: LevelConfig = {
  levelId: 1,
  mode: 'circular',
  modeLevelIndex: 1,
  name: '第 1 关',
  subtitle: '圆形同心环 · 3圈4色 · 径向直落',
  isTutorial: true,
  enableThreeMerge: false,
  colors: TUTORIAL_4_COLORS,
  board: LEVEL_1_BOARD,
  initialRings: LEVEL_1_INITIAL_RINGS,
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
 * 圆形第 2 关：8 圈 × 34 槽 = 272 颗果蔬，9 色全开（成片 4 连弧段分布）；
 * 下方 9 × 10 高密度车阵：6 辆 L(12) + 14 辆 M(8) + 22 辆 S(4) = 272 容量！
 */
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
    mode: 'circular',
    modeLevelIndex: levelId,
    name: `第 ${levelId} 关`,
    subtitle: '圆形高密 · 8圈9色 · 径向直落',
    enableThreeMerge: false,
    colors: ALL_9_COLORS,
    board: LEVEL_2_BOARD,
    initialRings: buildExactFruitsFromCars(LEVEL_2_BOARD, cars, DEFAULT_VEHICLE_SPECS, seedBase, 9, 10, 4),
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

// ============================================================================
// 矩形 / Z 字折线模式关卡（levelId = 101, 102, 103...）
// ============================================================================

/**
 * 物理级零穿模自动网格生成器：
 * - 给定 Z 字圆角折线道路与路宽，对每一行计算道路外轮廓水平禁区；
 * - 左侧通道紧贴左墙向右排至道路左缘（frontPos 为最靠路格，pushDirX = +1）；
 * - 右侧通道紧贴右墙向左排至道路右缘（frontPos 为最靠路格，pushDirX = -1）；
 * - 同一区域内所有果蔬方块尺寸与间距完全一致，绝不压入道路！
 */
function buildRectBoardGeometry(params: {
  rows: number;
  tileSize: number;
  stepX: number;
  stepY: number;
  roadWidth: number;
  clearancePx?: number;
  frameX?: number;
  frameY?: number;
  frameW?: number;
  frameH?: number;
  wallThickness?: number;
}): RectBoardConfig {
  const frameX = params.frameX ?? 116;
  const frameY = params.frameY ?? 76;
  const frameW = params.frameW ?? 518;
  const frameH = params.frameH ?? 442;
  const wallThickness = params.wallThickness ?? 26;
  const clearance = params.clearancePx ?? 6;
  const { rows, tileSize, stepX, stepY, roadWidth } = params;

  const innerLeft = frameX + wallThickness + 6;
  const innerRight = frameX + frameW - wallThickness - 6;
  const innerTop = frameY + 18;
  const innerBottom = frameY + frameH - 18;

  // Z 字折线路径（右下进场 -> 左壁平滑折返 -> 右上隧道离场）
  const roadWaypoints: Vec2[] = [
    { x: innerRight - 10, y: innerBottom + 10 }, // P0: 右下进场口
    { x: innerRight - 58, y: innerBottom - 16 }, // P1: 收集段起点
    { x: innerLeft + 74, y: (innerTop + innerBottom) / 2 }, // P2: 左侧折返弯心
    { x: innerRight - 58, y: innerTop + 16 }, // P3: 收集段终点
    { x: innerRight - 10, y: innerTop - 10 }, // P4: 右上拱形山洞出口
  ];
  const cornerRadius = 46;
  const poly = buildRoundedPolylinePoints(roadWaypoints, cornerRadius, 16);

  const halfRoad = roadWidth / 2;
  const halfTile = tileSize / 2;
  const safeDistSq = Math.pow(halfRoad + halfTile + clearance, 2);

  const isCellSafe = (cx: number, cy: number): boolean => {
    for (let i = 0; i < poly.points.length; i++) {
      const rp = poly.points[i];
      const dx = cx - rp.x;
      const dy = cy - rp.y;
      if (dx * dx + dy * dy < safeDistSq) return false;
    }
    return true;
  };

  // 计算该行道路中心大致 X，用来区分左侧区域与右侧区域
  const roadCenterXAtY = (y: number): number => {
    let bestX = (innerLeft + innerRight) / 2;
    let bestDy = Infinity;
    for (let i = 0; i < poly.points.length; i++) {
      const rp = poly.points[i];
      const dy = Math.abs(rp.y - y);
      if (dy < bestDy) {
        bestDy = dy;
        bestX = rp.x;
      }
    }
    return bestX;
  };

  const totalGridH = (rows - 1) * stepY;
  const firstRowY = (innerTop + innerBottom) / 2 - totalGridH / 2;
  const lanes: RectLaneConfig[] = [];
  let nextLaneIdx = 0;

  for (let r = 0; r < rows; r++) {
    const y = firstRowY + r * stepY;
    const midX = roadCenterXAtY(y);

    // 左侧通道：从左墙 innerLeft + halfTile 开始向右按等距 stepX 逐格试探
    const leftXs: number[] = [];
    for (let c = 0; c < 14; c++) {
      const cx = innerLeft + halfTile + c * stepX;
      if (cx >= midX - halfRoad) break;
      if (!isCellSafe(cx, y)) break;
      leftXs.push(cx);
    }
    if (leftXs.length >= 2) {
      lanes.push({
        laneIndex: nextLaneIdx++,
        row: r,
        side: 'left',
        frontPos: { x: leftXs[leftXs.length - 1], y },
        pushDirX: 1,
        visibleDepth: leftXs.length,
        spawnerPos: { x: frameX + wallThickness * 0.55, y },
        hasSpawner: true,
      });
    }

    // 右侧通道：从右墙 innerRight - halfTile 开始向左按等距 stepX 逐格试探
    const rightXs: number[] = [];
    for (let c = 0; c < 14; c++) {
      const cx = innerRight - halfTile - c * stepX;
      if (cx <= midX + halfRoad) break;
      if (!isCellSafe(cx, y)) break;
      rightXs.push(cx);
    }
    if (rightXs.length >= 2) {
      lanes.push({
        laneIndex: nextLaneIdx++,
        row: r,
        side: 'right',
        frontPos: { x: rightXs[rightXs.length - 1], y },
        pushDirX: -1,
        visibleDepth: rightXs.length,
        spawnerPos: { x: frameX + frameW - wallThickness * 0.55, y },
        hasSpawner: true,
      });
    }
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
    roadWidth,
    roadWaypoints,
    cornerRadius,
    collectStartWaypointIndex: 1,
    collectEndWaypointIndex: 3,
    lanes,
  };
}

/**
 * 为矩形模式生成“场上成片果蔬 + 墙边入口箭头候选池队列”，分色与车辆总容量严格 1:1 相等
 */
function buildExactRectFruitsAndPools(
  rectBoard: RectBoardConfig,
  cars: ParkingGridCarConfig[],
  specs: VehicleSpecConfig,
  seed: number,
  gridRows: number,
  gridCols: number,
  chunkSize = 3
): { initialLanes: (FruitColor | null)[][]; spawnerPools: FruitColor[][] } {
  const rng = makeRng(seed + 8181);
  const bag: FruitColor[] = [];
  let sumCap = 0;
  for (const car of cars) {
    const cap = specs[car.size].capacity;
    sumCap += cap;
    for (let k = 0; k < cap; k++) bag.push(car.color);
  }

  const visibleSlots = rectBoard.lanes.reduce((acc, l) => acc + l.visibleDepth, 0);
  if (sumCap < visibleSlots) {
    throw new Error(`Rect level capacity ${sumCap} < visible slots ${visibleSlots}`);
  }

  // 成片分组打乱，还原参考视频中成块同色的清爽观感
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

  // 先按通道顺序（每条通道内部连续填满 depth=0..D-1）铺满场上可见格
  const initialLanes: (FruitColor | null)[][] = [];
  let cursor = 0;
  for (const lane of rectBoard.lanes) {
    const row: (FruitColor | null)[] = [];
    for (let d = 0; d < lane.visibleDepth; d++) {
      row.push(flat[cursor++]);
    }
    initialLanes.push(row);
  }

  // 剩余全部果蔬均匀按序装入带入口箭头的 spawnerPools
  const spawnerPools: FruitColor[][] = rectBoard.lanes.map(() => []);
  const spawnerLaneIds = rectBoard.lanes.filter((l) => l.hasSpawner).map((l) => l.laneIndex);
  let spIdx = 0;
  while (cursor < flat.length && spawnerLaneIds.length > 0) {
    const li = spawnerLaneIds[spIdx % spawnerLaneIds.length];
    spawnerPools[li].push(flat[cursor++]);
    spIdx++;
  }

  // 确保开局无阻挡车辆的前几种颜色已直接暴露在临路 depth=0
  const freeColors = findFirstWaveFreeColors(cars, specs, gridRows, gridCols);
  const frontSet = new Set<FruitColor>();
  for (const row of initialLanes) {
    if (row[0]) frontSet.add(row[0]);
  }
  let targetLane = 0;
  for (const fc of freeColors.slice(0, 4)) {
    if (frontSet.has(fc)) continue;
    let swapped = false;
    // 先尝试从深处 depth >= 1 换
    for (let li = 0; li < initialLanes.length && !swapped; li++) {
      for (let d = 1; d < initialLanes[li].length; d++) {
        if (initialLanes[li][d] === fc) {
          const dst = targetLane % initialLanes.length;
          const prev = initialLanes[dst][0]!;
          initialLanes[dst][0] = fc;
          initialLanes[li][d] = prev;
          frontSet.add(fc);
          targetLane += 2;
          swapped = true;
          break;
        }
      }
    }
    // 再尝试从 spawnerPools 换
    for (let li = 0; li < spawnerPools.length && !swapped; li++) {
      const pi = spawnerPools[li].indexOf(fc);
      if (pi >= 0) {
        const dst = targetLane % initialLanes.length;
        const prev = initialLanes[dst][0]!;
        initialLanes[dst][0] = fc;
        spawnerPools[li][pi] = prev;
        frontSet.add(fc);
        targetLane += 2;
        swapped = true;
      }
    }
  }

  return { initialLanes, spawnerPools };
}

/** 占位圆形配置（仅作统一字段兜底） */
const DUMMY_CIRCULAR_BOARD: CircularBoardConfig = {
  centerX: 375,
  centerY: 297,
  trackRadius: 78,
  ringRadii: [],
  ringTileSizes: [],
  tilesPerRing: 0,
  startAngleRad: 0,
};

const RECT_LEVEL_1_BOARD: RectBoardConfig = buildRectBoardGeometry({
  rows: 6,
  tileSize: 39,
  stepX: 41,
  stepY: 57,
  roadWidth: 48,
  clearancePx: 6,
});

/**
 * 矩形第 1 关（新手流畅关）：4 色共 64 颗（场上约 40 颗 + 两侧箭头入口储备约 24 颗）
 * 停车场 4×5 共 10 辆无死锁车：1L(12) + 3M(8) + 7S(4) = 12 + 24 + 28 = 64！
 */
const RECT_LEVEL_1_CARS: ParkingGridCarConfig[] = [
  { color: 'green', size: 'L', dir: 'L', row: 0, col: 0 },  // 占 (0,0)(0,1)(0,2) | cap 12
  { color: 'red', size: 'M', dir: 'R', row: 0, col: 4 },    // 占 (0,4)(0,3) | cap 8
  { color: 'yellow', size: 'M', dir: 'L', row: 1, col: 0 }, // 占 (1,0)(1,1) | cap 8
  { color: 'blue', size: 'S', dir: 'U', row: 1, col: 2 },   // 被 green 挡 | cap 4
  { color: 'blue', size: 'M', dir: 'R', row: 1, col: 4 },   // 占 (1,4)(1,3) | cap 8
  { color: 'red', size: 'S', dir: 'L', row: 2, col: 0 },    // cap 4
  { color: 'green', size: 'S', dir: 'D', row: 2, col: 1 },  // cap 4
  { color: 'yellow', size: 'S', dir: 'D', row: 2, col: 2 }, // cap 4
  { color: 'red', size: 'S', dir: 'D', row: 2, col: 3 },    // cap 4
  { color: 'blue', size: 'S', dir: 'R', row: 2, col: 4 },   // cap 4
  { color: 'yellow', size: 'S', dir: 'R', row: 3, col: 4 }, // cap 4
];
// 总计：green 16, red 16, yellow 16, blue 16 = 64

const rect1Data = buildExactRectFruitsAndPools(
  RECT_LEVEL_1_BOARD,
  RECT_LEVEL_1_CARS,
  DEFAULT_VEHICLE_SPECS,
  301,
  4,
  5,
  3
);

export const RECT_LEVEL_1_CONFIG: LevelConfig = {
  levelId: 101,
  mode: 'rect',
  modeLevelIndex: 1,
  name: '第 1 关',
  subtitle: '矩形折线 · 4色 · 箭头入口顺序补位',
  isTutorial: true,
  enableThreeMerge: false,
  colors: TUTORIAL_4_COLORS,
  board: DUMMY_CIRCULAR_BOARD,
  initialRings: [],
  rectBoard: RECT_LEVEL_1_BOARD,
  initialRectLanes: rect1Data.initialLanes,
  rectSpawnerPools: rect1Data.spawnerPools,
  vehicleSpecs: DEFAULT_VEHICLE_SPECS,
  capacity: {
    policy: 'Separate',
    baseParkingSlots: 5,
    maxParkingSlots: 7,
    maxOnTrackVehicles: 5,
  },
  vehicleSpeed: 330,
  minVehicleGap: 66,
  animTimeoutSec: 3.0,
  dispatchMode: 'ParkingJam',
  parkingGrid: {
    rows: 4,
    cols: 5,
    cars: RECT_LEVEL_1_CARS,
  },
};

const RECT_LEVEL_2_BOARD: RectBoardConfig = buildRectBoardGeometry({
  rows: 9,
  tileSize: 31,
  stepX: 33,
  stepY: 40,
  roadWidth: 44,
  clearancePx: 5,
});

export function createRectHighDensityLevel(levelId: number, seedBase: number): LevelConfig {
  const modeIdx = Math.max(2, levelId - 100);
  const cars = generatePeelableParkingCars(9, 10, 6, 14, 22, ALL_9_COLORS, seedBase);
  const { initialLanes, spawnerPools } = buildExactRectFruitsAndPools(
    RECT_LEVEL_2_BOARD,
    cars,
    DEFAULT_VEHICLE_SPECS,
    seedBase,
    9,
    10,
    3
  );
  return {
    levelId,
    mode: 'rect',
    modeLevelIndex: modeIdx,
    name: `第 ${modeIdx} 关`,
    subtitle: '矩形高密 · 9色272果 · 箭头源源补位',
    enableThreeMerge: false,
    colors: ALL_9_COLORS,
    board: DUMMY_CIRCULAR_BOARD,
    initialRings: [],
    rectBoard: RECT_LEVEL_2_BOARD,
    initialRectLanes: initialLanes,
    rectSpawnerPools: spawnerPools,
    vehicleSpecs: DEFAULT_VEHICLE_SPECS,
    capacity: {
      policy: 'Separate',
      baseParkingSlots: 5,
      maxParkingSlots: 7,
      maxOnTrackVehicles: 5,
    },
    vehicleSpeed: 350,
    minVehicleGap: 58,
    animTimeoutSec: 3.0,
    dispatchMode: 'ParkingJam',
    parkingGrid: {
      rows: 9,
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
