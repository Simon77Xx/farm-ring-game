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
 * 矩形三拐弯蛇形道路 + 立体高层不同色堆叠棋盘数据源：
 * - 每个格位 (laneIndex, depth) 维护一根竖向立体果蔬栈 `stacks[lane][depth]`（index 0=底层，栈顶=暴露可收集层），
 *   同一格位可竖向叠放不同颜色的果蔬；
 * - 只有直接紧贴道路外轮廓 (depth === 0) 格位的最顶层且 state === 'Idle' 的果蔬才可被收集；
 *   被压在下层的果蔬以及后排 (depth >= 1) 格位均不可隔空/隔层收集；
 * - 每次收走顶层 1 颗后：
 *   1) 若该格仍有下层果蔬，下层果蔬立即触发垂直下落动画（isVerticalDrop=true）露出新颜色；
 *   2) 若该格整摞清空，同一行后排高摞严格水平直线向道路推进（绝不跨行斜滑、不改已有色）；
 *   3) 靠外墙有三角箭头的通道在尾部空出后，从 spawnerPools 按序弹出新的一摞果蔬（独立 tileSpawned 事件）。
 */
export class RectBoardModel implements IBoardModel {
  readonly mode: BoardMode = 'rect';
  readonly config: RectBoardConfig;
  private tiles = new Map<TileId, TileModel>();
  /** stacks[laneIndex][depth] = TileId[]（0=最底层, length-1=最顶层露面果蔬） */
  private stacks: TileId[][][] = [];
  private spawnerPools: FruitColor[][] = [];
  /** 记录刚被收走顶层、尚有下层等待播放垂直重力下落动画的格位 */
  private pendingVerticalDrops = new Set<string>();
  private nextTileId = 1;
  private initialCount = 0;

  constructor(
    config: RectBoardConfig,
    initialStacks: FruitColor[][][],
    spawnerPools: FruitColor[][]
  ) {
    this.config = config;
    this.reset(initialStacks, spawnerPools);
  }

