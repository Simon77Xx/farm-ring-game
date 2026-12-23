import { DIAMOND_PACKAGES } from '../../core/ItemController';
import { THEME_LIST, type ThemeId } from '../../config/themeConfig';
import type { GameController } from '../../core/GameController';
import type { ProgressionManager } from '../../core/ProgressionManager';
import type { LeaderboardEntry } from '../../net/ApiClient';
import { drawModalBtn, formatSec, roundRect } from './drawUtils';
import { LOGICAL_H, LOGICAL_W, type ActiveModal, type HitRegion } from './types';

export interface ModalRenderContext {
  activeModal: ActiveModal;
  progression: ProgressionManager;
  currentThemeId: ThemeId;
  winAutoTimerSec: number;
  lastWinStars: number;
  lastWinRewardCoins: number;
  lastWinRewardDiamonds: number;
  isDailyMode: boolean;
  dailyDate: string;
  leaderboard: LeaderboardEntry[];
  serverConnected: boolean;
}

export class ModalRenderer {
  render(
    ctx: CanvasRenderingContext2D,
    gc: GameController,
    hitRegions: HitRegion[],
    info: ModalRenderContext,
    isPlayingScreen: boolean
  ): void {
    const W = LOGICAL_W;
    const H = LOGICAL_H;
    const modal = info.activeModal;
    const snap = gc.buildSnapshot();
    const pState = info.progression.state;

    if (modal.type !== 'none') {
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.fillRect(0, 0, W, H);

      if (modal.type === 'unlock_prompt') {
        this.drawUnlockPrompt(ctx, hitRegions, modal);
      } else if (modal.type === 'diamond_shop') {
        this.drawDiamondShop(ctx, hitRegions, modal, isPlayingScreen ? snap.diamonds : pState.diamonds);
      } else if (modal.type === 'settings') {
        this.drawSettingsModal(ctx, hitRegions, info.progression, isPlayingScreen);
      } else if (modal.type === 'theme_picker') {
        this.drawThemePickerModal(ctx, hitRegions, info.currentThemeId);
      } else if (modal.type === 'leaderboard') {
        this.drawLeaderboardModal(ctx, hitRegions, info);
      }

      ctx.restore();
      return;
    }

    if (!isPlayingScreen) return;
    const status = gc.getStatus();
    if (status === 'Running') return;

    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.68)';
    ctx.fillRect(0, 0, W, H);

