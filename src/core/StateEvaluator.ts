import type { GameRuntimeSnapshot, GameStatus } from './types';

export interface IGameStateEvaluator {
  evaluate(snapshot: GameRuntimeSnapshot): { status: GameStatus; reason: string };
}

/**
 * 终局评估器（基于可推进性的精确胜负评估）：
 * - 结算屏障：若存在挂起补位动画或正在移动/退出的车辆，暂缓终局结算，返回 Running；
 * - 胜利条件：场上剩余果蔬数 === 0 且无挂起动画；
 * - 失败条件：候车槽全满 && 在轨车辆 === 0 && 无挂起动画 && 无 3 同色可合成组合
 *             && canMakeProgress === false（候车槽内没有任何车辆匹配最内圈可收集果蔬）。
 */
export class DefaultStateEvaluator implements IGameStateEvaluator {
  evaluate(snap: GameRuntimeSnapshot): { status: GameStatus; reason: string } {
    if (snap.status === 'Paused') {
      return { status: 'Paused', reason: 'paused' };
    }
    if (snap.hasPendingAnimation) {
      return { status: 'Running', reason: 'waiting_animation_barrier' };
    }
    if (snap.remainingTiles === 0) {
      return { status: 'Won', reason: 'all_fruits_cleared' };
    }

    const parkingFull = snap.parkedVehicles.length >= snap.parkingSlotCount;
    if (
      parkingFull &&
      snap.onTrackCount === 0 &&
      !snap.hasMergeCandidate &&
      !snap.canMakeProgress
    ) {
      return { status: 'Lost', reason: 'parking_full_and_no_progress' };
    }

    return { status: 'Running', reason: 'in_progress' };
  }
}