  reset(initialStacks: FruitColor[][][], spawnerPools: FruitColor[][]): void {
    this.tiles.clear();
    this.stacks = [];
    this.spawnerPools = [];
    this.pendingVerticalDrops.clear();
    this.nextTileId = 1;
    this.initialCount = 0;

    for (let li = 0; li < this.config.lanes.length; li++) {
      const laneCfg = this.config.lanes[li];
      const laneStacks: TileId[][] = [];
      for (let d = 0; d < laneCfg.visibleDepth; d++) {
        const colors = initialStacks[li]?.[d] ?? [];
        const stackIds: TileId[] = [];
        for (let z = 0; z < colors.length; z++) {
          const id = this.nextTileId++;
          this.tiles.set(id, {
            id,
            color: colors[z],
            state: 'Idle',
            lockToken: 0,
            ring: d,
            slot: li,
            stackLevel: z,
            logicalPos: this.computeStackPos(d, li, z),
            targetSize: this.config.tileSize,
          });
          stackIds.push(id);
          this.initialCount++;
        }
        laneStacks.push(stackIds);
      }
      this.stacks.push(laneStacks);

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

  getStackIds(depth: number, laneIndex: number): readonly TileId[] {
    return this.stacks[laneIndex]?.[depth] ?? [];
  }

  getStackHeight(depth: number, laneIndex: number): number {
    return this.stacks[laneIndex]?.[depth]?.length ?? 0;
  }

  getEffectCenter(): Vec2 {
    return {
      x: this.config.frameX + this.config.frameW / 2,
      y: this.config.frameY + this.config.frameH / 2,
    };
  }

  /** 平面格位地面中心坐标 */
  computeSlotPos(depth: number, laneIndex: number): Vec2 {
    const lc = this.config.lanes[laneIndex];
    return {
      x: lc.frontPos.x - lc.pushDirX * depth * this.config.stepX,
      y: lc.frontPos.y,
    };
  }

  /** 立体堆叠中第 z 层的 2.5D 屏幕坐标（每向上叠加 1 层，Y 上移 stackOffsetY） */
  computeStackPos(depth: number, laneIndex: number, stackLevel: number): Vec2 {
    const base = this.computeSlotPos(depth, laneIndex);
    return {
      x: base.x,
      y: base.y - stackLevel * this.config.stackOffsetY,
    };
  }

  /** 返回指定格位最顶层（唯一暴露可见面）的果蔬模型 */
  getTileAt(depth: number, laneIndex: number): TileModel | null {
    const st = this.stacks[laneIndex]?.[depth];
    if (!st || st.length === 0) return null;
    return this.tiles.get(st[st.length - 1]) ?? null;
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

  /** 仅统计直接接触道路前排 (depth === 0) 格位最顶层、Idle 且未冰冻的果蔬颜色 */
  innerRingIdleColors(): FruitColor[] {
    const set = new Set<FruitColor>();
    for (let li = 0; li < this.stacks.length; li++) {
      const t = this.getTileAt(0, li);
      if (t && t.state === 'Idle' && !(t.iceLayers && t.iceLayers > 0)) set.add(t.color);
    }
    return Array.from(set);
  }

  countInnerRingColor(color: VehicleColor): number {
    let cnt = 0;
    for (let li = 0; li < this.stacks.length; li++) {
      const t = this.getTileAt(0, li);
      if (t && t.state === 'Idle' && !(t.iceLayers && t.iceLayers > 0) && (color === 'rainbow' || t.color === color)) cnt++;
    }
    return cnt;
  }

  hasInnerRingColor(color: VehicleColor, includeMoving = false): boolean {
    for (let li = 0; li < this.stacks.length; li++) {
      const t = this.getTileAt(0, li);
      if (!t || t.state === 'Removed' || (t.iceLayers && t.iceLayers > 0)) continue;
      if (!includeMoving && t.state !== 'Idle') continue;
      if (color === 'rainbow' || t.color === color) return true;
    }
    return false;
  }

  /**
   * 严格直接接触 + 栈顶消除守卫：
   * - 必须 depth === 0 且为该格位最顶层 (stack[stack.length - 1]) 且 state === 'Idle' 且未冰冻；
   * - 被压在下方 (z < top) 或后排 (depth >= 1) 均不可被直接收集！
   * - 移除后若该格仍有下层果蔬，标记进入待垂直重力下落集合。
   */
  removeTile(id: TileId): TileModel | null {
    const t = this.tiles.get(id);
    if (!t || t.state !== 'Idle' || t.ring !== 0) return null;
    if (t.iceLayers && t.iceLayers > 0) return null;
    const st = this.stacks[t.slot]?.[0];
    if (!st || st.length === 0 || st[st.length - 1] !== id) return null;

    st.pop();
    t.state = 'Removed';
    t.lockToken = 0;

    if (st.length > 0) {
      this.pendingVerticalDrops.add(`${t.slot}:0`);
    }
    return t;
  }

  consumePendingVerticalDrops(): Array<{ laneIndex: number; depth: number }> {
    const out: Array<{ laneIndex: number; depth: number }> = [];
    for (const key of this.pendingVerticalDrops) {
      const [lStr, dStr] = key.split(':');
      out.push({ laneIndex: Number(lStr), depth: Number(dStr) });
    }
    this.pendingVerticalDrops.clear();
    return out;
  }

  /**
   * 万能车异色收集后的严格 1:1 静默配平：
   * 1. 优先替换各入口箭头候选池尾部（尚未弹出）；
   * 2. 其次替换场上最深处/最底层的隐藏果蔬（玩家尚未看到顶面！）；
   * 3. 最后才回退到可见顶层。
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

    // 1) 优先替换候选池尾部
    for (let li = this.spawnerPools.length - 1; li >= 0; li--) {
      const pool = this.spawnerPools[li];
      for (let pi = pool.length - 1; pi >= 0; pi--) {
        if (excessColors.has(pool[pi])) {
          pool[pi] = collectedColor;
          return true;
        }
      }
    }

    // 2) 其次替换被压在下方（非顶层）的隐藏果蔬，完全无突兀感
    for (let li = this.stacks.length - 1; li >= 0; li--) {
      for (let d = this.stacks[li].length - 1; d >= 0; d--) {
        const st = this.stacks[li][d];
        for (let z = 0; z < st.length - 1; z++) {
          const t = this.tiles.get(st[z]);
          if (t && t.state !== 'Removed' && excessColors.has(t.color)) {
            t.color = collectedColor;
            return true;
          }
        }
      }
    }

    // 3) 最后替换最深格顶层
    for (let li = this.stacks.length - 1; li >= 0; li--) {
      for (let d = this.stacks[li].length - 1; d >= 0; d--) {
        const t = this.getTileAt(d, li);
        if (t && t.state !== 'Removed' && excessColors.has(t.color)) {
          t.color = collectedColor;
          return true;
        }
      }
    }
    return false;
  }

  /**
   * 排序道具：严格保持场上各色数量与每格叠高结构不变，
   * 优先将急需颜色放到临路前排 (depth = 0) 的栈顶位置！
   */
  sortFruitsForPriority(priorityColors: FruitColor[]): number {
    this.pendingVerticalDrops.clear();
    const slotsOrdered: Array<{ lane: number; depth: number; z: number; tile: TileModel }> = [];
    // 按优先级遍历格位：先所有 depth=0 的栈顶 -> 再后排栈顶 -> 再各格被压下层
    const maxDepth = Math.max(0, ...this.config.lanes.map((l) => l.visibleDepth));
    for (let d = 0; d < maxDepth; d++) {
      for (let li = 0; li < this.stacks.length; li++) {
        const st = this.stacks[li][d];
        if (!st || st.length === 0) continue;
        const topTile = this.tiles.get(st[st.length - 1]);
        if (topTile && topTile.state !== 'Removed' && !topTile.keyId && !(topTile.iceLayers && topTile.iceLayers > 0)) {
          topTile.state = 'Idle';
          topTile.lockToken = 0;
          slotsOrdered.push({ lane: li, depth: d, z: st.length - 1, tile: topTile });
        }
      }
    }
    for (let d = 0; d < maxDepth; d++) {
      for (let li = 0; li < this.stacks.length; li++) {
        const st = this.stacks[li][d];
        if (!st || st.length <= 1) continue;
        for (let z = st.length - 2; z >= 0; z--) {
          const tile = this.tiles.get(st[z]);
          if (tile && tile.state !== 'Removed' && !tile.keyId && !(tile.iceLayers && tile.iceLayers > 0)) {
            tile.state = 'Idle';
            tile.lockToken = 0;
            slotsOrdered.push({ lane: li, depth: d, z, tile });
          }
        }
      }
    }
    if (slotsOrdered.length <= 1) return 0;

    const prioRank = new Map<FruitColor, number>();
    priorityColors.forEach((c, idx) => {
      if (!prioRank.has(c)) prioRank.set(c, idx);
    });

    const sortedTiles = slotsOrdered.map((s) => s.tile);
    sortedTiles.sort((a, b) => {
      const ra = prioRank.get(a.color) ?? 999;
      const rb = prioRank.get(b.color) ?? 999;
      if (ra !== rb) return ra - rb;
      if (a.color !== b.color) return a.color.localeCompare(b.color);
      return a.id - b.id;
    });

    let movedCount = 0;
    for (let i = 0; i < slotsOrdered.length; i++) {
      const target = slotsOrdered[i];
      const tile = sortedTiles[i];
      if (tile.slot !== target.lane || tile.ring !== target.depth || tile.stackLevel !== target.z) {
        movedCount++;
      }
      this.stacks[target.lane][target.depth][target.z] = tile.id;
      tile.slot = target.lane;
      tile.ring = target.depth;
      tile.stackLevel = target.z;
      tile.logicalPos = this.computeStackPos(target.depth, target.lane, target.z);
      tile.targetSize = this.config.tileSize;
      tile.state = 'Idle';
      tile.lockToken = 0;
    }
    return movedCount;
  }

  applyMechanics(
    cfg: { iceCount?: number; keyCount?: number },
    allowedKeyColors: FruitColor[],
    rng: () => number
  ): Array<{ keyId: number; tileId: TileId; color: FruitColor }> {
    const allowedSet = new Set(allowedKeyColors);
    const assignedKeys: Array<{ keyId: number; tileId: TileId; color: FruitColor }> = [];
    const frontLanes: number[] = [];
    for (let li = 0; li < this.stacks.length; li++) {
      const t = this.getTileAt(0, li);
      if (t && t.state === 'Idle') frontLanes.push(li);
    }

    // 1) 分散放置冰冻果蔬（确保每行至少保留未冰冻格位，防止死锁）
    const iceWant = Math.min(cfg.iceCount ?? 0, Math.floor(frontLanes.length / 2));
    if (iceWant > 0) {
      const shuffled = frontLanes.slice();
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      const frozenRows = new Map<number, number>();
      let frozen = 0;
      for (const li of shuffled) {
        if (frozen >= iceWant) break;
        const row = this.config.lanes[li].row;
        if ((frozenRows.get(row) ?? 0) >= 2) continue;
        const t = this.getTileAt(0, li);
        if (!t || t.keyId) continue;
        t.iceLayers = 1;
        frozenRows.set(row, (frozenRows.get(row) ?? 0) + 1);
        frozen++;
      }
    }

    // 2) 放置钥匙果（优先放在未冰冻且 colors 在 allowedKeyColors 内的前排栈顶）
    const keyWant = cfg.keyCount ?? 0;
    if (keyWant > 0) {
      const preferred: TileModel[] = [];
      const fallback: TileModel[] = [];
      for (const li of frontLanes) {
        const t = this.getTileAt(0, li);
        if (!t || t.keyId || (t.iceLayers && t.iceLayers > 0)) continue;
        if (allowedSet.has(t.color)) preferred.push(t);
        else fallback.push(t);
      }
      const pool = [...preferred, ...fallback];
      for (let k = 1; k <= keyWant && pool.length > 0; k++) {
        const tile = pool.shift()!;
        tile.keyId = k;
        assignedKeys.push({ keyId: k, tileId: tile.id, color: tile.color });
      }
    }
    return assignedKeys;
  }

  thawAdjacentTiles(
    depth: number,
    laneIndex: number
  ): Array<{ tileId: TileId; pos: Vec2; color: FruitColor }> {
    if (depth !== 0) return [];
    const curLane = this.config.lanes[laneIndex];
    if (!curLane) return [];
    const thawed: Array<{ tileId: TileId; pos: Vec2; color: FruitColor }> = [];
    for (let li = 0; li < this.config.lanes.length; li++) {
      if (li === laneIndex) continue;
      const other = this.config.lanes[li];
      const sameCorridorNearRow =
        other.roadCorridorIndex === curLane.roadCorridorIndex && Math.abs(other.row - curLane.row) <= 1;
      const sameRowAdjacent = other.row === curLane.row && Math.abs(li - laneIndex) <= 1;
      if (!sameCorridorNearRow && !sameRowAdjacent) continue;

      const t = this.getTileAt(0, li);
      if (!t || t.state === 'Removed' || !t.iceLayers || t.iceLayers <= 0) continue;
      t.iceLayers -= 1;
      if (t.iceLayers <= 0) {
        delete t.iceLayers;
        thawed.push({ tileId: t.id, pos: { ...t.logicalPos }, color: t.color });
      }
    }
    return thawed;
  }

  /** 将某格整摞果蔬水平直线平移到同通道的另一深度 */
  moveStackLogical(laneIndex: number, fromDepth: number, toDepth: number, lockToken: AnimToken): void {
    const src = this.stacks[laneIndex][fromDepth];
    this.stacks[laneIndex][toDepth] = src;
    this.stacks[laneIndex][fromDepth] = [];
    for (let z = 0; z < src.length; z++) {
      const t = this.tiles.get(src[z]);
      if (!t || t.state === 'Removed') continue;
      t.ring = toDepth;
      t.slot = laneIndex;
      t.stackLevel = z;
      t.logicalPos = this.computeStackPos(toDepth, laneIndex, z);
      t.state = 'Moving';
      t.lockToken = lockToken;
    }
  }

  /** 将指定格位内全部剩余果蔬标记为垂直下落锁定态 */
  lockStackForVerticalDrop(laneIndex: number, depth: number, lockToken: AnimToken): TileModel[] {
    const st = this.stacks[laneIndex]?.[depth] ?? [];
    const list: TileModel[] = [];
    for (let z = 0; z < st.length; z++) {
      const t = this.tiles.get(st[z]);
      if (!t || t.state === 'Removed') continue;
      t.stackLevel = z;
      t.logicalPos = this.computeStackPos(depth, laneIndex, z);
      t.state = 'Moving';
      t.lockToken = lockToken;
      list.push(t);
    }
    return list;
  }

  /** 从指定通道入口候选池弹出新的一摞（最多 spawnStackHeight 层不同色果蔬）填入空位 */
  spawnStackFromPoolLogical(laneIndex: number, toDepth: number, lockToken: AnimToken): TileModel[] {
    const pool = this.spawnerPools[laneIndex];
    if (!pool || pool.length === 0) return [];
    const count = Math.min(this.config.spawnStackHeight, pool.length);
    const spawned: TileModel[] = [];
    const ids: TileId[] = [];

    for (let z = 0; z < count; z++) {
      const color = pool.shift()!;
      const id = this.nextTileId++;
      const tile: TileModel = {
        id,
        color,
        state: 'Moving',
        lockToken,
        ring: toDepth,
        slot: laneIndex,
        stackLevel: z,
        logicalPos: this.computeStackPos(toDepth, laneIndex, z),
        targetSize: this.config.tileSize,
      };
      this.tiles.set(id, tile);
      ids.push(id);
      spawned.push(tile);
    }
    this.stacks[laneIndex][toDepth] = ids;
    return spawned;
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
      stacks: this.stacks.map((lane) =>
        lane.map((st) =>
          st
            .map((id) => this.tiles.get(id))
            .filter((t): t is TileModel => Boolean(t && t.state !== 'Removed'))
            .map((t) => t.color)
        )
      ),
      spawnerPools: this.spawnerPools.map((p) => p.slice()),
    };
  }

  restore(data: SerializedBoardData): void {
    if (data.mode !== 'rect') return;
    this.reset(data.stacks, data.spawnerPools);
  }
}

/**
 * 矩形三拐弯多层堆叠补位策略：
 * 1. 【垂直重力下落】：顶层被收走且同格仍有下层不同色果蔬 -> 立即播放垂直重力下落动画，
 *    将新露出的下层果蔬锁定直至落定后解锁可收；
 * 2. 【水平直线推进】：某格整摞清空后 -> 同行后排整摞严格水平直线向道路推进（绝不跨行斜滑）；
 * 3. 【入口箭头按序弹出】：靠外墙有三角箭头的通道空出尾格且储备非空 -> 亮金光弹出新的一摞不同色果蔬。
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

    const moves: TileMoveStep[] = [];
    const spawnedEvents: RefillBuildResult['spawnedEvents'] = [];
    const tileIds: TileId[] = [];
    const taskIds: number[] = [];

    // 预扫描需要垂直下落的格位
    const drops = board.consumePendingVerticalDrops();
    const dropSpecs: Array<{ laneIndex: number; depth: number; tiles: TileModel[] }> = [];
    for (const dr of drops) {
      const ids = board.getStackIds(dr.depth, dr.laneIndex);
      if (ids.length === 0) continue;
      const allIdle = ids.every((id) => board.getTileById(id)?.state === 'Idle');
      if (!allIdle) continue;
      const tiles = ids
        .map((id) => board.getTileById(id))
        .filter((t): t is TileModel => Boolean(t && t.state !== 'Removed'));
      if (tiles.length > 0) {
        dropSpecs.push({ laneIndex: dr.laneIndex, depth: dr.depth, tiles });
      }
    }

    // 预扫描需要整摞水平平移与入口弹出的通道
    const stackShifts: Array<{ laneIndex: number; fromDepth: number; toDepth: number; tiles: TileModel[] }> = [];
    const stackSpawns: Array<{ laneIndex: number; toDepth: number; spawnerPos: Vec2; delaySec: number }> = [];

    for (let li = 0; li < L; li++) {
      const laneCfg = board.getLaneConfig(li)!;
      const D = laneCfg.visibleDepth;
      const workOccupied: (number | null)[] = []; // 记录原始 depth（null 表示空）
      let blockedByMoving = false;

      for (let d = 0; d < D; d++) {
        const ids = board.getStackIds(d, li);
        if (ids.length === 0) {
          workOccupied.push(null);
        } else {
          const isIdle = ids.every((id) => board.getTileById(id)?.state === 'Idle');
          if (!isIdle) blockedByMoving = true;
          workOccupied.push(d);
        }
      }
      if (blockedByMoving) continue;

      let laneShifted = false;
      for (let d = 0; d < D - 1; d++) {
        if (workOccupied[d] !== null) continue;
        for (let donor = d + 1; donor < D; donor++) {
          if (workOccupied[donor] === null) continue;
          const origDepth = workOccupied[donor]!;
          workOccupied[donor] = null;
          workOccupied[d] = origDepth;
          laneShifted = true;
          const ids = board.getStackIds(origDepth, li);
          const tiles = ids
            .map((id) => board.getTileById(id))
            .filter((t): t is TileModel => Boolean(t && t.state !== 'Removed'));
          stackShifts.push({ laneIndex: li, fromDepth: origDepth, toDepth: d, tiles });
          break;
        }
      }

      // 若该通道靠外墙配有箭头且储备非空，向尾端连续空位弹出新摞
      if (laneCfg.hasSpawner && board.getSpawnerRemaining(li) > 0) {
        let lastOcc = -1;
        for (let d = D - 1; d >= 0; d--) {
          if (workOccupied[d] !== null) {
            lastOcc = d;
            break;
          }
        }
        let remain = board.getSpawnerRemaining(li);
        let spIdx = 0;
        for (let d = lastOcc + 1; d < D && remain > 0; d++) {
          stackSpawns.push({
            laneIndex: li,
            toDepth: d,
            spawnerPos: { ...laneCfg.spawnerPos },
            delaySec: (laneShifted ? 0.08 : 0.015) + spIdx * 0.05,
          });
          remain = Math.max(0, remain - board.config.spawnStackHeight);
          spIdx++;
        }
      }
    }

    if (dropSpecs.length === 0 && stackShifts.length === 0 && stackSpawns.length === 0) {
      return null;
    }

    // 1) 记录垂直重力下落步骤（上方果蔬向下坠落 1 个叠高步距并弹性落定）
    const dropPx = board.config.stackOffsetY + 7;
    for (const ds of dropSpecs) {
      for (const t of ds.tiles) {
        const taskId = lockGuard.allocateTaskId();
        taskIds.push(taskId);
        tileIds.push(t.id);
        const toPos = board.computeStackPos(ds.depth, ds.laneIndex, t.stackLevel);
        moves.push({
          taskId,
          tileId: t.id,
          color: t.color,
          fromRing: ds.depth,
          fromSlot: ds.laneIndex,
          toRing: ds.depth,
          toSlot: ds.laneIndex,
          fromPos: { x: toPos.x, y: toPos.y - dropPx },
          toPos,
          fromSize: board.config.tileSize,
          toSize: board.config.tileSize,
          isVerticalDrop: true,
          delaySec: 0,
        });
      }
    }

    // 2) 记录并立即执行整摞水平直线推进（先安全把后排已有整摞移走，腾出墙边空位再执行入口弹出！）
    for (const sh of stackShifts) {
      for (const t of sh.tiles) {
        const taskId = lockGuard.allocateTaskId();
        taskIds.push(taskId);
        tileIds.push(t.id);
        moves.push({
          taskId,
          tileId: t.id,
          color: t.color,
          fromRing: sh.fromDepth,
          fromSlot: sh.laneIndex,
          toRing: sh.toDepth,
          toSlot: sh.laneIndex,
          fromPos: { ...t.logicalPos },
          toPos: board.computeStackPos(sh.toDepth, sh.laneIndex, t.stackLevel),
          fromSize: board.config.tileSize,
          toSize: board.config.tileSize,
          isSpawn: false,
          delaySec: 0,
        });
      }
      board.moveStackLogical(sh.laneIndex, sh.fromDepth, sh.toDepth, 0);
    }

    // 3) 后排已全部腾空后再向墙边空位生成入口新摞（先临时 token=0，openGroup 后统一赋正式 token）
    const createdSpawns: Array<{ sp: (typeof stackSpawns)[number]; tiles: TileModel[] }> = [];
    for (const sp of stackSpawns) {
      const tiles = board.spawnStackFromPoolLogical(sp.laneIndex, sp.toDepth, 0);
      if (tiles.length > 0) createdSpawns.push({ sp, tiles });
    }
    for (const { sp, tiles } of createdSpawns) {
      for (let z = 0; z < tiles.length; z++) {
        const t = tiles[z];
        const taskId = lockGuard.allocateTaskId();
        taskIds.push(taskId);
        tileIds.push(t.id);
        const toPos = board.computeStackPos(sp.toDepth, sp.laneIndex, z);
        moves.push({
          taskId,
          tileId: t.id,
          color: t.color,
          fromRing: sp.toDepth + 1,
          fromSlot: sp.laneIndex,
          toRing: sp.toDepth,
          toSlot: sp.laneIndex,
          fromPos: { x: sp.spawnerPos.x, y: sp.spawnerPos.y - z * board.config.stackOffsetY },
          toPos,
          fromSize: board.config.tileSize * 0.48,
          toSize: board.config.tileSize,
          isSpawn: true,
          delaySec: sp.delaySec + z * 0.025,
        });
      }
      const topT = tiles[tiles.length - 1];
      spawnedEvents.push({
        tileId: topT.id,
        laneIndex: sp.laneIndex,
        color: topT.color,
        spawnerPos: sp.spawnerPos,
        toPos: topT.logicalPos,
      });
    }

    const token = lockGuard.openGroup(levelGen, tileIds, taskIds, timeoutSec);
    if (token === 0) return null;

    for (const ds of dropSpecs) {
      board.lockStackForVerticalDrop(ds.laneIndex, ds.depth, token);
    }
    for (const sh of stackShifts) {
      for (const t of sh.tiles) {
        t.lockToken = token;
        t.state = 'Moving';
      }
    }
    for (const { tiles } of createdSpawns) {
      for (const t of tiles) {
        t.lockToken = token;
        t.state = 'Moving';
      }
    }

    return { token, moves, spawnedEvents };
  }
}
