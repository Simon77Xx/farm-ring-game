import type { AnimLockGuard } from './AnimLockGuard';
import type { IBoardModel, IRefillStrategy, RefillBuildResult, SerializedBoardData } from './IBoardModel';
import type {
  AnimToken,
  BoardMode,
  FruitColor,
  RectBoardConfig,
  RectLaneConfig,
  TileId,
  TileModel,
  TileMoveStep,
  TileSpawnStep,
  Vec2,
  VehicleColor,
} from './types';

/**
 * 矩形折线模式棋盘唯一数据源：
 * - 每条水平果蔬队列 `laneIndex` 以 `depth = 0` 为直接贴合公路外沿的可收集端，
 *   `depth = cells - 1` 为最外墙 / 箭头补充入口端；
 * - 严格铁律：仅 `depth === 0 && state === 'Idle'` 允许收集，隔空/隔块绝不可收；
 * - 已有方块直线推进（Move）与箭头入口顺序弹出新块（Spawn）严格分离并在同组动画结束后才解锁；
 * - 总余量与分色统计包含可见果蔬与所有箭头入口储备池。
 */
export class RectBoardModel implements IBoardModel {
  readonly mode: BoardMode = 'rect';
  readonly config: RectBoardConfig;

  private tiles = new Map<TileId, TileModel>();
  /** lanes[laneIndex][depth]，depth=0 紧邻公路，depth=cells-1 靠墙/箭头 */
  private lanes: (TileId | null)[][] = [];
  private reserves: FruitColor[][] = [];
  private nextTileId = 1;
  private initialCount = 0;

  constructor(
    config: RectBoardConfig,
    initialLanes: (FruitColor | null)[][],
    initialReserves: FruitColor[][]
  ) {
    this.config = config;
    this.reset(initialLanes, initialReserves);
  }

  getBoardCenter(): Vec2 {
    return {
      x: this.config.originX + (this.config.cols * this.config.cellSize) / 2,
      y: Math.max(96, this.config.originY + 34),
    };
  }

  get totalInitialTiles(): number {
    return this.initialCount;
  }

  getLaneConfigs(): readonly RectLaneConfig[] {
    return this.config.lanes;
  }

  getLaneConfig(laneIndex: number): RectLaneConfig | undefined {
    return this.config.lanes[laneIndex];
  }

  getReserveCount(laneIndex: number): number {
    return this.reserves[laneIndex]?.length ?? 0;
  }

  peekNextReserve(laneIndex: number): FruitColor | null {
    return this.reserves[laneIndex]?.[0] ?? null;
  }

  reset(initialLanes: (FruitColor | null)[][], initialReserves: FruitColor[][]): void {
    this.tiles.clear();
    this.lanes = [];
    this.reserves = [];
    this.nextTileId = 1;
    this.initialCount = 0;

    for (let li = 0; li < this.config.lanes.length; li++) {
      const laneCfg = this.config.lanes[li];
      const rowIds: (TileId | null)[] = [];
      for (let d = 0; d < laneCfg.cells; d++) {
        const color = initialLanes[li]?.[d] ?? null;
        if (!color) {
          rowIds.push(null);
          continue;
        }
        const id = this.nextTileId++;
        const pos = this.computeCellPos(li, d);
        this.tiles.set(id, {
          id,
          color,
          state: 'Idle',
          lockToken: 0,
          ring: d,
          slot: li,
          logicalPos: pos,
          targetSize: this.config.tileSize,
        });
        rowIds.push(id);
        this.initialCount++;
      }
      this.lanes.push(rowIds);

      const resQueue = laneCfg.hasSpawner ? (initialReserves[li] ?? []).slice() : [];
      this.reserves.push(resQueue);
      this.initialCount += resQueue.length;
    }
  }

  computeCellGridCol(laneIndex: number, depth: number): number {
    const lane = this.config.lanes[laneIndex];
    const rc = this.config.roadStartCols[lane.row];
    if (lane.side === 'left') {
      return rc - 1 - depth;
    }
    return rc + this.config.roadSpanCols + depth;
  }

  computeCellPos(laneIndex: number, depth: number): Vec2 {
    const lane = this.config.lanes[laneIndex];
    const col = this.computeCellGridCol(laneIndex, depth);
    return {
      x: this.config.originX + (col + 0.5) * this.config.cellSize,
      y: this.config.originY + (lane.row + 0.5) * this.config.cellSize,
    };
  }

