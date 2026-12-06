import type { AnimEndReason, AnimTaskId, AnimToken, TileId } from './types';

export interface AnimGroupCloseResult {
  closed: boolean;
  levelGen: number;
  token: AnimToken;
  reason: AnimEndReason;
  unlockedTileIds: TileId[];
}

interface AnimGroupRecord {
  levelGen: number;
  token: AnimToken;
  tileIds: TileId[];
  pendingTaskIds: Set<AnimTaskId>;
  completedTaskIds: Set<AnimTaskId>;
  elapsed: number;
  timeoutSec: number;
}

/**
 * 任务级幂等动画组完成屏障（三元组幂等与统一倍速超时同步）：
 * - 以 (levelGen, groupToken, taskId) 三元组标识每个动画任务；
 * - 同一 taskId 重复回调严格幂等（不会把其他未完成任务的计数减到 0）；
 * - 支持空组保护、跨关卡代次隔离、正常完成与取消/超时的竞态防重入；
 * - tickTimeouts(scaledDt) 接收统一倍速缩放后的 dt，确保逻辑/动画/超时三者同频。
 */
export class AnimLockGuard {
  private nextToken = 1;
  private nextTaskId = 1;
  private currentGen = 1;
  private groups = new Map<AnimToken, AnimGroupRecord>();

  allocateTaskId(): AnimTaskId {
    return this.nextTaskId++;
  }

  setLevelGeneration(gen: number): void {
    this.currentGen = gen;
  }

  getLevelGeneration(): number {
    return this.currentGen;
  }

  openGroup(
    levelGen: number,
    tileIds: TileId[],
    taskIds: AnimTaskId[],
    timeoutSec: number
  ): AnimToken {
    if (levelGen !== this.currentGen) return 0;
    if (tileIds.length === 0 || taskIds.length === 0) return 0;

    const uniqueTasks = new Set<AnimTaskId>();
    for (const tid of taskIds) {
      if (tid <= 0 || uniqueTasks.has(tid)) {
        throw new Error(`Invalid or duplicate AnimTaskId: ${tid}`);
      }
      uniqueTasks.add(tid);
    }

    const token = this.nextToken++;
    this.groups.set(token, {
      levelGen,
      token,
      tileIds: tileIds.slice(),
      pendingTaskIds: uniqueTasks,
      completedTaskIds: new Set<AnimTaskId>(),
      elapsed: 0,
      timeoutSec: Math.max(0.2, timeoutSec),
    });
    return token;
  }

  /**
   * 登记单个动画任务完成：
   * - 代次不匹配 / 组已关闭 / 同 taskId 重复上报 -> 严格幂等忽略，返回 closed=false；
   * - 仅当 pendingTaskIds 全部清空时关闭动画组并返回需要解锁的全部 tileIds。
   */
  markTaskDone(levelGen: number, token: AnimToken, taskId: AnimTaskId): AnimGroupCloseResult {
    const noop: AnimGroupCloseResult = {
      closed: false,
      levelGen,
      token,
      reason: 'Completed',
      unlockedTileIds: [],
    };
    if (levelGen !== this.currentGen) return noop;
    const grp = this.groups.get(token);
    if (!grp || grp.levelGen !== levelGen) return noop;
    if (grp.completedTaskIds.has(taskId) || !grp.pendingTaskIds.has(taskId)) {
      return noop;
    }

    grp.pendingTaskIds.delete(taskId);
    grp.completedTaskIds.add(taskId);

    if (grp.pendingTaskIds.size > 0) {
      return noop;
    }

    this.groups.delete(token);
    return {
      closed: true,
      levelGen: grp.levelGen,
      token: grp.token,
      reason: 'Completed',
      unlockedTileIds: grp.tileIds,
    };
  }

  forceClose(token: AnimToken, reason: AnimEndReason): AnimGroupCloseResult {
    const grp = this.groups.get(token);
    if (!grp) {
      return {
        closed: false,
        levelGen: this.currentGen,
        token,
        reason,
        unlockedTileIds: [],
      };
    }
    this.groups.delete(token);
    return {
      closed: true,
      levelGen: grp.levelGen,
      token: grp.token,
      reason,
      unlockedTileIds: grp.tileIds,
    };
  }

  cancelAll(reason: AnimEndReason = 'Cancelled'): AnimGroupCloseResult[] {
    const results: AnimGroupCloseResult[] = [];
    for (const token of Array.from(this.groups.keys())) {
      const r = this.forceClose(token, reason);
      if (r.closed) results.push(r);
    }
    return results;
  }

  /** 推进超时计时并返回已超时 Token 列表（不直接删除，交由调用方走统一清理链路） */
  collectExpiredTokens(scaledDt: number): AnimToken[] {
    const expired: AnimToken[] = [];
    for (const grp of this.groups.values()) {
      grp.elapsed += scaledDt;
      if (grp.elapsed >= grp.timeoutSec) {
        expired.push(grp.token);
      }
    }
    return expired;
  }

  hasPending(): boolean {
    return this.groups.size > 0;
  }

  pendingTaskCount(token: AnimToken): number {
    return this.groups.get(token)?.pendingTaskIds.size ?? 0;
  }

  activeTokens(): AnimToken[] {
    return Array.from(this.groups.keys());
  }
}
