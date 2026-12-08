import type { AnimLockGuard } from './AnimLockGuard';
import type {
  AnimToken,
  BoardMode,
  CircularBoardConfig,
  FruitColor,
  TileId,
  TileModel,
  TileMoveStep,
  Vec2,
  VehicleColor,
} from './types';

export interface SerializedCircularBoard {
  mode: 'circular';
  rings: (FruitColor | null)[][];
}

export interface SerializedRectBoard {
  mode: 'rect';
  lanes: (FruitColor | null)[][];
  spawnerPools: FruitColor[][];
}

export type SerializedBoardData = SerializedCircularBoard | SerializedRectBoard;

export interface RefillBuildResult {
  token: AnimToken;
  moves: TileMoveStep[];
  spawnedEvents: Array<{
    tileId: TileId;
    laneIndex: number;
    color: FruitColor;
    spawnerPos: Vec2;
    toPos: Vec2;
  }>;
}

/**
 * 统一棋盘抽象接口（圆形同心环 & 矩形折线双模式共享同一套下区调度与道具系统）：
 * - ring === 0 恒表示“直接与道路外轮廓相邻、唯一允许收集的前排接触层”；
 * - slot 在圆形中表示角槽索引，在矩形中表示水平通道索引 laneIndex；
 * - remainingCount() 恒包含场上可见果蔬 + 所有入口候选池未弹出储备。
 */
export interface IBoardModel {
  readonly mode: BoardMode;
  readonly totalInitialTiles: number;
  getTileAt(depthOrRing: number, slotOrLane: number): TileModel | null;
  getTileById(id: TileId): TileModel | null;
  allActiveTiles(): TileModel[];
  /** 当前场上可见活跃果蔬数 */
  onBoardCount(): number;
  /** 入口候选池剩余未弹出储备数（圆形模式恒为 0） */
  reserveCount(): number;
  /** 总剩余果蔬数（= 场上 + 储备） */
  remainingCount(): number;
  /** 分色统计总剩余果蔬（= 场上 + 储备） */
  countRemainingByColor(): Record<FruitColor, number>;
  /** 获取当前直接临路且处于 Idle 状态的可收集颜色集合 */
  innerRingIdleColors(): FruitColor[];
  /** 统计直接临路且 Idle 的匹配果蔬颗数 */
  countInnerRingColor(color: VehicleColor): number;
  /** 判断直接临路层是否存在匹配果蔬 */
  hasInnerRingColor(color: VehicleColor, includeMoving?: boolean): boolean;
  /** 严格前排接触消除：仅允许 ring === 0 && state === 'Idle' */
  removeTile(id: TileId): TileModel | null;
  /** 万能车异色收集后在外圈/候选池深处静默执行 1:1 色差配平 */
  rebalanceForRainbowCollection(
    collectedColor: FruitColor,
    pureVehicleDemandByColor: Partial<Record<FruitColor, number>>
  ): boolean;
  /** 排序道具：严格保持总果蔬与各色颗数不变，优先将急需色聚拢到临路第 0 层 */
  sortFruitsForPriority(priorityColors: FruitColor[]): number;
  /** 动画组完结/取消/超时解锁 */
  unlockTiles(tileIds: TileId[], token: AnimToken): void;
  /** 序列化 & 反序列化 */
  serialize(): SerializedBoardData;
  restore(data: SerializedBoardData): void;
  /** 返回用于飘字与特效锚定的棋盘中心点 */
  getEffectCenter(): Vec2;
}

export interface IBoardRefillStrategy {
  buildAndApplyPlan(
    board: IBoardModel,
    lockGuard: AnimLockGuard,
    levelGen: number,
    timeoutSec: number
  ): RefillBuildResult | null;
}

/** 保持旧接口名称兼容 */
export type IRefillStrategy = IBoardRefillStrategy;

/**
 * 多层同心环 / Ω 马蹄形开口环棋盘唯一数据源：
 * - 每层实际果蔬槽位数量相同，越往外尺寸与间距同步递增；
 * - 严格内圈铁律：只允许消除第 0 圈（最内圈）且状态为 Idle 的果蔬；
 * - 配合 RingRadialColumnRefillStrategy 实现严格同角径向直线下落，绝不侧滑。
 */
export class BoardModel implements IBoardModel {
  readonly mode: BoardMode = 'circular';
  readonly config: CircularBoardConfig;
  private tiles = new Map<TileId, TileModel>();
  private rings: (TileId | null)[][] = [];
  private nextTileId = 1;
  private initialCount = 0;

  constructor(config: CircularBoardConfig, initialRings: (FruitColor | null)[][]) {
    this.config = config;
    this.reset(initialRings);
  }