  getSpawnerWorldPos(laneIndex: number): Vec2 {
    const lane = this.config.lanes[laneIndex];
    const y = this.config.originY + (lane.row + 0.5) * this.config.cellSize;
    const x =
      lane.side === 'left'
        ? this.config.originX - 18
        : this.config.originX + this.config.cols * this.config.cellSize + 18;
    return { x, y };
  }

  getTileAt(depth: number, laneIndex: number): TileModel | null {
    const id = this.lanes[laneIndex]?.[depth] ?? null;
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

  visibleRemainingCount(): number {
    let n = 0;
    for (const t of this.tiles.values()) {
      if (t.state !== 'Removed') n++;
    }
    return n;
  }

  reserveRemainingCount(): number {
    let n = 0;
    for (const q of this.reserves) n += q.length;
    return n;
  }

  remainingCount(): number {
    return this.visibleRemainingCount() + this.reserveRemainingCount();
  }

  countRemainingByColor(): Record<FruitColor, number> {
    const counts = {} as Record<FruitColor, number>;
    for (const t of this.tiles.values()) {
      if (t.state !== 'Removed') {
        counts[t.color] = (counts[t.color] ?? 0) + 1;
      }
    }
    for (const q of this.reserves) {
      for (const c of q) {
        counts[c] = (counts[c] ?? 0) + 1;
      }
    }
    return counts;
  }

  innerRingIdleColors(): FruitColor[] {
    const set = new Set<FruitColor>();
    for (let li = 0; li < this.lanes.length; li++) {
      const t = this.getTileAt(0, li);
      if (t && t.state === 'Idle') set.add(t.color);
    }
    return Array.from(set);
  }

  countInnerRingColor(color: VehicleColor): number {
    let cnt = 0;
    for (let li = 0; li < this.lanes.length; li++) {
      const t = this.getTileAt(0, li);
      if (t && t.state === 'Idle' && (color === 'rainbow' || t.color === color)) cnt++;
    }
    return cnt;
  }

  hasInnerRingColor(color: VehicleColor, includeMoving = false): boolean {
    for (let li = 0; li < this.lanes.length; li++) {
      const t = this.getTileAt(0, li);
      if (!t || t.state === 'Removed') continue;
      if (!includeMoving && t.state !== 'Idle') continue;
      if (color === 'rainbow' || t.color === color) return true;
    }
    return false;
  }

  removeTile(id: TileId): TileModel | null {
    const t = this.tiles.get(id);
    if (!t || t.state !== 'Idle' || t.ring !== 0) return null;
    t.state = 'Removed';
    t.lockToken = 0;
    if (this.lanes[t.slot]?.[0] === id) {
      this.lanes[t.slot][0] = null;
    }
    return t;
  }

  /**
   * 万能车吸收异色果蔬后执行 1:1 供需配平：
   * - 优先替换尚未弹出的箭头储备池末端颜色，不惊动盘面已露出规划；
   * - 若无可用储备，再从可见队列最外侧 depth = cells - 1 -> 0 替换富余色。
   */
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

    // 1) 优先从箭头入口隐藏储备队列尾部替换
    for (let li = this.reserves.length - 1; li >= 0; li--) {
      const q = this.reserves[li];
      for (let j = q.length - 1; j >= 0; j--) {
        if (excessColors.has(q[j])) {
          q[j] = collectedColor;
          return true;
        }
      }
    }

    // 2) 回退到各队列最深处（先 Idle 后 Moving）
    for (const preferIdleOnly of [true, false]) {
      const maxCells = Math.max(0, ...this.config.lanes.map((l) => l.cells));
      for (let d = maxCells - 1; d >= 0; d--) {
        for (let li = 0; li < this.lanes.length; li++) {
          const t = this.getTileAt(d, li);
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

  sortFruitsForPriority(priorityColors: FruitColor[]): number {
    const occupied: { laneIndex: number; depth: number; tile: TileModel }[] = [];
    for (let li = 0; li < this.lanes.length; li++) {
      const len = this.lanes[li].length;
      for (let d = 0; d < len; d++) {
        const t = this.getTileAt(d, li);
        if (t && t.state !== 'Removed') {
          t.state = 'Idle';
          t.lockToken = 0;
          occupied.push({ laneIndex: li, depth: d, tile: t });
        }
      }
    }
    if (occupied.length <= 1) return 0;

    // 优先填充 depth = 0（最贴路一侧）让玩家立刻能消
    occupied.sort((a, b) => a.depth - b.depth || a.laneIndex - b.laneIndex);

    const prioRank = new Map<FruitColor, number>();
    priorityColors.forEach((c, idx) => {
      if (!prioRank.has(c)) prioRank.set(c, idx);
    });

    const sortedTiles = occupied.map((o) => o.tile);
    sortedTiles.sort((a, b) => {
      const ra = prioRank.get(a.color) ?? 999;
      const rb = prioRank.get(b.color) ?? 999;
      if (ra !== rb) return ra - rb;
      if (a.color !== b.color) return a.color.localeCompare(b.color);
      return a.id - b.id;
    });

    let movedCount = 0;
    for (let i = 0; i < occupied.length; i++) {
      const target = occupied[i];
      const tile = sortedTiles[i];
      if (tile.slot !== target.laneIndex || tile.ring !== target.depth) movedCount++;
      this.lanes[target.laneIndex][target.depth] = tile.id;
      tile.slot = target.laneIndex;
      tile.ring = target.depth;
      tile.logicalPos = this.computeCellPos(target.laneIndex, target.depth);
      tile.targetSize = this.config.tileSize;
      tile.state = 'Idle';
      tile.lockToken = 0;
    }
    return movedCount;
  }

  moveTileLogical(id: TileId, laneIndex: number, toDepth: number, lockToken: AnimToken): void {
    const t = this.tiles.get(id);
    if (!t || t.state === 'Removed') return;
    if (this.lanes[t.slot]?.[t.ring] === id) {
      this.lanes[t.slot][t.ring] = null;
    }
    this.lanes[laneIndex][toDepth] = id;
    t.slot = laneIndex;
    t.ring = toDepth;
    t.logicalPos = this.computeCellPos(laneIndex, toDepth);
    t.targetSize = this.config.tileSize;
    t.state = 'Moving';
    t.lockToken = lockToken;
  }

  spawnTileLogical(
    laneIndex: number,
    toDepth: number,
    color: FruitColor,
    lockToken: AnimToken
  ): TileModel {
    const id = this.nextTileId++;
    const toPos = this.computeCellPos(laneIndex, toDepth);
    const model: TileModel = {
      id,
      color,
      state: 'Moving',
      lockToken,
      ring: toDepth,
      slot: laneIndex,
      logicalPos: toPos,
      targetSize: this.config.tileSize,
    };
    this.tiles.set(id, model);
    this.lanes[laneIndex][toDepth] = id;
    return model;
  }

  popReserve(laneIndex: number): FruitColor | null {
    const q = this.reserves[laneIndex];
    if (!q || q.length === 0) return null;
    return q.shift() ?? null;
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

  serializeBoard(): SerializedBoardData {
    return {
      mode: 'rect',
      lanes: this.lanes.map((row) =>
        row.map((id) => {
          if (id === null) return null;
          const t = this.tiles.get(id);
          return t && t.state !== 'Removed' ? t.color : null;
        })
      ),
      reserves: this.reserves.map((q) => q.slice()),
    };
  }

  restoreBoard(data: SerializedBoardData): void {
    if (data.mode !== 'rect') {
      throw new Error(`RectBoardModel cannot restore mode=${data.mode}`);
    }
    this.reset(data.lanes, data.reserves);
  }
}

/**
 * 矩形直线推进 + 箭头入口顺序补充策略：
 * 1) 已有方块严格在同一队列内向公路方向（depth=0）直线滑动，绝不跨行侧滑、绝不越层改变已有块颜色；
 * 2) 仅在 `hasSpawner === true` 的队列尾部空位按储备顺序生成新果蔬（TileSpawnStep），无箭头队列绝不新生；
 * 3) 所有移动与新生共享同一 AnimLockGuard 屏障，动画落地后统一解锁为 Idle。
 */
export class RectLineRefillStrategy implements IRefillStrategy<RectBoardModel> {
  buildAndApplyPlan(
    board: RectBoardModel,
    lockGuard: AnimLockGuard,
    levelGen: number,
    timeoutSec: number
  ): RefillBuildResult | null {
    const laneCfgs = board.getLaneConfigs();
    const pendingMoves: Omit<TileMoveStep, 'taskId'>[] = [];
    const pendingSpawns: Array<{ laneIndex: number; toDepth: number; color: FruitColor }> = [];

    for (let li = 0; li < laneCfgs.length; li++) {
      const cfg = laneCfgs[li];
      const len = cfg.cells;
      const work: (TileId | null)[] = [];
      const movableIds = new Set<TileId>();
      const snap = new Map<TileId, { depth: number; pos: Vec2; color: FruitColor }>();

      for (let d = 0; d < len; d++) {
        const t = board.getTileAt(d, li);
        if (t && t.state !== 'Removed') {
          work.push(t.id);
          if (t.state === 'Idle') {
            movableIds.add(t.id);
            snap.set(t.id, { depth: d, pos: { ...t.logicalPos }, color: t.color });
          }
        } else {
          work.push(null);
        }
      }

      // 阶段 A：同队列直线前移（绝不跨队列，遇 Moving 停止防止越层）
      for (let d = 0; d < len - 1; d++) {
        if (work[d] !== null) continue;
        for (let donor = d + 1; donor < len; donor++) {
          const tid = work[donor];
          if (tid === null) continue;
          if (!movableIds.has(tid)) break;
          work[donor] = null;
          work[d] = tid;
          break;
        }
      }

      for (let d = 0; d < len; d++) {
        const tid = work[d];
        if (tid === null) continue;
        const orig = snap.get(tid);
        if (!orig || orig.depth === d) continue;
        pendingMoves.push({
          tileId: tid,
          color: orig.color,
          fromRing: orig.depth,
          fromSlot: li,
          toRing: d,
          toSlot: li,
          fromPos: orig.pos,
          toPos: board.computeCellPos(li, d),
          fromSize: board.config.tileSize,
          toSize: board.config.tileSize,
          delaySec: Math.min(0.14, d * 0.03),
        });
      }

      // 阶段 B：仅箭头行按候选池顺序填充尾部空位（紧邻现有最尾方块或从最深处依次递进）
      if (cfg.hasSpawner && board.getReserveCount(li) > 0) {
        let lastOccupied = -1;
        for (let d = len - 1; d >= 0; d--) {
          if (work[d] !== null) {
            lastOccupied = d;
            break;
          }
        }
        // 只从尾部未被阻挡的连续空位补入（保持顺序进入，先进入停在最前空位）
        const startEmptyDepth = lastOccupied + 1;
        const availReserve = board.getReserveCount(li);
        const fillCount = Math.min(len - startEmptyDepth, availReserve);
        for (let step = 0; step < fillCount; step++) {
          const color = board.popReserve(li);
          if (!color) break;
          pendingSpawns.push({
            laneIndex: li,
            toDepth: startEmptyDepth + step,
            color,
          });
        }
      }
    }

    if (pendingMoves.length === 0 && pendingSpawns.length === 0) return null;

    const moves: TileMoveStep[] = pendingMoves.map((m) => ({
      ...m,
      taskId: lockGuard.allocateTaskId(),
    }));
    const spawns: TileSpawnStep[] = pendingSpawns.map((s, idx) => {
      const model = board.spawnTileLogical(s.laneIndex, s.toDepth, s.color, 0);
      return {
        taskId: lockGuard.allocateTaskId(),
        tileId: model.id,
        color: s.color,
        laneIndex: s.laneIndex,
        toDepth: s.toDepth,
        fromPos: board.getSpawnerWorldPos(s.laneIndex),
        toPos: board.computeCellPos(s.laneIndex, s.toDepth),
        size: board.config.tileSize,
        delaySec: Math.min(0.12, 0.05 + idx * 0.015),
      };
    });

    const tileIds = [...moves.map((m) => m.tileId), ...spawns.map((s) => s.tileId)];
    const taskIds = [...moves.map((m) => m.taskId), ...spawns.map((s) => s.taskId)];

    const token = lockGuard.openGroup(levelGen, tileIds, taskIds, timeoutSec);
    if (token === 0) return null;

    for (const m of moves) {
      board.moveTileLogical(m.tileId, m.toSlot, m.toRing, token);
    }
    for (const s of spawns) {
      const tile = board.getTileById(s.tileId);
      if (tile) {
        tile.lockToken = token;
        tile.state = 'Moving';
      }
    }

    return { token, moves, spawns };
  }
}
