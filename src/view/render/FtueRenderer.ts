import type { GameController } from '../../core/GameController';
import { roundRect } from './drawUtils';
import { LOGICAL_H, LOGICAL_W } from './types';

/**
 * 首关前 3 步零文字聚光灯 + 弹跳小手软引导（FTUE）：
 * 玩家只需按指引点 3 次车，即可直观理解「出库 → 收集 → 自动回补」完整核心循环。
 */
export class FtueRenderer {
  render(
    ctx: CanvasRenderingContext2D,
    gc: GameController,
    stepsDone: number,
    pulseClock: number
  ): void {
    const rec = gc.getRecommendedDispatchVehicle();
    if (!rec) return;

    const pad = 8;
    const rx = rec.rect.x - pad;
    const ry = rec.rect.y - pad;
    const rw = rec.rect.w + pad * 2;
    const rh = rec.rect.h + pad * 2;
    const cx = rx + rw / 2;
    const bounce = Math.sin(pulseClock * 7.5) * 8;

    ctx.save();
    // 柔暗遮罩 + 目标挖孔聚光灯
    ctx.beginPath();
    ctx.rect(0, 0, LOGICAL_W, LOGICAL_H);
    ctx.roundRect(rx, ry, rw, rh, 16);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
    ctx.fill('evenodd');

    // 金色脉冲外框
    roundRect(ctx, rx - 2, ry - 2, rw + 4, rh + 4, 18);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#fde047';
    ctx.shadowColor = '#facc15';
    ctx.shadowBlur = 16;
    ctx.stroke();
    ctx.shadowColor = 'transparent';

    // 弹跳手指图标（精确指向高亮车体中心偏下，避免遮压下一排车辆）
    ctx.font = '700 44px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('👆', cx, ry + rh + 6 + bounce);

    // 极简短句胶囊（置入棋盘下缘空白处，不压候车槽）
    roundRect(ctx, 185, 658, 380, 40, 20);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#fde047';
    ctx.stroke();
    ctx.fillStyle = '#fef9c3';
    ctx.font = '700 17px Microsoft YaHei, sans-serif';
    ctx.fillText(`点击高亮车辆出库收果 (${stepsDone + 1}/3)`, 375, 678.5);
    ctx.restore();
  }
}