  get isOpenArc(): boolean {
    return (
      typeof this.config.arcStartDeg === 'number' &&
      typeof this.config.arcSpanDeg === 'number' &&
      this.config.arcSpanDeg > 0 &&
      this.config.arcSpanDeg < 359
    );
  }

  reset(initialRings: (FruitColor | null)[][]): void {
    this.tiles.clear();
    this.rings = [];
    this.nextTileId = 1;
    this.initialCount = 0;

    for (let k = 0; k < initialRings.length; k++) {
      const row: (TileId | null)[] = [];
      for (let i = 0; i < this.config.tilesPerRing; i++) {
        const color = initialRings[k]?.[i] ?? null;
        if (!color) {
          row.push(null);
          continue;
        }
        const id = this.nextTileId++;
        const pos = this.computeSlotPos(k, i);
        const size = this.getRingTileSize(k);
        this.tiles.set(id, {
          id,
          color,
          state: 'Idle',
          lockToken: 0,
          ring: k,
          slot: i,
          logicalPos: pos,
          targetSize: size,
        });
        row.push(id);
        this.initialCount++;
      }
      this.rings.push(row);
    }
  }

  get ringCount(): number {
    return this.rings.length;
  }

  get totalInitialTiles(): number {
    return this.initialCount;
  }

  getEffectCenter(): Vec2 {
    return { x: this.config.centerX, y: this.config.centerY };
  }

  computeSlotAngleRad(slot: number): number {
    const N = Math.max(1, this.config.tilesPerRing);
    if (this.isOpenArc) {
      const startDeg = this.config.arcStartDeg!;
      const spanDeg = this.config.arcSpanDeg!;
      const ratio = N > 1 ? slot / (N - 1) : 0.5;
      return ((startDeg + spanDeg * ratio) * Math.PI) / 180;
    }
    return this.config.startAngleRad + (2 * Math.PI * slot) / N;
  }

  computeSlotPos(ring: number, slot: number): Vec2 {
    const r = this.config.ringRadii[ring] ?? this.config.trackRadius + 50 + ring * 45;
    const ang = this.computeSlotAngleRad(slot);
    return {
      x: this.config.centerX + r * Math.cos(ang),
      y: this.config.centerY + r * Math.sin(ang),
    };
  }

  getRingTileSize(ring: number): number {
    return this.config.ringTileSizes[ring] ?? 40;
  }

  getTileAt(ring: number, slot: number): TileModel | null {
    const id = this.rings[ring]?.[slot] ?? null;
    if (id === null) return null;
    return this.tiles.get(id) ?? null;
  }

  getTileById(id: TileId): TileModel | null {
    return this.tiles.get(id) ?? null;
  }

  allActiveTiles(): TileModel[] {
    const out: TileModel[] = [];
    for (const t of this.tiles.values()) {
      if (t.state !== 'Removed') out.push(t);
    }
    return out;
  }

  onBoardCount(): number {
    let n = 0;
    for (const t of this.tiles.values()) {
      if (t.state !== 'Removed') n++;
    }
    return n;
  }

  reserveCount(): number {
    return 0;
  }

  remainingCount(): number {
    return this.onBoardCount();
  }

  countRemainingByColor(): Record<FruitColor, number> {
    const counts = {} as Record<FruitColor, number>;
    for (const t of this.tiles.values()) {
      if (t.state !== 'Removed') {
        counts[t.color] = (counts[t.color] ?? 0) + 1;
      }
    }
    return counts;
  }

  innerRingIdleColors(): FruitColor[] {
    const set = new Set<FruitColor>();
    const row = this.rings[0];
    if (!row) return [];
    for (let i = 0; i < row.length; i++) {
      const t = this.getTileAt(0, i);
      if (t && t.state === 'Idle') set.add(t.color);
    }
    return Array.from(set);
  }

  countInnerRingColor(color: VehicleColor): number {
    const row = this.rings[0];
    if (!row) return 0;
    let cnt = 0;
    for (let i = 0; i < row.length; i++) {
      const t = this.getTileAt(0, i);
      if (t && t.state === 'Idle' && (color === 'rainbow' || t.color === color)) cnt++;
    }
    return cnt;
  }

  hasInnerRingColor(color: VehicleColor, includeMoving = false): boolean {
    const row = this.rings[0];
    if (!row) return false;
    for (let i = 0; i < row.length; i++) {
      const t = this.getTileAt(0, i);
      if (!t || t.state === 'Removed') continue;
      if (!includeMoving && t.state !== 'Idle') continue;
      if (color === 'rainbow' || t.color === color) return true;
    }
    return false;
  }

  /** 严格最内圈消除守卫：绝不允许消除第 1~K-1 圈外圈果蔬 */
  removeTile(id: TileId): TileModel | null {
    const t = this.tiles.get(id);
    if (!t || t.state !== 'Idle' || t.ring !== 0) return null;
    t.state = 'Removed';
    t.lockToken = 0;
    if (this.rings[0]?.[t.slot] === id) {
      this.rings[0][t.slot] = null;
    }
    return t;
  }