    if (status === 'Won') {
      this.drawWinModal(ctx, hitRegions, info);
    } else if (status === 'Lost') {
      this.drawLostReviveModal(ctx, hitRegions, snap.remainingTiles, snap.diamonds, gc.getReviveCount());
    } else {
      roundRect(ctx, 110, 420, 530, 390, 28);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#64748b';
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 34px Microsoft YaHei, sans-serif';
      ctx.fillText('游戏已暂停', 375, 495);
      drawModalBtn(ctx, hitRegions, 190, 570, 370, 64, '继续游戏', '#16a34a', 'resume');
      drawModalBtn(ctx, hitRegions, 190, 650, 370, 58, '重新开始本关', '#f59e0b', 'restart');
      drawModalBtn(ctx, hitRegions, 190, 722, 370, 56, '返回大厅地图', '#475569', 'go_lobby');
    }
    ctx.restore();
  }

  private drawUnlockPrompt(
    ctx: CanvasRenderingContext2D,
    hitRegions: HitRegion[],
    m: Extract<ActiveModal, { type: 'unlock_prompt' }>
  ): void {
    roundRect(ctx, 95, 415, 560, 410, 26);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = m.method === 'share' ? '#22c55e' : m.method === 'ad' ? '#0ea5e9' : '#f59e0b';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 30px Microsoft YaHei, sans-serif';
    ctx.fillText(m.title, 375, 478);

    ctx.fillStyle = '#475569';
    ctx.font = '600 18.5px Microsoft YaHei, sans-serif';
    ctx.fillText(m.desc, 375, 548);

    if (m.watchingProgress !== undefined) {
      roundRect(ctx, 165, 610, 420, 32, 16);
      ctx.fillStyle = '#e2e8f0';
      ctx.fill();
      roundRect(ctx, 167, 612, Math.max(24, 416 * m.watchingProgress), 28, 14);
      ctx.fillStyle = '#0ea5e9';
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 17px Microsoft YaHei, sans-serif';
      ctx.fillText('正在完成解锁验证...', 375, 676);
    } else {
      const okLabel =
        m.method === 'share'
          ? '📤 立即转发免费领'
          : m.method === 'ad'
          ? '🎬 模拟看广告解锁'
          : `💎 支付 ${m.costDiamonds ?? 60} 钻石解锁`;
      drawModalBtn(ctx, hitRegions, 150, 620, 450, 64, okLabel, '#16a34a', 'confirm_unlock');
      drawModalBtn(ctx, hitRegions, 220, 708, 310, 54, '暂不解锁', '#64748b', 'close_modal');
    }
  }

  private drawDiamondShop(
    ctx: CanvasRenderingContext2D,
    hitRegions: HitRegion[],
    modal: Extract<ActiveModal, { type: 'diamond_shop' }>,
    diamonds: number
  ): void {
    roundRect(ctx, 70, 286, 610, 700, 26);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#38bdf8';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '700 32px Microsoft YaHei, sans-serif';
    ctx.fillText('💎 钻石充值商店', 375, 342);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '600 18px Microsoft YaHei, sans-serif';
    const sub = modal.fromLabel
      ? `${modal.fromLabel} · 当前余额: 💎 ${diamonds}`
      : `当前钻石余额: 💎 ${diamonds}（道具多次使用 / 挽留复活）`;
    ctx.fillText(sub, 375, 388);

    DIAMOND_PACKAGES.forEach((pkg, idx) => {
      const row = Math.floor(idx / 2);
      const col = idx % 2;
      const bx = 105 + col * 275;
      const by = 435 + row * 200;
      const bw = 256;
      const bh = 178;

      roundRect(ctx, bx, by, bw, bh, 18);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = pkg.tag ? '#facc15' : '#475569';
      ctx.stroke();

      if (pkg.tag) {
        roundRect(ctx, bx + bw - 88, by - 11, 82, 24, 12);
        ctx.fillStyle = '#dc2626';
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 14px Microsoft YaHei, sans-serif';
        ctx.fillText(pkg.tag, bx + bw - 47, by + 1);
      }

      ctx.fillStyle = '#7dd3fc';
      ctx.font = '700 30px GameNum, Microsoft YaHei, sans-serif';
      ctx.fillText(`💎 ${pkg.diamonds}`, bx + bw / 2, by + 54);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '700 16px Microsoft YaHei, sans-serif';
      ctx.fillText(pkg.title, bx + bw / 2, by + 94);

      drawModalBtn(
        ctx,
        hitRegions,
        bx + 20,
        by + 116,
        bw - 40,
        46,
        `¥${pkg.priceYuan} 模拟购买`,
        '#0284c7',
        `buy_pack:${pkg.id}`,
        'modal_btn',
        18
      );
    });

    drawModalBtn(ctx, hitRegions, 230, 868, 290, 56, '关闭商店', '#475569', 'close_modal');
  }

  private drawSettingsModal(
    ctx: CanvasRenderingContext2D,
    hitRegions: HitRegion[],
    progression: ProgressionManager,
    isPlayingScreen: boolean
  ): void {
    const audio = progression.state.audio;
    roundRect(ctx, 110, 318, 530, 646, 26);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#64748b';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 31px Microsoft YaHei, sans-serif';
    ctx.fillText('设置与偏好', 375, 372);

    drawModalBtn(
      ctx,
      hitRegions,
      165,
      422,
      420,
      54,
      `🎵 背景音乐：${audio.bgmEnabled ? '开' : '关'}`,
      audio.bgmEnabled ? '#16a34a' : '#64748b',
      'toggle_bgm',
      'modal_btn',
      20
    );
    drawModalBtn(
      ctx,
      hitRegions,
      165,
      488,
      420,
      54,
      `🔊 游戏音效：${audio.sfxEnabled ? '开' : '关'}`,
      audio.sfxEnabled ? '#0284c7' : '#64748b',
      'toggle_sfx',
      'modal_btn',
      20
    );
    drawModalBtn(
      ctx,
      hitRegions,
      165,
      554,
      420,
      54,
      `📳 触感震动：${audio.hapticEnabled ? '开' : '关'}`,
      audio.hapticEnabled ? '#7c3aed' : '#64748b',
      'toggle_haptic',
      'modal_btn',
      20
    );
    drawModalBtn(ctx, hitRegions, 165, 620, 420, 54, '🎨 切换季节主题皮肤', '#ea580c', 'open_themes', 'modal_btn', 20);

    if (isPlayingScreen) {
      drawModalBtn(ctx, hitRegions, 165, 688, 202, 54, '保存进度', '#0ea5e9', 'save_game', 'modal_btn', 19);
      drawModalBtn(ctx, hitRegions, 383, 688, 202, 54, '读取存档', '#475569', 'load_game', 'modal_btn', 19);
      drawModalBtn(ctx, hitRegions, 165, 756, 202, 56, '重新开始', '#f59e0b', 'restart', 'modal_btn', 19);
      drawModalBtn(ctx, hitRegions, 383, 756, 202, 56, '返回大厅', '#334155', 'go_lobby', 'modal_btn', 19);
    }
    drawModalBtn(ctx, hitRegions, 210, isPlayingScreen ? 842 : 760, 330, 58, '确定 / 继续', '#16a34a', 'close_modal');
  }

  private drawThemePickerModal(
    ctx: CanvasRenderingContext2D,
    hitRegions: HitRegion[],
    currentId: ThemeId
  ): void {
    roundRect(ctx, 84, 326, 582, 620, 26);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#facc15';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fef08a';
    ctx.font = '700 32px Microsoft YaHei, sans-serif';
    ctx.fillText('🎨 选择庄园季节主题', 375, 384);

    THEME_LIST.forEach((th, i) => {
      const y = 446 + i * 130;
      const active = th.id === currentId;
      roundRect(ctx, 122, y, 506, 110, 20);
      ctx.fillStyle = active ? '#1e293b' : '#172033';
      ctx.fill();
      ctx.lineWidth = active ? 3.5 : 2;
      ctx.strokeStyle = active ? '#facc15' : '#475569';
      ctx.stroke();

      // 3 色块预览
      th.previewSwatches.forEach((c, ci) => {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(166 + ci * 28, y + 55, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      });

      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 22px Microsoft YaHei, sans-serif';
      ctx.fillText(th.name, 262, y + 40);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 15px Microsoft YaHei, sans-serif';
      ctx.fillText(th.desc, 262, y + 72);

      drawModalBtn(
        ctx,
        hitRegions,
        486,
        y + 30,
        122,
        50,
        active ? '已使用' : '切换',
        active ? '#16a34a' : th.badgeColor,
        `select_theme:${th.id}`,
        'modal_btn',
        18
      );
    });

    drawModalBtn(ctx, hitRegions, 225, 858, 300, 56, '完成', '#475569', 'close_modal');
  }

  private drawLeaderboardModal(
    ctx: CanvasRenderingContext2D,
    hitRegions: HitRegion[],
    info: ModalRenderContext
  ): void {
    roundRect(ctx, 74, 260, 602, 770, 26);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#38bdf8';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fef08a';
    ctx.font = '700 32px Microsoft YaHei, sans-serif';
    ctx.fillText(`🏆 每日挑战榜 · ${info.dailyDate.slice(5)}`, 375, 318);

    ctx.fillStyle = info.serverConnected ? '#86efac' : '#cbd5e1';
    ctx.font = '600 15px Microsoft YaHei, sans-serif';
    ctx.fillText(
      info.serverConnected ? '● 实时同步 Go 云端排行榜' : '● 当前为离线本地记录（启动 Go 服务可联机排行）',
      375,
      362
    );

    const list = info.leaderboard.slice(0, 8);
    if (list.length === 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '700 20px Microsoft YaHei, sans-serif';
      ctx.fillText('今日暂无人上榜，快来抢下榜一！', 375, 590);
    } else {
      list.forEach((row, idx) => {
        const y = 404 + idx * 62;
        roundRect(ctx, 112, y, 526, 52, 14);
        ctx.fillStyle = idx === 0 ? 'rgba(250, 204, 21, 0.2)' : '#1e293b';
        ctx.fill();

        ctx.textAlign = 'center';
        ctx.fillStyle = idx < 3 ? '#facc15' : '#94a3b8';
        ctx.font = '700 22px GameNum, sans-serif';
        ctx.fillText(String(idx + 1), 146, y + 26);

        ctx.textAlign = 'left';
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 18px Microsoft YaHei, sans-serif';
        ctx.fillText(row.nickname, 184, y + 26);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#fde047';
        ctx.font = '700 16px Microsoft YaHei, sans-serif';
        ctx.fillText('★'.repeat(row.stars), 510, y + 26);
        ctx.fillStyle = '#7dd3fc';
        ctx.font = '700 18px GameNum, sans-serif';
        ctx.fillText(formatSec(row.elapsedSec), 618, y + 26);
      });
    }

    drawModalBtn(ctx, hitRegions, 225, 938, 300, 56, '关闭', '#475569', 'close_modal');
  }

  private drawWinModal(
    ctx: CanvasRenderingContext2D,
    hitRegions: HitRegion[],
    info: ModalRenderContext
  ): void {
    roundRect(ctx, 84, 354, 582, 540, 28);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#22c55e';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 34px Microsoft YaHei, sans-serif';
    ctx.fillText(info.isDailyMode ? '🎉 每日挑战通关！' : '🎉 丰收通关！', 375, 418);

    // 1~3 星评价大星标
    const stars = info.lastWinStars || 3;
    for (let i = 0; i < 3; i++) {
      ctx.font = '700 54px Microsoft YaHei, sans-serif';
      ctx.fillStyle = i < stars ? '#facc15' : '#cbd5e1';
      ctx.lineWidth = 3;
      ctx.strokeStyle = i < stars ? '#b45309' : '#94a3b8';
      const sx = 285 + i * 90;
      ctx.strokeText('★', sx, 492);
      ctx.fillText('★', sx, 492);
    }

    roundRect(ctx, 165, 548, 420, 62, 16);
    ctx.fillStyle = '#ecfdf5';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#86efac';
    ctx.stroke();
    ctx.fillStyle = '#15803d';
    ctx.font = '700 20px Microsoft YaHei, sans-serif';
    const rw =
      info.lastWinRewardDiamonds > 0
        ? `奖励：🪙 +${info.lastWinRewardCoins}   💎 +${info.lastWinRewardDiamonds}`
        : `奖励：🪙 +${info.lastWinRewardCoins}   🔥 连胜 ${info.progression.state.winStreak}`;
    ctx.fillText(rw, 375, 579);

    if (info.isDailyMode) {
      drawModalBtn(ctx, hitRegions, 165, 650, 420, 66, '🏆 查看每日排行榜', '#0284c7', 'open_leaderboard');
      drawModalBtn(ctx, hitRegions, 165, 738, 420, 60, '返回庄园大厅', '#16a34a', 'go_lobby');
    } else {
      const remainAuto = Math.max(0.1, info.winAutoTimerSec).toFixed(1);
      ctx.fillStyle = '#ea580c';
      ctx.font = '700 18px Microsoft YaHei, sans-serif';
      ctx.fillText(`即将自动前往下一关... ${remainAuto}s`, 375, 646);
      drawModalBtn(ctx, hitRegions, 165, 682, 420, 68, '立即前往下一关', '#16a34a', 'next_level');
      drawModalBtn(ctx, hitRegions, 165, 770, 420, 56, '返回大厅地图', '#64748b', 'go_lobby');
    }
  }

  private drawLostReviveModal(
    ctx: CanvasRenderingContext2D,
    hitRegions: HitRegion[],
    remainingTiles: number,
    diamonds: number,
    reviveCount: number
  ): void {
    roundRect(ctx, 84, 374, 582, 500, 28);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#ef4444';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#dc2626';
    ctx.font = '700 34px Microsoft YaHei, sans-serif';
    ctx.fillText('😱 差一点就通关了！', 375, 438);

    roundRect(ctx, 165, 488, 420, 58, 16);
    ctx.fillStyle = '#fef2f2';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fca5a5';
    ctx.stroke();
    ctx.fillStyle = '#991b1b';
    ctx.font = '700 22px Microsoft YaHei, sans-serif';
    ctx.fillText(
      remainingTiles <= 20
        ? `场上仅剩 ${remainingTiles} 颗果蔬即可全清！`
        : `剩余 ${remainingTiles} 颗果蔬，挽留继续挑战！`,
      375,
      517
    );

    ctx.fillStyle = '#475569';
    ctx.font = '600 17px Microsoft YaHei, sans-serif';
    ctx.fillText('挽留复活：腾挪最多 2 辆候车进 VIP 并临时扩 1 槽', 375, 578);

    if (reviveCount === 0) {
      drawModalBtn(ctx, hitRegions, 130, 616, 490, 66, '🎬 看广告免费挽留复活', '#16a34a', 'revive_ad', 'modal_btn', 22);
      drawModalBtn(
        ctx,
        hitRegions,
        130,
        698,
        490,
        58,
        `💎 60 钻石立刻复活（余额 ${diamonds}）`,
        '#0284c7',
        'revive_diamond',
        'modal_btn',
        19
      );
    } else {
      drawModalBtn(
        ctx,
        hitRegions,
        130,
        616,
        490,
        66,
        `💎 60 钻石再次复活（余额 ${diamonds}）`,
        '#0284c7',
        'revive_diamond',
        'modal_btn',
        21
      );
    }

    drawModalBtn(ctx, hitRegions, 150, 774, 215, 54, '重新挑战', '#64748b', 'restart', 'modal_btn', 19);
    drawModalBtn(ctx, hitRegions, 385, 774, 215, 54, '返回大厅', '#334155', 'go_lobby', 'modal_btn', 19);
  }
}
