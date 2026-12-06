import type { GameRuntimeSnapshot, GameStatus } from './types';

export interface IGameStateEvaluator {
  evaluate(snapshot: GameRuntimeSnapshot): { status: GameStatus; reason: string };
}

/**
 * 终局评估器：
 * - 结算屏障：有挂起补位/出入动画或正在行驶离场的车辆时，返回 Running；
 * - 胜利条件：剩余果蔬 === 0 且在轨/过渡车辆全清（严格 1:1 守恒保证此时停车场也正好为空）；
 * - 失败条件：候车槽全满 && 在轨车辆 === 0 && canMakeProgress === false（候车槽及外圈皆无可推进操作）。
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
    if (parkingFull && snap.onTrackCount === 0 && !snap.canMakeProgress) {
      return { status: 'Lost', reason: 'parking_full_and_no_progress' };
    }

    return { status: 'Running', reason: 'in_progress' };
  }
}
