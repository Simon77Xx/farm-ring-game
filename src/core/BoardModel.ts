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
  outerPools: FruitColor[][];
}

export interface SerializedRectBoard {
  mode: 'rect';
  stacks: FruitColor[][][];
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
 * 统一棋盘抽象接口（圆形同心环 & 矩形三拐弯多层堆叠双模式共享下区调度与道具）：
 * - ring === 0 恒表示“直接与道路外轮廓相邻、唯一允许收集的前排接触层”；
 * - slot 在圆形中表示角槽索引，在矩形中表示通道 laneIndex；
 * - remainingCount() 恒等于场上可见果蔬总数 + 全部待续补储备果蔬总数。
 */
export interface IBoardModel {
  readonly mode: BoardMode;
  readonly totalInitialTiles: number;
  getTileAt(depthOrRing: number, slotOrLane: number): TileModel | null;
  getTileById(id: TileId): TileModel | null;
  allActiveTiles(): TileModel[];
  onBoardCount(): number;
  reserveCount(): number;
  remainingCount(): number;
  countRemainingByColor(): Record<FruitColor, number>;
  innerRingIdleColors(): FruitColor[];
  countInnerRingColor(color: VehicleColor): number;
  hasInnerRingColor(color: VehicleColor, includeMoving?: boolean): boolean;
  removeTile(id: TileId): TileModel | null;
  rebalanceForRainbowCollection(
    collectedColor: FruitColor,
    pureVehicleDemandByColor: Partial<Record<FruitColor, number>>
  ): boolean;
  sortFruitsForPriority(priorityColors: FruitColor[]): number;
  applyMechanics(
    cfg: { iceCount?: number; keyCount?: number },
    allowedKeyColors: FruitColor[],
    rng: () => number
  ): Array<{ keyId: number; tileId: TileId; color: FruitColor }>;
  thawAdjacentTiles(
    ringOrDepth: number,
    slotOrLane: number
  ): Array<{ tileId: TileId; pos: Vec2; color: FruitColor }>;
  unlockTiles(tileIds: TileId[], token: AnimToken): void;
  serialize(): SerializedBoardData;
  restore(data: SerializedBoardData): void;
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

export type IRefillStrategy = IBoardRefillStrategy;

/**
 * 圆形同心环 / Ω 马蹄环棋盘数据源：
 * - 支持最外圈径向储备队列 `outerPools[slot]`，配合满格停车场实现“外圈源源续补直至果蔬总数 === 车辆总运力”；
 * - 严格最内圈铁律：仅允许消除 ring === 0 && state === 'Idle'；
 * - 严格同角径向直线下落：绝不发生跨角位侧滑。
 */
export class BoardModel implements IBoardModel {
  readonly mode: BoardMode = 'circular';
  readonly config: CircularBoardConfig;
  private tiles = new Map<TileId, TileModel>();
  private rings: (TileId | null)[][] = [];
  private outerPools: FruitColor[][] = [];
  private nextTileId = 1;
  private initialCount = 0;

  constructor(
    config: CircularBoardConfig,
    initialRings: (FruitColor | null)[][],
    outerPools?: FruitColor[][]
  ) {
    this.config = config;
    this.reset(initialRings, outerPools);
  }

  get isOpenArc(): boolean {
    return (
      typeof this.config.arcStartDeg === 'number' &&
      typeof this.config.arcSpanDeg === 'number' &&
      this.config.arcSpanDeg > 0 &&
      this.config.arcSpanDeg < 359
    );
  }

  reset(initialRings: (FruitColor | null)[][], outerPools?: FruitColor[][]): void {
    this.tiles.clear();
    this.rings = [];
    this.outerPools = [];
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
        this.tiles.set(id, {
          id,
          color,
          state: 'Idle',
          lockToken: 0,
          ring: k,
          slot: i,
          stackLevel: 0,
          logicalPos: this.computeSlotPos(k, i),
          targetSize: this.getRingTileSize(k),
        });
        row.push(id);
        this.initialCount++;
      }
      this.rings.push(row);
    }

    for (let i = 0; i < this.config.tilesPerRing; i++) {
      const pool = (outerPools?.[i] ?? []).slice();
      this.outerPools.push(pool);
      this.initialCount += pool.length;
    }
  }

  get ringCount(): number {
    return this.rings.length;
  }

