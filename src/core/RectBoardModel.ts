import type { AnimLockGuard } from './AnimLockGuard';
import type {
  IBoardModel,
  IBoardRefillStrategy,
  RefillBuildResult,
  SerializedBoardData,
  SerializedRectBoard,
} from './BoardModel';
import type {
  AnimToken,
  BoardMode,
  FruitColor,
  RectBoardConfig,
  RectLaneConfig,
  TileId,
  TileModel,
  TileMoveStep,
  Vec2,
  VehicleColor,
} from './types';

/**
 * 矩形 / Z 字折线模式棋盘唯一数据源：
 * - 果蔬沿折线道路左右两侧的等距水平通道（Lane）排列，同一区域内方块尺寸和间距完全一致；
 * - 只有每条通道 depth === 0（直接与道路外轮廓接触）且 state === 'Idle' 的果蔬才可被收集；
 *   隔着空位或隔着其他果蔬均不可收集；
 * - 已有果蔬严格沿本行水平直线向道路平移，绝不跨行上下斜滑、绝不改变已有方块颜色；
 * - 外墙三角箭头为补充入口，按关卡配置的确定性候选池顺序弹出新果蔬，经动画屏障解锁后开放收集；
 * - 总剩余果蔬数严格包含场上可见果蔬 + 全部入口候选池未弹出储备。
 */
export class RectBoardModel implements IBoardModel {
  readonly mode: BoardMode = 'rect';
  readonly config: RectBoardConfig;
  private tiles = new Map<TileId, TileModel>();
  private lanes: (TileId | null)[][] = [];
  private spawnerPools: FruitColor[][] = [];
  private nextTileId = 1;
  private initialCount = 0;

  constructor(
    config: RectBoardConfig,
    initialLanes: (FruitColor | null)[][],
    spawnerPools: FruitColor[][]
  ) {
    this.config = config;
    this.reset(initialLanes, spawnerPools);
  }

  reset(initialLanes: (FruitColor | null)[][], spawnerPools: FruitColor[][]): void {
    this.tiles.clear();
    this.lanes = [];
    this.spawnerPools = [];
    this.nextTileId = 1;
    this.initialCount = 0;

    for (let li = 0; li < this.config.lanes.length; li++) {
      const laneCfg = this.config.lanes[li];
      const row: (TileId | null)[] = [];
      for (let d = 0; d < laneCfg.visibleDepth; d++) {
        const color = initialLanes[li]?.[d] ?? null;
        if (!color) {
          row.push(null);
          continue;
        }
        const id = this.nextTileId++;
        this.tiles.set(id, {
          id,
          color,
          state: 'Idle',
          lockToken: 0,
          ring: d,
          slot: li,
          logicalPos: this.computeSlotPos(d, li),
          targetSize: this.config.tileSize,
        });
        row.push(id);
        this.initialCount++;
      }
      this.lanes.push(row);

      const pool = (spawnerPools[li] ?? []).slice();
      this.spawnerPools.push(pool);
      this.initialCount += pool.length;
    }
  }

  get totalInitialTiles(): number {
    return this.initialCount;
  }

  get laneCount(): number {
    return this.config.lanes.length;
  }

  getLaneConfig(laneIndex: number): RectLaneConfig | undefined {
    return this.config.lanes[laneIndex];
  }

  getSpawnerRemaining(laneIndex: number): number {
    return this.spawnerPools[laneIndex]?.length ?? 0;
  }

  peekSpawnerNext(laneIndex: number): FruitColor | null {
    const p = this.spawnerPools[laneIndex];
    return p && p.length > 0 ? p[0] : null;
  }

  getEffectCenter(): Vec2 {
    return {
      x: this.config.frameX + this.config.frameW / 2,
      y: this.config.frameY + this.config.frameH / 2,
    };
  }

