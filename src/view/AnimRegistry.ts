import type { AnimTaskId, AnimToken, TileId, TileMoveStep, Vec2 } from '../core/types';

export interface ActiveTileAnim {
  levelGen: number;
  token: AnimToken;
  taskId: AnimTaskId;
  tileId: TileId;
  fromPos: Vec2;
  toPos: Vec2;
  fromSize: number;
  toSize: number;
  isSpawn: boolean;
  isVerticalDrop: boolean;
  delaySec: number;
  elapsed: number;
  duration: number;
  currentPos: Vec2;
  currentSize: number;
  hidden: boolean;
  onComplete: (levelGen: number, token: AnimToken, taskId: AnimTaskId) => void;
}

/**
 * 逐节点动画注册表（支持径向直落延迟、立体栈重力垂直下落、入口弹性弹出与退场哨兵防护）
 */
export class AnimRegistry {
  private tasks = new Map<AnimTaskId, ActiveTileAnim>();
  private byTile = new Map<TileId, AnimTaskId>();
  private aliveBox = { alive: true };

  resetAlive(): void {
    this.aliveBox = { alive: true };
  }

  registerRefillGroup(
    levelGen: number,
    token: AnimToken,
    moves: TileMoveStep[],
    durationSec: number,
    onTaskComplete: (levelGen: number, token: AnimToken, taskId: AnimTaskId) => void
  ): void {
    const sentinel = this.aliveBox;
    for (const m of moves) {
      const oldTaskId = this.byTile.get(m.tileId);
      if (oldTaskId !== undefined) {
        this.tasks.delete(oldTaskId);
      }

      const delay = Math.max(0, m.delaySec ?? 0);
      const isSpawn = Boolean(m.isSpawn);
      const isVerticalDrop = Boolean(m.isVerticalDrop);
      const dur = isVerticalDrop
        ? Math.max(0.14, durationSec * 0.72)
        : isSpawn
        ? Math.max(0.14, durationSec * 0.92)
        : Math.max(0.12, durationSec);

      const anim: ActiveTileAnim = {
        levelGen,
        token,
        taskId: m.taskId,
        tileId: m.tileId,
        fromPos: { ...m.fromPos },
        toPos: { ...m.toPos },
        fromSize: m.fromSize,
        toSize: m.toSize,
        isSpawn,
        isVerticalDrop,
        delaySec: delay,
        elapsed: 0,
        duration: dur,
        currentPos: { ...m.fromPos },
        currentSize: m.fromSize,
        hidden: isSpawn && delay > 0.001,
        onComplete: (gen, tok, tid) => {
          if (!sentinel.alive) return;
          onTaskComplete(gen, tok, tid);
        },
      };
      this.tasks.set(m.taskId, anim);
      this.byTile.set(m.tileId, m.taskId);
    }
  }

  update(scaledDt: number): void {
    if (scaledDt <= 0 || this.tasks.size === 0) return;
    const finished: ActiveTileAnim[] = [];

    for (const anim of this.tasks.values()) {
      anim.elapsed += scaledDt;
      if (anim.elapsed < anim.delaySec) {
        anim.hidden = anim.isSpawn;
        continue;
      }
      anim.hidden = false;
      const moveElapsed = anim.elapsed - anim.delaySec;
      const rawT = Math.min(1, moveElapsed / anim.duration);

      if (anim.isVerticalDrop) {
        // 重力加速垂直坠落 + 轻微回弹感（Bounce）
        let ease: number;
        if (rawT < 0.72) {
          const u = rawT / 0.72;
          ease = u * u;
        } else {
          const u = (rawT - 0.72) / 0.28;
          ease = 1 - Math.sin(u * Math.PI) * 0.14;
        }
        anim.currentPos = {
          x: anim.fromPos.x + (anim.toPos.x - anim.fromPos.x) * ease,
          y: anim.fromPos.y + (anim.toPos.y - anim.fromPos.y) * ease,
        };
        anim.currentSize = anim.toSize;
      } else {
        const ease = 1 - Math.pow(1 - rawT, 3);
        anim.currentPos = {
          x: anim.fromPos.x + (anim.toPos.x - anim.fromPos.x) * ease,
          y: anim.fromPos.y + (anim.toPos.y - anim.fromPos.y) * ease,
        };
        if (anim.isSpawn) {
          const pop = rawT < 0.75 ? ease : 1 + Math.sin(((rawT - 0.75) / 0.25) * Math.PI) * 0.08;
          anim.currentSize = anim.fromSize + (anim.toSize - anim.fromSize) * Math.min(1.08, pop);
        } else {
          anim.currentSize = anim.fromSize + (anim.toSize - anim.fromSize) * ease;
        }
      }

      if (rawT >= 1) {
        anim.currentPos = { ...anim.toPos };
        anim.currentSize = anim.toSize;
        finished.push(anim);
      }
    }

    for (const anim of finished) {
      this.tasks.delete(anim.taskId);
      if (this.byTile.get(anim.tileId) === anim.taskId) {
        this.byTile.delete(anim.tileId);
      }
      anim.onComplete(anim.levelGen, anim.token, anim.taskId);
    }
  }

  stopAndSnapGroup(token: AnimToken): number {
    let stopped = 0;
    for (const [taskId, anim] of Array.from(this.tasks.entries())) {
      if (anim.token === token) {
        anim.currentPos = { ...anim.toPos };
        anim.currentSize = anim.toSize;
        anim.hidden = false;
        this.tasks.delete(taskId);
        if (this.byTile.get(anim.tileId) === taskId) {
          this.byTile.delete(anim.tileId);
        }
        stopped++;
      }
    }
    return stopped;
  }

  stopAllAndInvalidate(): number {
    this.aliveBox.alive = false;
    const count = this.tasks.size;
    for (const anim of this.tasks.values()) {
      anim.currentPos = { ...anim.toPos };
      anim.currentSize = anim.toSize;
      anim.hidden = false;
    }
    this.tasks.clear();
    this.byTile.clear();
    this.aliveBox = { alive: true };
    return count;
  }

  getTileVisual(tileId: TileId): { pos: Vec2; size: number; hidden?: boolean } | null {
    const taskId = this.byTile.get(tileId);
    if (taskId === undefined) return null;
    const anim = this.tasks.get(taskId);
    if (!anim) return null;
    return { pos: anim.currentPos, size: anim.currentSize, hidden: anim.hidden };
  }

  activeTaskCount(): number {
    return this.tasks.size;
  }
}
