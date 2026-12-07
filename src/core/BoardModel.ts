import type { AnimLockGuard } from './AnimLockGuard';
import type {
  AnimToken,
  CircularBoardConfig,
  FruitColor,
  TileId,
  TileModel,
  TileMoveStep,
  Vec2,
  VehicleColor,
} from './types';

export interface IRefillStrategy {
  buildAndApplyPlan(
    board: BoardModel,
    lockGuard: AnimLockGuard,
    levelGen: number,
    timeoutSec: number
  ): { token: AnimToken; moves: TileMoveStep[] } | null;
}

/**
 * 多层同心环 / Ω 马蹄形开口环棋盘唯一数据源：
 * - 严格内圈铁律：只允许消除第 0 圈（最内圈）且状态为 Idle 的果蔬；
 * - 支持排序聚类与万能车外圈 1:1 色差静态配平。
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

  /**
   * 严格最内圈消除守卫：
   * 绝不允许隔空消除第 1~K-1 圈外圈果蔬，必须是 ring === 0 && Idle 才可消！
   */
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

  /**
   * 万能车吸收异色果蔬后在外圈执行严格 1:1 供需配平：
   * - 当刚从第 0 圈吸走 1 颗 `collectedColor` 导致 `boardCount[collectedColor] < pureVehicleDemand[collectedColor]` 时，
   *   从最外圈 (ring = K-1 -> 0) 找到 1 颗当前处于富余状态 (`boardCount[e] > pureVehicleDemand[e]`) 的果蔬，
   *   将其颜色静默替换为 `collectedColor`，确保任意时刻每种纯色均满足 Fruits[c] >= PureDemand[c]！
   */
  rebalanceForRainbowCollection(
    collectedColor: FruitColor,
    pureVehicleDemandByColor: Partial<Record<FruitColor, number>>
  ): boolean {
    const boardCounts = this.countRemainingByColor();
    const remainCollected = boardCounts[collectedColor] ?? 0;
    const demandCollected = pureVehicleDemandByColor[collectedColor] ?? 0;
    if (remainCollected >= demandCollected) {
      return false; // collectedColor 本身就在富余额度内，无需替换
    }

    // 找出所有当前在棋盘上处于富余状态的颜色集合
    const excessColors = new Set<FruitColor>();
    for (const [cStr, cnt] of Object.entries(boardCounts)) {
      const c = cStr as FruitColor;
      const dem = pureVehicleDemandByColor[c] ?? 0;
      if (cnt > dem) excessColors.add(c);
    }
    if (excessColors.size === 0) return false;

    const K = this.rings.length;
    const N = this.config.tilesPerRing;
    // 优先在最外圈未暴露处（先 Idle，若无再含 Moving）替换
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
}

/**
 * 严格“近圈逐层耗尽优先”补位策略：
 * - 自内向外 (k = 0 .. K-2) 扫描空位，优先从紧邻外圈 donorRing = k + 1 查找 Idle 果蔬；
 * - 【关键防越层铁律】：只要紧邻外圈 donorRing 仍有任何残留果蔬（包括尚在 Moving 锁定中的果蔬），
 *   绝不允许跳过 donorRing 去更外层 donorRing + 1 抓果，必须等待整层耗尽后才逐层向内递补！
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
          // 若当前外层还有 Moving 中的果蔬未落定，严格禁止越层去更外圈抓取！
          const ringHasAnyRemaining = work[donorRing].some((id) => id !== null);
          if (ringHasAnyRemaining) {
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
