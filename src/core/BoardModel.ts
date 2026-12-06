import type {
  AnimToken,
  CircularBoardConfig,
  FruitColor,
  TileId,
  TileModel,
  TileMoveStep,
  Vec2,
} from './types';
import type { AnimLockGuard } from './AnimLockGuard';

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
 * 多层同心环棋盘唯一数据源：
 * - 维护 rings[ringIdx][slotIdx] -> TileId | null
 * - 精确计算每层 (ring, slot) 的极坐标与缩放尺寸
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

  computeSlotPos(ring: number, slot: number): Vec2 {
    const r = this.config.ringRadii[ring] ?? this.config.trackRadius + 50 + ring * 45;
    const ang = this.config.startAngleRad + (2 * Math.PI * slot) / this.config.tilesPerRing;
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

  /** 获取最内圈当前处于 Idle（可收集）状态的水果颜色集合 */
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

  /** 判断最内圈（含正在补位中的果蔬可选）是否存在匹配颜色 */
  hasInnerRingColor(color: FruitColor | 'rainbow', includeMoving = false): boolean {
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

  /** 逻辑层移除单颗果蔬（由 CollectController 成组校验后调用） */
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

  /** 逻辑层移动果蔬到目标环位并标记 Moving 锁 */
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

  /** 动画组完成后统一解锁 */
  unlockTiles(tileIds: TileId[], token: AnimToken): void {
    for (const id of tileIds) {
      const t = this.tiles.get(id);
      if (t && t.state === 'Moving' && t.lockToken === token) {
        t.state = 'Idle';
        t.lockToken = 0;
      }
    }
  }

  /** 导出当前各环层状态用于存档 */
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
 * 严格“近圈优先”补位策略（相邻外圈优先，不足再跨层）：
 * - 对目标环 k（自内向外 k = 0, 1, ..., K-2）的每一个空位 (k, slot)：
 *   1. 从紧邻外圈 donorRing = k + 1 开始查找；
 *   2. 在 donorRing 中优先找同角位 slot；若为空，则按最小角距优先（顺时针打破平局）找最近非空 Idle 果蔬；
 *   3. 仅当 donorRing 整层全部耗尽为空后，才递增 donorRing 向更外圈取源！
 * - 这样既在满环时呈现整齐径向直落，又在稀疏混色残局 100% 严格遵守“相邻外圈优先，不足再跨层”。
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

    // 先在内存临时快照上规划所有级联移动（同一颗果蔬在本轮最多移动一步，形成最终起止点）
    // 为保证逻辑清晰，从内向外逐层扫描：当 k 层有空位时，从最近非空外层拉入
    const pendingMoves: Omit<TileMoveStep, 'taskId'>[] = [];
    // 记录本轮已占用的初始来源位置，但采用就地级联更新，让外圈补中圈、中圈补内圈一次到位
    // 为避免单颗水果产生多段重叠位移，我们对“最终位置 != 初始位置”的每颗水果合并成一条单步位移！
    const originSnapshot = new Map<
      TileId,
      { ring: number; slot: number; pos: Vec2; size: number; color: FruitColor }
    >();

    // 工作网格：存 TileId | null（仅允许 Idle 状态的果蔬参与补位，Moving 中不动）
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

    const findBestDonorInRing = (donorRing: number, targetSlot: number): number => {
      // 距离 0（同角位），然后顺时针 +d、逆时针 -d，同距顺时针优先
      for (let d = 0; d <= Math.floor(N / 2); d++) {
        const candidates = d === 0 ? [targetSlot] : [(targetSlot + d) % N, (targetSlot - d + N) % N];
        for (const s of candidates) {
          const tid = work[donorRing][s];
          if (tid !== null && movableIds.has(tid)) {
            return s;
          }
        }
      }
      return -1;
    };

    let anyMoved = false;
    // 自内向外逐层填补：每轮保证 k 层空位先由 k+1 层补满，k+1 层全空再看 k+2 层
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

    // 汇总每颗实际发生位置变化的果蔬，合并为唯一一条 (origin -> final) 移动任务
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

    // 先全部清空旧槽，再统一写入新槽并加 Moving 锁，防止同轮交换覆盖
    for (const m of moves) {
      board.moveTileLogical(m.tileId, m.toRing, m.toSlot, token);
    }

    return { token, moves };
  }
}
