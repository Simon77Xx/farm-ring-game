import type { AnimLockGuard } from './AnimLockGuard';
import type {
  AnimToken,
  CircularBoardConfig,
  FruitColor,
  TileId,
  TileModel,
  TileMoveStep,
  Vec2,
} from './types';

export interface IRefillStrategy {
  /** 计算本轮补位计划，并在逻辑层立即落位并加 Moving 锁 */
  buildAndApplyPlan(
    board: BoardModel,
    lockGuard: AnimLockGuard,
    levelGen: number,
    timeoutSec: number
  ): { token: AnimToken; moves: TileMoveStep[] } | null;
}

/**
 * 多层同心环 / Ω 马蹄形开口环棋盘唯一数据源：
 * - 支持全圆环与马蹄形开口环（通过 arcStartDeg / arcSpanDeg 配置）；
 * - 维护 rings[ringIdx][slotIdx] -> TileId | null 与精确极坐标计算；
 * - 提供“排序”道具的保总量聚类重排与“VIP消除”的同色抽取能力。
 */
export class BoardModel {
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

  remainingCount(): number {
    let n = 0;
    for (const t of this.tiles.values()) {
      if (t.state !== 'Removed') n++;
    }
    return n;
  }

  /** 分色统计当前场上未移除的所有果蔬 */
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

  countInnerRingColor(color: FruitColor): number {
    const row = this.rings[0];
    if (!row) return 0;
    let cnt = 0;
    for (let i = 0; i < row.length; i++) {
      const t = this.getTileAt(0, i);
      if (t && t.state === 'Idle' && t.color === color) cnt++;
    }
    return cnt;
  }

  hasInnerRingColor(color: FruitColor, includeMoving = false): boolean {
    const row = this.rings[0];
    if (!row) return false;
    for (let i = 0; i < row.length; i++) {
      const t = this.getTileAt(0, i);
      if (!t || t.state === 'Removed') continue;
      if (!includeMoving && t.state !== 'Idle') continue;
      if (t.color === color) return true;
    }
    return false;
  }

  removeTile(id: TileId): TileModel | null {
    const t = this.tiles.get(id);
    if (!t || t.state !== 'Idle') return null;
    t.state = 'Removed';
    t.lockToken = 0;
    if (this.rings[t.ring]?.[t.slot] === id) {
      this.rings[t.ring][t.slot] = null;
    }
    return t;
  }

  /**
   * 供 VIP 消除道具使用：按由内向外（优先最内圈或由外而内？从最内圈暴露处或外圈同步抽取指定数量同色果蔬），
   * 严格保持“剩余果蔬 === 剩余车辆总容量”的 1:1 守恒关系。
   */
  extractMatchingFruitsAnywhere(color: FruitColor, count: number): TileModel[] {
    const removed: TileModel[] = [];
    if (count <= 0) return removed;
    const K = this.rings.length;
    const N = this.config.tilesPerRing;
    // 先取内圈匹配项，不足时继续往外圈逐层提取，保证吸完立即流畅补位
    for (let k = 0; k < K && removed.length < count; k++) {
      for (let i = 0; i < N && removed.length < count; i++) {
        const t = this.getTileAt(k, i);
        if (!t || t.state === 'Removed' || t.color !== color) continue;
        t.state = 'Removed';
        t.lockToken = 0;
        this.rings[k][i] = null;
        removed.push(t);
      }
    }
    return removed;
  }

  /**
   * 排序道具核心算法（严格守恒：不增删任何一颗果蔬、不改变任何颜色总数量）：
   * - 按 priorityColors 优先级对所有现存果蔬颜色排序成簇；
   * - 自内圈 (ring=0) 向外圈 (ring=K-1) 填回当前已有果蔬占用的物理槽位，
   *   使候车槽/可出库车辆所需的同色果蔬立即聚集到最内圈触发连收！
   */
  sortFruitsForPriority(priorityColors: FruitColor[]): number {
    const occupiedSlots: { ring: number; slot: number; tile: TileModel }[] = [];
    const K = this.rings.length;
    const N = this.config.tilesPerRing;
    for (let k = 0; k < K; k++) {
      for (let i = 0; i < N; i++) {
        const t = this.getTileAt(k, i);
        if (t && t.state !== 'Removed') {
          // 若此前处于 Moving 瞬态，先归拢解锁以保持逻辑整洁一致
          t.state = 'Idle';
          t.lockToken = 0;
          occupiedSlots.push({ ring: k, slot: i, tile: t });
        }
      }
    }
    if (occupiedSlots.length <= 1) return 0;

    // 统计各色现存实体并按优先级排序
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
}

/**
 * 严格“近圈优先”补位策略：
 * - 自内向外 (k = 0 .. K-2) 扫描空位，优先从紧邻外圈 k+1 抽取；
 * - 闭合环使用圆周角距，马蹄开口环使用线性下标角距（绝不跨底部开口硬跳）；
 * - 仅当整层紧邻外圈耗尽后，才依次向更外层跨越。
 */
export class RingNearFirstRefillStrategy implements IRefillStrategy {
  buildAndApplyPlan(
    board: BoardModel,
    lockGuard: AnimLockGuard,
    levelGen: number,
    timeoutSec: number
  ): { token: AnimToken; moves: TileMoveStep[] } | null {
    const K = board.ringCount;
    const N = board.config.tilesPerRing;
    if (K <= 1) return null;

    const pendingMoves: Omit<TileMoveStep, 'taskId'>[] = [];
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

    const openArc = board.isOpenArc;
    const findBestDonorInRing = (donorRing: number, targetSlot: number): number => {
      if (openArc) {
        for (let d = 0; d < N; d++) {
          const candidates = d === 0 ? [targetSlot] : [targetSlot + d, targetSlot - d];
          for (const s of candidates) {
            if (s < 0 || s >= N) continue;
            const tid = work[donorRing][s];
            if (tid !== null && movableIds.has(tid)) return s;
          }
        }
        return -1;
      }

      for (let d = 0; d <= Math.floor(N / 2); d++) {
        const candidates = d === 0 ? [targetSlot] : [(targetSlot + d) % N, (targetSlot - d + N) % N];
        for (const s of candidates) {
          const tid = work[donorRing][s];
          if (tid !== null && movableIds.has(tid)) return s;
        }
      }
      return -1;
    };

    let anyMoved = false;
    for (let k = 0; k < K - 1; k++) {
      for (let slot = 0; slot < N; slot++) {
        if (work[k][slot] !== null) continue;
        for (let donorRing = k + 1; donorRing < K; donorRing++) {
          const donorSlot = findBestDonorInRing(donorRing, slot);
          if (donorSlot >= 0) {
            const tid = work[donorRing][donorSlot]!;
            work[donorRing][donorSlot] = null;
            work[k][slot] = tid;
            anyMoved = true;
            break;
          }
        }
      }
    }

    if (!anyMoved) return null;

    for (let k = 0; k < K; k++) {
      for (let i = 0; i < N; i++) {
        const tid = work[k][i];
        if (tid === null) continue;
        const orig = originSnapshot.get(tid);
        if (!orig) continue;
        if (orig.ring !== k || orig.slot !== i) {
          pendingMoves.push({
            tileId: tid,
            color: orig.color,
            fromRing: orig.ring,
            fromSlot: orig.slot,
            toRing: k,
            toSlot: i,
            fromPos: orig.pos,
            toPos: board.computeSlotPos(k, i),
            fromSize: orig.size,
            toSize: board.getRingTileSize(k),
          });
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

    return { token, moves };
  }
}