  computeSlotPos(depth: number, laneIndex: number): Vec2 {
    const lc = this.config.lanes[laneIndex];
    return {
      x: lc.frontPos.x - lc.pushDirX * depth * this.config.stepX,
      y: lc.frontPos.y,
    };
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

  onBoardCount(): number {
    let n = 0;
    for (const t of this.tiles.values()) {
      if (t.state !== 'Removed') n++;
    }
    return n;
  }

  reserveCount(): number {
    let n = 0;
    for (const p of this.spawnerPools) n += p.length;
    return n;
  }

  remainingCount(): number {
    return this.onBoardCount() + this.reserveCount();
  }

  countRemainingByColor(): Record<FruitColor, number> {
    const counts = {} as Record<FruitColor, number>;
    for (const t of this.tiles.values()) {
      if (t.state !== 'Removed') {
        counts[t.color] = (counts[t.color] ?? 0) + 1;
      }
    }
    for (const p of this.spawnerPools) {
      for (const c of p) {
        counts[c] = (counts[c] ?? 0) + 1;
      }
    }
    return counts;
  }

  /** 返回直接接触道路外轮廓 (depth === 0) 且 Idle 的果蔬颜色集合 */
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

  /** 严格直接接触守卫：隔空或后排 (ring > 0) 绝不可被收集 */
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
   * 万能车异色收集后的严格 1:1 静默配平：
   * 1. 优先替换各入口箭头候选池最深处（尚未弹出）的富余色果蔬（肉眼零感知）；
   * 2. 若候选池无富余色，再从各通道最靠墙深处 (depth = visibleDepth-1 -> 0) 替换。
   */
  rebalanceForRainbowCollection(
    collectedColor: FruitColor,
    pureVehicleDemandByColor: Partial<Record<FruitColor, number>>
  ): boolean {
    const totalCounts = this.countRemainingByColor();
    const remainCollected = totalCounts[collectedColor] ?? 0;
    const demandCollected = pureVehicleDemandByColor[collectedColor] ?? 0;
    if (remainCollected >= demandCollected) return false;

    const excessColors = new Set<FruitColor>();
    for (const [cStr, cnt] of Object.entries(totalCounts)) {
      const c = cStr as FruitColor;
      const dem = pureVehicleDemandByColor[c] ?? 0;
      if (cnt > dem) excessColors.add(c);
    }
    if (excessColors.size === 0) return false;

    // 1) 优先在候选池尾部（最晚弹出）静默替换
    for (let li = this.spawnerPools.length - 1; li >= 0; li--) {
      const pool = this.spawnerPools[li];
      for (let pi = pool.length - 1; pi >= 0; pi--) {
        if (excessColors.has(pool[pi])) {
          pool[pi] = collectedColor;
          return true;
        }
      }
    }

    // 2) 其次在棋盘最靠墙后排替换
    const maxDepth = Math.max(0, ...this.config.lanes.map((l) => l.visibleDepth));
    for (const preferIdleOnly of [true, false]) {
      for (let d = maxDepth - 1; d >= 0; d--) {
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

  /** 排序道具：严格保持总果蔬与各色颗数不变，仅把当前场上可见果蔬按优先色聚拢到临路 depth=0 */
  sortFruitsForPriority(priorityColors: FruitColor[]): number {
    const occupied: { depth: number; lane: number; tile: TileModel }[] = [];
    const maxDepth = Math.max(0, ...this.config.lanes.map((l) => l.visibleDepth));
    // 按深度从小到大 (depth=0 临路优先) 收集所有已占用格位
    for (let d = 0; d < maxDepth; d++) {
      for (let li = 0; li < this.lanes.length; li++) {
        const t = this.getTileAt(d, li);
        if (t && t.state !== 'Removed') {
          t.state = 'Idle';
          t.lockToken = 0;
          occupied.push({ depth: d, lane: li, tile: t });
        }
      }
    }
    if (occupied.length <= 1) return 0;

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
    for (let idx = 0; idx < occupied.length; idx++) {
      const target = occupied[idx];
      const tile = sortedTiles[idx];
      if (tile.ring !== target.depth || tile.slot !== target.lane) movedCount++;
      this.lanes[target.lane][target.depth] = tile.id;
      tile.ring = target.depth;
      tile.slot = target.lane;
      tile.logicalPos = this.computeSlotPos(target.depth, target.lane);
      tile.targetSize = this.config.tileSize;
      tile.state = 'Idle';
      tile.lockToken = 0;
    }
    return movedCount;
  }

  moveTileLogical(id: TileId, toDepth: number, toLane: number, lockToken: AnimToken): void {
    const t = this.tiles.get(id);
    if (!t || t.state === 'Removed') return;
    if (this.lanes[t.slot]?.[t.ring] === id) {
      this.lanes[t.slot][t.ring] = null;
    }
    this.lanes[toLane][toDepth] = id;
    t.ring = toDepth;
    t.slot = toLane;
    t.logicalPos = this.computeSlotPos(toDepth, toLane);
    t.targetSize = this.config.tileSize;
    t.state = 'Moving';
    t.lockToken = lockToken;
  }

  /** 从指定通道入口候选池队头弹出 1 颗新果蔬并写入目标空位（初始状态 Moving，等动画完结解锁） */
  spawnFromPoolLogical(laneIndex: number, toDepth: number, lockToken: AnimToken): TileModel | null {
    const pool = this.spawnerPools[laneIndex];
    if (!pool || pool.length === 0) return null;
    const color = pool.shift()!;
    const id = this.nextTileId++;
    const tile: TileModel = {
      id,
      color,
      state: 'Moving',
      lockToken,
      ring: toDepth,
      slot: laneIndex,
      logicalPos: this.computeSlotPos(toDepth, laneIndex),
      targetSize: this.config.tileSize,
    };
    this.tiles.set(id, tile);
    this.lanes[laneIndex][toDepth] = id;
    return tile;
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

  serialize(): SerializedRectBoard {
    return {
      mode: 'rect',
      lanes: this.lanes.map((row) =>
        row.map((id) => {
          if (id === null) return null;
          const t = this.tiles.get(id);
          return t && t.state !== 'Removed' ? t.color : null;
        })
      ),
      spawnerPools: this.spawnerPools.map((p) => p.slice()),
    };
  }

  restore(data: SerializedBoardData): void {
    if (data.mode !== 'rect') return;
    this.reset(data.lanes, data.spawnerPools);
  }
}

/**
 * 矩形 / 折线模式严格“同行水平直线推进 + 墙边箭头入口按序弹出”补位策略：
 * - 已有果蔬移动与入口新果蔬生成严格分离（isSpawn=false vs isSpawn=true + 独立 spawnedEvents）；
 * - 绝不跨行斜滑，绝不改变已有方块颜色，遇 Moving 块不越层；
 * - 入口新弹出块附加微小延迟，视觉上清晰呈现“前排被收 -> 后排直线前推 -> 箭头亮起弹出新果蔬”。
 */
export class RectLaneRefillStrategy implements IBoardRefillStrategy {
  buildAndApplyPlan(
    boardBase: IBoardModel,
    lockGuard: AnimLockGuard,
    levelGen: number,
    timeoutSec: number
  ): RefillBuildResult | null {
    if (!(boardBase instanceof RectBoardModel)) return null;
    const board = boardBase;
    const L = board.laneCount;

    const plannedMoves: Array<{
      tileId: TileId;
      color: FruitColor;
      fromDepth: number;
      toDepth: number;
      laneIndex: number;
      fromPos: Vec2;
      toPos: Vec2;
      delaySec: number;
    }> = [];
    const plannedSpawns: Array<{
      laneIndex: number;
      toDepth: number;
      spawnerPos: Vec2;
      toPos: Vec2;
      delaySec: number;
    }> = [];

    for (let li = 0; li < L; li++) {
      const laneCfg = board.getLaneConfig(li)!;
      const D = laneCfg.visibleDepth;

      const work: (TileId | null)[] = [];
      const movable = new Set<TileId>();
      const origInfo = new Map<TileId, { depth: number; pos: Vec2; color: FruitColor }>();

      for (let d = 0; d < D; d++) {
        const t = board.getTileAt(d, li);
        if (t && t.state !== 'Removed') {
          work.push(t.id);
          if (t.state === 'Idle') {
            movable.add(t.id);
            origInfo.set(t.id, { depth: d, pos: { ...t.logicalPos }, color: t.color });
          }
        } else {
          work.push(null);
        }
      }

      // 阶段 A：同通道已有块水平直线向道路推进（depth 减小方向）
      let laneHadShift = false;
      for (let d = 0; d < D - 1; d++) {
        if (work[d] !== null) continue;
        for (let donor = d + 1; donor < D; donor++) {
          const tid = work[donor];
          if (tid === null) continue;
          if (!movable.has(tid)) break; // 遇到 Moving 不越层
          work[donor] = null;
          work[d] = tid;
          laneHadShift = true;
          break;
        }
      }

      let shiftOrder = 0;
      for (let d = 0; d < D; d++) {
        const tid = work[d];
        if (tid === null) continue;
        const orig = origInfo.get(tid);
        if (orig && orig.depth !== d) {
          plannedMoves.push({
            tileId: tid,
            color: orig.color,
            fromDepth: orig.depth,
            toDepth: d,
            laneIndex: li,
            fromPos: orig.pos,
            toPos: board.computeSlotPos(d, li),
            delaySec: Math.min(0.14, shiftOrder * 0.032),
          });
          shiftOrder++;
        }
      }

      // 阶段 B：若有入口箭头且候选池仍有储备，从墙边空位依次弹出新果蔬
      if (laneCfg.hasSpawner && board.getSpawnerRemaining(li) > 0) {
        let canSpawnCount = board.getSpawnerRemaining(li);
        // 找出连续尾部空位（确保不越过任何后排方块）
        let lastOccupied = -1;
        for (let d = D - 1; d >= 0; d--) {
          if (work[d] !== null) {
            lastOccupied = d;
            break;
          }
        }
        let spawnOrder = 0;
        for (let d = lastOccupied + 1; d < D && canSpawnCount > 0; d++) {
          plannedSpawns.push({
            laneIndex: li,
            toDepth: d,
            spawnerPos: { ...laneCfg.spawnerPos },
            toPos: board.computeSlotPos(d, li),
            delaySec: (laneHadShift ? 0.085 : 0.015) + spawnOrder * 0.05,
          });
          canSpawnCount--;
          spawnOrder++;
        }
      }
    }

    if (plannedMoves.length === 0 && plannedSpawns.length === 0) return null;

    // 先为移动和新生成分配 taskId，再统一开启 AnimLockGuard 屏障
    const moves: TileMoveStep[] = [];
    const spawnedEvents: RefillBuildResult['spawnedEvents'] = [];
    const tileIds: TileId[] = [];
    const taskIds: number[] = [];

    // 预生成新果蔬（先用临时 lockToken = 0，openGroup 后写正式 token）
    const createdSpawns: Array<{ tile: TileModel; sp: (typeof plannedSpawns)[number] }> = [];
    for (const sp of plannedSpawns) {
      const tile = board.spawnFromPoolLogical(sp.laneIndex, sp.toDepth, 0);
      if (tile) {
        createdSpawns.push({ tile, sp });
      }
    }

    for (const pm of plannedMoves) {
      const taskId = lockGuard.allocateTaskId();
      taskIds.push(taskId);
      tileIds.push(pm.tileId);
      moves.push({
        taskId,
        tileId: pm.tileId,
        color: pm.color,
        fromRing: pm.fromDepth,
        fromSlot: pm.laneIndex,
        toRing: pm.toDepth,
        toSlot: pm.laneIndex,
        fromPos: pm.fromPos,
        toPos: pm.toPos,
        fromSize: board.config.tileSize,
        toSize: board.config.tileSize,
        isSpawn: false,
        delaySec: pm.delaySec,
      });
    }

    for (const { tile, sp } of createdSpawns) {
      const taskId = lockGuard.allocateTaskId();
      taskIds.push(taskId);
      tileIds.push(tile.id);
      moves.push({
        taskId,
        tileId: tile.id,
        color: tile.color,
        fromRing: sp.toDepth + 1,
        fromSlot: sp.laneIndex,
        toRing: sp.toDepth,
        toSlot: sp.laneIndex,
        fromPos: sp.spawnerPos,
        toPos: sp.toPos,
        fromSize: board.config.tileSize * 0.45,
        toSize: board.config.tileSize,
        isSpawn: true,
        delaySec: sp.delaySec,
      });
      spawnedEvents.push({
        tileId: tile.id,
        laneIndex: sp.laneIndex,
        color: tile.color,
        spawnerPos: sp.spawnerPos,
        toPos: sp.toPos,
      });
    }

    const token = lockGuard.openGroup(levelGen, tileIds, taskIds, timeoutSec);
    if (token === 0) return null;

    for (const pm of plannedMoves) {
      board.moveTileLogical(pm.tileId, pm.toDepth, pm.laneIndex, token);
    }
    for (const { tile } of createdSpawns) {
      tile.lockToken = token;
      tile.state = 'Moving';
    }

    return { token, moves, spawnedEvents };
  }
}
