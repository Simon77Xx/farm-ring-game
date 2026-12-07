import type {
  AnimTaskId,
  AnimToken,
  TileId,
  TileMoveStep,
  TileSpawnStep,
  Vec2,
} from '../core/types';

export interface ActiveTileAnim {
  levelGen: number;
  token: AnimToken;
  taskId: AnimTaskId;
  tileId: TileId;
  fromPos: Vec2;
  toPos: Vec2;
  fromSize: number;
  toSize: number;
  delayRemaining: number;
  elapsed: number;
  duration: number;
  currentPos: Vec2;
  currentSize: number;
  onComplete: (levelGen: number, token: AnimToken, taskId: AnimTaskId) => void;
}

/**
 * 逐节点动画注册表（支持波浪延迟、位移 Move 与入口新生 Spawn）：
 * - 精准追踪每一个果蔬节点的运行中补位/新生动画，不依赖“停父层”；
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
    onTaskComplete: (levelGen: number, token: AnimToken, taskId: AnimTaskId) => void,
    spawns: TileSpawnStep[] = []
  ): void {
    const sentinel = this.aliveBox;
    const registerOne = (
      taskId: AnimTaskId,
      tileId: TileId,
      fromPos: Vec2,
      toPos: Vec2,
      fromSize: number,
      toSize: number,
      delaySec = 0
    ) => {
      const oldTaskId = this.byTile.get(tileId);
      if (oldTaskId !== undefined) {
        this.tasks.delete(oldTaskId);
      }

      const anim: ActiveTileAnim = {
        levelGen,
        token,
        taskId,
        tileId,
        fromPos: { ...fromPos },
        toPos: { ...toPos },
        fromSize,
        toSize,
        delayRemaining: Math.max(0, delaySec),
        elapsed: 0,
        duration: Math.max(0.12, durationSec),
        currentPos: { ...fromPos },
        currentSize: fromSize,
        onComplete: (gen, tok, tid) => {
          if (!sentinel.alive) return;
          onTaskComplete(gen, tok, tid);
        },
      };
      this.tasks.set(taskId, anim);
      this.byTile.set(tileId, taskId);
    };

    for (const m of moves) {
      registerOne(m.taskId, m.tileId, m.fromPos, m.toPos, m.fromSize, m.toSize, m.delaySec ?? 0);
    }

    for (const s of spawns) {
      registerOne(
        s.taskId,
        s.tileId,
        s.fromPos,
        s.toPos,
        Math.max(8, s.size * 0.35),
        s.size,
        s.delaySec ?? 0.04
      );
    }
  }

  /** 推进所有在播果蔬补位/新生动画（接收与逻辑同步缩放的 scaledDt，暂停时完全冻结） */
  update(scaledDt: number): void {
    if (scaledDt <= 0 || this.tasks.size === 0) return;
    const finished: ActiveTileAnim[] = [];

    for (const anim of this.tasks.values()) {
      let stepDt = scaledDt;
      if (anim.delayRemaining > 0) {
        if (stepDt <= anim.delayRemaining) {
          anim.delayRemaining -= stepDt;
          continue;
        }
        stepDt -= anim.delayRemaining;
        anim.delayRemaining = 0;
      }

      anim.elapsed += stepDt;
      const rawT = Math.min(1, anim.elapsed / anim.duration);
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