  rebalanceForRainbowCollection(
    collectedColor: FruitColor,
    pureVehicleDemandByColor: Partial<Record<FruitColor, number>>
  ): boolean {
    const boardCounts = this.countRemainingByColor();
    const remainCollected = boardCounts[collectedColor] ?? 0;
    const demandCollected = pureVehicleDemandByColor[collectedColor] ?? 0;
    if (remainCollected >= demandCollected) return false;

    const excessColors = new Set<FruitColor>();
    for (const [cStr, cnt] of Object.entries(boardCounts)) {
      const c = cStr as FruitColor;
      const dem = pureVehicleDemandByColor[c] ?? 0;
      if (cnt > dem) excessColors.add(c);
    }
    if (excessColors.size === 0) return false;

    const K = this.rings.length;
    const N = this.config.tilesPerRing;
    for (const preferIdleOnly of [true, false]) {
      for (let k = K - 1; k >= 0; k--) {
        for (let i = 0; i < N; i++) {
          const t = this.getTileAt(k, i);
          if (!t || t.state === 'Removed') continue;
          if (preferIdleOnly && t.state !== 'Idle') continue;
          if (excessColors.has(t.color)) {
            t.color = collectedColor;
            return true;
          }
        }
      }
    }
    return false;
  }

  /** 排序道具核心算法：严格保持果蔬总数与各色颗数不变，仅将优先匹配色聚入最内圈 */
  sortFruitsForPriority(priorityColors: FruitColor[]): number {
    const occupiedSlots: { ring: number; slot: number; tile: TileModel }[] = [];
    const K = this.rings.length;
    const N = this.config.tilesPerRing;
    for (let k = 0; k < K; k++) {
      for (let i = 0; i < N; i++) {
        const t = this.getTileAt(k, i);
        if (t && t.state !== 'Removed') {
          t.state = 'Idle';
          t.lockToken = 0;
          occupiedSlots.push({ ring: k, slot: i, tile: t });
        }
      }
    }
    if (occupiedSlots.length <= 1) return 0;

    const prioRank = new Map<FruitColor, number>();
    priorityColors.forEach((c, idx) => {
      if (!prioRank.has(c)) prioRank.set(c, idx);
    });

    const sortedTiles = occupiedSlots.map((o) => o.tile);
    sortedTiles.sort((a, b) => {
      const ra = prioRank.get(a.color) ?? 999;
      const rb = prioRank.get(b.color) ?? 999;
      if (ra !== rb) return ra - rb;
      if (a.color !== b.color) return a.color.localeCompare(b.color);
      return a.id - b.id;
    });

    let movedCount = 0;
    for (let idx = 0; idx < occupiedSlots.length; idx++) {
      const target = occupiedSlots[idx];
      const tile = sortedTiles[idx];
      if (tile.ring !== target.ring || tile.slot !== target.slot) movedCount++;
      this.rings[target.ring][target.slot] = tile.id;
      tile.ring = target.ring;
      tile.slot = target.slot;
      tile.logicalPos = this.computeSlotPos(target.ring, target.slot);
      tile.targetSize = this.getRingTileSize(target.ring);
      tile.state = 'Idle';
      tile.lockToken = 0;
    }
    return movedCount;
  }

  moveTileLogical(id: TileId, toRing: number, toSlot: number, lockToken: AnimToken): void {
    const t = this.tiles.get(id);
    if (!t || t.state === 'Removed') return;
    if (this.rings[t.ring]?.[t.slot] === id) {
      this.rings[t.ring][t.slot] = null;
    }
    this.rings[toRing][toSlot] = id;
    t.ring = toRing;
    t.slot = toSlot;
    t.logicalPos = this.computeSlotPos(toRing, toSlot);
    t.targetSize = this.getRingTileSize(toRing);
    t.state = 'Moving';
    t.lockToken = lockToken;
  }

  unlockTiles(tileIds: TileId[], token: AnimToken): void {
    for (const id of tileIds) {
      const t = this.tiles.get(id);
      if (t && t.state === 'Moving' && t.lockToken === token) {
        t.state = 'Idle';
        t.lockToken = 0;
      }
    }
  }

  serializeRings(): (FruitColor | null)[][] {
    return this.rings.map((row) =>
      row.map((id) => {
        if (id === null) return null;
        const t = this.tiles.get(id);
        return t && t.state !== 'Removed' ? t.color : null;
      })
    );
  }

  serialize(): SerializedCircularBoard {
    return {
      mode: 'circular',
      rings: this.serializeRings(),
    };
  }

