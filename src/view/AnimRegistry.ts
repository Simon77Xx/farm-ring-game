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
  elapsed: number;
  duration: number;
  currentPos: Vec2;
  currentSize: number;
  onComplete: (levelGen: number, token: AnimToken, taskId: AnimTaskId) => void;
}

/**
 * 逐节点动画注册表（逐节点动作清理与哨兵防护）：
 * - 精准追踪每一个果蔬节点的运行中补位动画，不依赖“停父层”；
 * - 取消、超时或场景退出时，逐节点停止动作并吸附至逻辑终态；
 * - 所有回调按值捕获场景生命周期哨兵 aliveBox，退场后绝不访问已销毁场景。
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
      // 若该果蔬尚有未完成的旧节点动画，先强制停掉旧任务防止重叠抢占
      const oldTaskId = this.byTile.get(m.tileId);
      if (oldTaskId !== undefined) {
        this.tasks.delete(oldTaskId);
      }

      const anim: ActiveTileAnim = {
        levelGen,
        token,
        taskId: m.taskId,
        tileId: m.tileId,
        fromPos: { ...m.fromPos },
        toPos: { ...m.toPos },
        fromSize: m.fromSize,
        toSize: m.toSize,
        elapsed: 0,
        duration: Math.max(0.12, durationSec),
        currentPos: { ...m.fromPos },
        currentSize: m.fromSize,
        onComplete: (gen, tok, tid) => {
          if (!sentinel.alive) return;
          onTaskComplete(gen, tok, tid);
        },
      };
      this.tasks.set(m.taskId, anim);
      this.byTile.set(m.tileId, m.taskId);
    }
  }

  /** 推进所有在播果蔬补位动画（接收与逻辑同步缩放的 scaledDt，暂停时完全冻结） */
  update(scaledDt: number): void {
    if (scaledDt <= 0 || this.tasks.size === 0) return;
    const finished: ActiveTileAnim[] = [];

    for (const anim of this.tasks.values()) {
      anim.elapsed += scaledDt;
      const rawT = Math.min(1, anim.elapsed / anim.duration);
      // EaseOutCubic 平滑入环
      const ease = 1 - Math.pow(1 - rawT, 3);
      anim.currentPos = {
        x: anim.fromPos.x + (anim.toPos.x - anim.fromPos.x) * ease,
        y: anim.fromPos.y + (anim.toPos.y - anim.fromPos.y) * ease,
      };
      anim.currentSize = anim.fromSize + (anim.toSize - anim.fromSize) * ease;
      if (rawT >= 1) {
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

  /** 逐节点停止指定动画组并吸附到逻辑终态 */
  stopAndSnapGroup(token: AnimToken): number {
    let stopped = 0;
    for (const [taskId, anim] of Array.from(this.tasks.entries())) {
      if (anim.token === token) {
        anim.currentPos = { ...anim.toPos };
        anim.currentSize = anim.toSize;
        this.tasks.delete(taskId);
        if (this.byTile.get(anim.tileId) === taskId) {
          this.byTile.delete(anim.tileId);
        }
        stopped++;
      }
    }
    return stopped;
  }

  /** 场景退场/切关清理：先令旧哨兵失效，再逐节点停止全部子节点动作 */
  stopAllAndInvalidate(): number {
    this.aliveBox.alive = false;
    const count = this.tasks.size;
    for (const anim of this.tasks.values()) {
      anim.currentPos = { ...anim.toPos };
      anim.currentSize = anim.toSize;
    }
    this.tasks.clear();
    this.byTile.clear();
    this.aliveBox = { alive: true };
    return count;
  }

  getTileVisual(tileId: TileId): { pos: Vec2; size: number } | null {
    const taskId = this.byTile.get(tileId);
    if (taskId === undefined) return null;
    const anim = this.tasks.get(taskId);
    if (!anim) return null;
    return { pos: anim.currentPos, size: anim.currentSize };
  }

  activeTaskCount(): number {
    return this.tasks.size;
  }
}