  get totalInitialTiles(): number {
    return this.initialCount;
  }

  getOuterPoolRemaining(slot: number): number {
    return this.outerPools[slot]?.length ?? 0;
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

  /** 外圈续补果蔬的径向出生点（沿同一射线位于最外圈外侧） */
  computeOuterSpawnPos(slot: number): Vec2 {
    const outerR =
      (this.config.ringRadii[this.config.ringRadii.length - 1] ?? 240) +
      (this.config.ringTileSizes[this.config.ringTileSizes.length - 1] ?? 30) * 1.1;
    const ang = this.computeSlotAngleRad(slot);
    return {
      x: this.config.centerX + outerR * Math.cos(ang),
      y: this.config.centerY + outerR * Math.sin(ang),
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
    let n = 0;
    for (const p of this.outerPools) n += p.length;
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
    for (const p of this.outerPools) {
      for (const c of p) {
        counts[c] = (counts[c] ?? 0) + 1;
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
      if (t && t.state === 'Idle' && !(t.iceLayers && t.iceLayers > 0)) set.add(t.color);
    }
    return Array.from(set);
  }

  countInnerRingColor(color: VehicleColor): number {
    const row = this.rings[0];
    if (!row) return 0;
    let cnt = 0;
    for (let i = 0; i < row.length; i++) {
      const t = this.getTileAt(0, i);
      if (t && t.state === 'Idle' && !(t.iceLayers && t.iceLayers > 0) && (color === 'rainbow' || t.color === color)) cnt++;
    }
    return cnt;
  }

  hasInnerRingColor(color: VehicleColor, includeMoving = false): boolean {
    const row = this.rings[0];
    if (!row) return false;
    for (let i = 0; i < row.length; i++) {
      const t = this.getTileAt(0, i);
      if (!t || t.state === 'Removed' || (t.iceLayers && t.iceLayers > 0)) continue;
      if (!includeMoving && t.state !== 'Idle') continue;
      if (color === 'rainbow' || t.color === color) return true;
    }
    return false;
  }

  /** 严格最内圈消除守卫：绝不允许消除第 1~K-1 圈外圈果蔬或冰冻中果蔬 */
  removeTile(id: TileId): TileModel | null {
    const t = this.tiles.get(id);
    if (!t || t.state !== 'Idle' || t.ring !== 0) return null;
    if (t.iceLayers && t.iceLayers > 0) return null;
    t.state = 'Removed';
    t.lockToken = 0;
    if (this.rings[0]?.[t.slot] === id) {
      this.rings[0][t.slot] = null;
    }
    return t;
  }

  /** 万能车异色收集后的严格 1:1 静默配平（优先替换外圈储备队列，再替换最外圈可见果） */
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

    for (let s = this.outerPools.length - 1; s >= 0; s--) {
      const pool = this.outerPools[s];
      for (let pi = pool.length - 1; pi >= 0; pi--) {
        if (excessColors.has(pool[pi])) {
          pool[pi] = collectedColor;
          return true;
        }
      }
    }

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

  sortFruitsForPriority(priorityColors: FruitColor[]): number {
    const occupiedSlots: { ring: number; slot: number; tile: TileModel }[] = [];
    const K = this.rings.length;
    const N = this.config.tilesPerRing;
    for (let k = 0; k < K; k++) {
      for (let i = 0; i < N; i++) {
        const t = this.getTileAt(k, i);
        if (t && t.state !== 'Removed' && !t.keyId && !(t.iceLayers && t.iceLayers > 0)) {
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

  applyMechanics(
    cfg: { iceCount?: number; keyCount?: number },
    allowedKeyColors: FruitColor[],
    rng: () => number
  ): Array<{ keyId: number; tileId: TileId; color: FruitColor }> {
    const row0 = this.rings[0];
    if (!row0) return [];
    const n = row0.length;
    const allowedSet = new Set(allowedKeyColors);
    const assignedKeys: Array<{ keyId: number; tileId: TileId; color: FruitColor }> = [];

    // 1) 放置隔格冰冻果蔬（确保每颗冰冻果蔬左右至少有一颗未冰冻可收集邻格，防死锁）
    const iceWant = Math.min(cfg.iceCount ?? 0, Math.floor(n / 2));
    if (iceWant > 0) {
      const candidates: number[] = [];
      for (let i = 0; i < n; i++) {
        const t = this.getTileAt(0, i);
        if (t && t.state === 'Idle' && !t.keyId) candidates.push(i);
      }
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
      }
      const frozenSlots = new Set<number>();
      for (const s of candidates) {
        if (frozenSlots.size >= iceWant) break;
        if (frozenSlots.has((s - 1 + n) % n) || frozenSlots.has((s + 1) % n)) continue;
        const t = this.getTileAt(0, s);
        if (!t) continue;
        t.iceLayers = 1;
        frozenSlots.add(s);
      }
    }

    // 2) 放置钥匙果（优先在第 0 圈非冰冻、颜色在 allowedKeyColors 内的果蔬上）
    const keyWant = cfg.keyCount ?? 0;
    if (keyWant > 0) {
      const preferred: TileModel[] = [];
      const fallback: TileModel[] = [];
      for (let i = 0; i < n; i++) {
        const t = this.getTileAt(0, i);
        if (!t || t.state !== 'Idle' || t.keyId) continue;
        if (allowedSet.has(t.color) && !(t.iceLayers && t.iceLayers > 0)) preferred.push(t);
        else if (!(t.iceLayers && t.iceLayers > 0)) fallback.push(t);
      }
      const pool = [...preferred, ...fallback];
      for (let k = 1; k <= keyWant && pool.length > 0; k++) {
        const idx = Math.floor(rng() * Math.min(pool.length, Math.max(1, preferred.length > 0 ? preferred.length : pool.length)));
        const tile = pool.splice(idx, 1)[0];
        if (preferred.length > 0) preferred.shift();
        tile.keyId = k;
        assignedKeys.push({ keyId: k, tileId: tile.id, color: tile.color });
      }
    }
    return assignedKeys;
  }

  thawAdjacentTiles(
    ring: number,
    slot: number
  ): Array<{ tileId: TileId; pos: Vec2; color: FruitColor }> {
    const row0 = this.rings[0];
    if (!row0 || ring !== 0) return [];
    const n = row0.length;
    const neighbors: Array<[number, number]> = [
      [0, (slot - 1 + n) % n],
      [0, (slot + 1) % n],
      [1, slot],
    ];
    const thawed: Array<{ tileId: TileId; pos: Vec2; color: FruitColor }> = [];
    for (const [nr, ns] of neighbors) {
      const t = this.getTileAt(nr, ns);
      if (!t || t.state === 'Removed' || !t.iceLayers || t.iceLayers <= 0) continue;
      t.iceLayers -= 1;
      if (t.iceLayers <= 0) {
        delete t.iceLayers;
        thawed.push({ tileId: t.id, pos: { ...t.logicalPos }, color: t.color });
      }
    }
    return thawed;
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

  spawnFromOuterPoolLogical(slot: number, toRing: number, lockToken: AnimToken): TileModel | null {
    const pool = this.outerPools[slot];
    if (!pool || pool.length === 0) return null;
    const color = pool.shift()!;
    const id = this.nextTileId++;
    const tile: TileModel = {
      id,
      color,
      state: 'Moving',
      lockToken,
      ring: toRing,
      slot,
      stackLevel: 0,
      logicalPos: this.computeSlotPos(toRing, slot),
      targetSize: this.getRingTileSize(toRing),
    };
    this.tiles.set(id, tile);
    this.rings[toRing][slot] = id;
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
      outerPools: this.outerPools.map((p) => p.slice()),
    };
  }

  restore(data: SerializedBoardData): void {
    if (data.mode !== 'circular') return;
    this.reset(data.rings, data.outerPools);
  }
}

/**
 * 圆形模式严格“同角径向直线下落 + 最外圈储备持续续补”策略：
 * - 每一角槽 slot = i 独立沿径向直线向内下落（严禁跨槽侧滑，恒满足 fromSlot === toSlot）；
 * - 遇 Moving 块不越层；
 * - 本列最外侧出现空位且 outerPools[slot] 非空时，自动沿同射线从外圈补入新果蔬，
 *   配合满格停车场实现“果蔬源源不断补充，直至总果蔬 === 总车容”。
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
    if (K <= 0) return null;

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

    const plannedMoves: Array<{
      tileId: TileId;
      color: FruitColor;
      fromRing: number;
      toRing: number;
      slot: number;
      fromPos: Vec2;
      toPos: Vec2;
      fromSize: number;
      toSize: number;
      delaySec: number;
    }> = [];
    const plannedOuterSpawns: Array<{
      slot: number;
      toRing: number;
      fromPos: Vec2;
      toPos: Vec2;
      fromSize: number;
      toSize: number;
      delaySec: number;
    }> = [];

    for (let slot = 0; slot < N; slot++) {
      let colShifted = false;
      for (let k = 0; k < K - 1; k++) {
        if (work[k][slot] !== null) continue;
        for (let donorRing = k + 1; donorRing < K; donorRing++) {
          const tid = work[donorRing][slot];
          if (tid === null) continue;
          if (!movableIds.has(tid)) break;
          work[donorRing][slot] = null;
          work[k][slot] = tid;
          colShifted = true;
          break;
        }
      }

      let cascadeRank = 0;
      for (let k = 0; k < K; k++) {
        const tid = work[k][slot];
        if (tid === null) continue;
        const orig = originSnapshot.get(tid);
        if (orig && orig.ring !== k) {
          plannedMoves.push({
            tileId: tid,
            color: orig.color,
            fromRing: orig.ring,
            toRing: k,
            slot,
            fromPos: orig.pos,
            toPos: board.computeSlotPos(k, slot),
            fromSize: orig.size,
            toSize: board.getRingTileSize(k),
            delaySec: Math.min(0.18, cascadeRank * 0.036),
          });
          cascadeRank++;
        }
      }

      // 若该列最外侧有连续空位且外圈储备队列有果蔬，沿同角射线续补进来
      let remainOuter = board.getOuterPoolRemaining(slot);
      if (remainOuter > 0) {
        let lastOcc = -1;
        for (let k = K - 1; k >= 0; k--) {
          if (work[k][slot] !== null) {
            lastOcc = k;
            break;
          }
        }
        const spawnPos = board.computeOuterSpawnPos(slot);
        let spOrder = 0;
        for (let k = lastOcc + 1; k < K && remainOuter > 0; k++) {
          const sz = board.getRingTileSize(k);
          plannedOuterSpawns.push({
            slot,
            toRing: k,
            fromPos: spawnPos,
            toPos: board.computeSlotPos(k, slot),
            fromSize: sz * 0.65,
            toSize: sz,
            delaySec: (colShifted ? 0.065 : 0.01) + spOrder * 0.04,
          });
          remainOuter--;
          spOrder++;
        }
      }
    }

    if (plannedMoves.length === 0 && plannedOuterSpawns.length === 0) return null;

    const moves: TileMoveStep[] = [];
    const tileIds: TileId[] = [];
    const taskIds: number[] = [];

    const createdSpawns: Array<{ tile: TileModel; sp: (typeof plannedOuterSpawns)[number] }> = [];
    for (const sp of plannedOuterSpawns) {
      const tile = board.spawnFromOuterPoolLogical(sp.slot, sp.toRing, 0);
      if (tile) createdSpawns.push({ tile, sp });
    }

    for (const pm of plannedMoves) {
      const taskId = lockGuard.allocateTaskId();
      taskIds.push(taskId);
      tileIds.push(pm.tileId);
      moves.push({
        taskId,
        tileId: pm.tileId,
        color: pm.color,
        fromRing: pm.fromRing,
        fromSlot: pm.slot,
        toRing: pm.toRing,
        toSlot: pm.slot,
        fromPos: pm.fromPos,
        toPos: pm.toPos,
        fromSize: pm.fromSize,
        toSize: pm.toSize,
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
        fromRing: K,
        fromSlot: sp.slot,
        toRing: sp.toRing,
        toSlot: sp.slot,
        fromPos: sp.fromPos,
        toPos: sp.toPos,
        fromSize: sp.fromSize,
        toSize: sp.toSize,
        isSpawn: true,
        delaySec: sp.delaySec,
      });
    }

    const token = lockGuard.openGroup(levelGen, tileIds, taskIds, timeoutSec);
    if (token === 0) return null;

    for (const pm of plannedMoves) {
      board.moveTileLogical(pm.tileId, pm.toRing, pm.slot, token);
    }
    for (const { tile } of createdSpawns) {
      tile.lockToken = token;
      tile.state = 'Moving';
    }

    return { token, moves, spawnedEvents: [] };
  }
}

export const RingNearFirstRefillStrategy = RingRadialColumnRefillStrategy;