  restore(data: SerializedBoardData): void {
    if (data.mode !== 'circular') return;
    this.reset(data.rings);
  }
}

/**
 * 圆形模式严格“同角径向直线下落”补位策略：
 * - 每个角槽 slot = i 为一条独立的径向直线通道：(0, i) <- (1, i) <- (2, i) <- ... <- (K-1, i)；
 * - 空位 (k, i) 只能由同一角槽 i 的紧邻外圈 (k+1, i) 沿径向直线向内下落；
 *   若 (k+1, i) 已空，则继续由同角更外圈 (k+2, i) 直线递补，绝不允许跨角位 (1, i) -> (0, i-1) 侧滑！
 * - 若同角紧邻外圈果蔬处于 Moving 锁定中，立即停止，禁止越层抓取更外圈果蔬；
 * - 为外圈果蔬附加微小级联延迟 (delaySec)，呈现“第1外圈先直落 → 第2外圈依次跟落”的流畅节奏。
 */
export class RingRadialColumnRefillStrategy implements IBoardRefillStrategy {
  buildAndApplyPlan(
    boardBase: IBoardModel,
    lockGuard: AnimLockGuard,
    levelGen: number,
    timeoutSec: number
  ): RefillBuildResult | null {
    if (!(boardBase instanceof BoardModel)) return null;
    const board = boardBase;
    const K = board.ringCount;
    const N = board.config.tilesPerRing;
    if (K <= 1) return null;

    const originSnapshot = new Map<
      TileId,
      { ring: number; slot: number; pos: Vec2; size: number; color: FruitColor }
    >();
    const work: (TileId | null)[][] = [];
    const movableIds = new Set<TileId>();

    for (let k = 0; k < K; k++) {
      const row: (TileId | null)[] = [];
      for (let i = 0; i < N; i++) {
        const t = board.getTileAt(k, i);
        if (t && t.state !== 'Removed') {
          row.push(t.id);
          if (t.state === 'Idle') {
            movableIds.add(t.id);
            originSnapshot.set(t.id, {
              ring: t.ring,
              slot: t.slot,
              pos: { ...t.logicalPos },
              size: t.targetSize,
              color: t.color,
            });
          }
        } else {
          row.push(null);
        }
      }
      work.push(row);
    }

    let anyMoved = false;
    // 严格按独立径向列 slot = 0..N-1 向内直线塌缩，杜绝任何跨角位横向/斜向侧滑
    for (let slot = 0; slot < N; slot++) {
      for (let k = 0; k < K - 1; k++) {
        if (work[k][slot] !== null) continue;
        for (let donorRing = k + 1; donorRing < K; donorRing++) {
          const tid = work[donorRing][slot];
          if (tid === null) continue;
          if (!movableIds.has(tid)) {
            // 同列外圈有果蔬正在下落未落定，严格禁止越层抓取更外圈
            break;
          }
          work[donorRing][slot] = null;
          work[k][slot] = tid;
          anyMoved = true;
          break;
        }
      }
    }

    if (!anyMoved) return null;

    const pendingMoves: Omit<TileMoveStep, 'taskId'>[] = [];
    for (let slot = 0; slot < N; slot++) {
      let cascadeRank = 0;
      for (let k = 0; k < K; k++) {
        const tid = work[k][slot];
        if (tid === null) continue;
        const orig = originSnapshot.get(tid);
        if (!orig) continue;
        if (orig.ring !== k) {
          // 恒满足 orig.slot === slot（纯径向直线下落）
          pendingMoves.push({
            tileId: tid,
            color: orig.color,
            fromRing: orig.ring,
            fromSlot: orig.slot,
            toRing: k,
            toSlot: slot,
            fromPos: orig.pos,
            toPos: board.computeSlotPos(k, slot),
            fromSize: orig.size,
            toSize: board.getRingTileSize(k),
            isSpawn: false,
            delaySec: Math.min(0.18, cascadeRank * 0.036),
          });
          cascadeRank++;
        }
      }
    }

    if (pendingMoves.length === 0) return null;

    const moves: TileMoveStep[] = pendingMoves.map((m) => ({
      ...m,
      taskId: lockGuard.allocateTaskId(),
    }));
    const tileIds = moves.map((m) => m.tileId);
    const taskIds = moves.map((m) => m.taskId);

    const token = lockGuard.openGroup(levelGen, tileIds, taskIds, timeoutSec);
    if (token === 0) return null;

    for (const m of moves) {
      board.moveTileLogical(m.tileId, m.toRing, m.toSlot, token);
    }

    return { token, moves, spawnedEvents: [] };
  }
}

/** 向后兼容别名（已升级为严格同角径向直线下落，绝不侧滑） */
export const RingNearFirstRefillStrategy = RingRadialColumnRefillStrategy;
