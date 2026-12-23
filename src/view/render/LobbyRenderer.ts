import type { GameTheme } from '../../config/themeConfig';
import type { DailyChallengeInfo, ProgressionManager } from '../../core/ProgressionManager';
import type { AssetLoader } from '../AssetLoader';
import { drawCarFit, drawKeyIcon, drawModalBtn, drawSnowIcon, roundRect } from './drawUtils';
import { LOGICAL_H, LOGICAL_W, type HitRegion } from './types';

export interface LobbyRenderContext {
  progression: ProgressionManager;
  theme: GameTheme;
  daily: DailyChallengeInfo;
  serverConnected: boolean;
  pulseClock: number;
}

export class LobbyRenderer {
  constructor(private readonly assets: AssetLoader) {}

  render(ctx: CanvasRenderingContext2D, hitRegions: HitRegion[], info: LobbyRenderContext): void {
    const { progression, theme, daily, serverConnected, pulseClock } = info;
    const pState = progression.state;
    const W = LOGICAL_W;
    const H = LOGICAL_H;

    // 1. 主题沉浸式背景渐变 + 装饰光晕
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, theme.lobbyTop);
    bg.addColorStop(0.55, theme.lobbyMid);
    bg.addColorStop(1, theme.lobbyBottom);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      const bx = 90 + ((i * 145) % 620);
      const by = 140 + ((i * 210) % 980) + Math.sin(pulseClock * 0.9 + i) * 14;
      ctx.arc(bx, by, 78 + (i % 3) * 26, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 2. 顶部玩家信息与资源条
    roundRect(ctx, 20, 22, W - 40, 68, 22);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.stroke();

    // 头像圆标
    ctx.fillStyle = theme.badgeColor;
    ctx.beginPath();
    ctx.arc(62, 56, 23, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.font = '700 22px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🚜', 62, 56);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 18px Microsoft YaHei, sans-serif';
    ctx.fillText(pState.nickname, 96, 46);
    ctx.fillStyle = serverConnected ? '#86efac' : '#fde68a';
    ctx.font = '600 12.5px Microsoft YaHei, sans-serif';
    ctx.fillText(serverConnected ? '● Go 云端已连接' : '● 本地离线模式（已自动保存）', 96, 69);

    // 总星数 & 钻石
    roundRect(ctx, 412, 34, 108, 42, 21);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fde047';
    ctx.font = '700 17px GameNum, Microsoft YaHei, sans-serif';
    ctx.fillText(`⭐ ${progression.getTotalStars()}/${progression.getMaxPossibleStars()}`, 466, 56);

    roundRect(ctx, 530, 34, 128, 42, 21);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#38bdf8';
    ctx.stroke();
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(`💎 ${pState.diamonds}`, 594, 56);
    hitRegions.push({ id: 'lobby_shop', kind: 'lobby_btn', x: 530, y: 34, w: 128, h: 42, action: 'open_shop' });

    roundRect(ctx, 666, 34, 48, 42, 14);
    ctx.fillStyle = '#0ea5e9';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 20px Microsoft YaHei, sans-serif';
    ctx.fillText('⚙', 690, 56);
    hitRegions.push({ id: 'lobby_settings', kind: 'lobby_btn', x: 666, y: 34, w: 48, h: 42, action: 'open_settings' });

    // 3. 品牌标题徽章 + 漂浮果蔬装饰
    const titleBob = Math.sin(pulseClock * 2.2) * 5;
    const fruitL = this.assets.getFruit('red');
    const fruitR = this.assets.getFruit('yellow');
    if (fruitL) ctx.drawImage(fruitL, 108, 124 + titleBob, 56, 60);
    if (fruitR) ctx.drawImage(fruitR, 586, 128 - titleBob, 56, 60);
    drawCarFit(ctx, this.assets, 'L', 'R', 'green', 375, 114, 96, 46);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 58px GameTitle, Microsoft YaHei, sans-serif';
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.strokeText('FARM RING', 375, 174);
    ctx.fillStyle = theme.lobbyAccent;
    ctx.fillText('FARM RING', 375, 174);

    // 连胜火焰横牌
    const streakActive = progression.isStreakBuffActive();
    roundRect(ctx, 215, 214, 320, 38, 19);
    ctx.fillStyle = streakActive ? '#b45309' : 'rgba(15, 23, 42, 0.56)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = streakActive ? '#fef08a' : 'rgba(255,255,255,0.28)';
    ctx.stroke();
    ctx.fillStyle = streakActive ? '#fef08a' : '#f1f5f9';
    ctx.font = '700 16.5px Microsoft YaHei, sans-serif';
    ctx.fillText(
      streakActive
        ? `🔥 ${pState.winStreak} 连胜！开局赠「刷新」×1`
        : `🔥 当前连胜 ${pState.winStreak} · 满 3 连胜赠道具`,
      375,
      233.5
    );

    // 4. 中央主线 S 形关卡路径地图卡片 (y=276..898)
    roundRect(ctx, 36, 276, W - 72, 622, 28);
    ctx.fillStyle = 'rgba(248, 250, 252, 0.14)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 20px Microsoft YaHei, sans-serif';
    ctx.fillText('主线庄园路线（圆形环轨 × 矩形高塔）', 375, 312);

    // 生成 12 关 S 形蛇形节点坐标（自底向上的冒险感，或清晰 4 行 × 3 列 S 路径）
    const catalog = progression.catalog.slice(0, 12);
    const nodePos = catalog.map((_, i) => {
      const row = Math.floor(i / 3); // 0..3
      const colInRow = i % 3;
      const col = row % 2 === 0 ? colInRow : 2 - colInRow;
      const x = 165 + col * 210;
      const y = 808 - row * 144;
      return { x, y };
    });

    // 连接路径虚线
    ctx.save();
    ctx.beginPath();
    nodePos.forEach((pt, i) => {
      if (i === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.stroke();
    ctx.lineWidth = 4;
    ctx.setLineDash([10, 12]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // 绘制每个关卡节点
    const curPulse = 1 + Math.sin(pulseClock * 5) * 0.055;
    catalog.forEach((meta, i) => {
      const pt = nodePos[i];
      const unlocked = meta.order <= pState.unlockedOrder;
      const isCurrent = meta.order === pState.unlockedOrder;
      const stars = pState.stars[String(meta.order)] ?? 0;

      ctx.save();
      if (isCurrent) {
        ctx.translate(pt.x, pt.y);
        ctx.scale(curPulse, curPulse);
        ctx.translate(-pt.x, -pt.y);
      }

      const r = isCurrent ? 44 : 38;
      if (isCurrent) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r + 9, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(250, 204, 21, 0.28)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(pt.x, pt.y + 4, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.36)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      if (!unlocked) ctx.fillStyle = '#475569';
      else if (meta.difficulty === 'boss') ctx.fillStyle = '#dc2626';
      else if (meta.difficulty === 'hard') ctx.fillStyle = '#ea580c';
      else if (meta.mode === 'rect') ctx.fillStyle = '#d97706';
      else ctx.fillStyle = '#16a34a';
      ctx.fill();

      ctx.lineWidth = isCurrent ? 4.5 : 3;
      ctx.strokeStyle = isCurrent ? '#fef08a' : unlocked ? '#ffffff' : '#94a3b8';
      ctx.stroke();

      ctx.fillStyle = unlocked ? '#ffffff' : '#cbd5e1';
      ctx.font = '700 24px GameNum, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(unlocked ? String(meta.order) : '🔒', pt.x, pt.y - 9);

      ctx.font = '700 12px Microsoft YaHei, sans-serif';
      ctx.fillStyle = '#fef9c3';
      ctx.fillText(meta.mode === 'rect' ? '⊞高塔' : '◎环轨', pt.x, pt.y + 19);

      // 节点下方标签 / 星级
      roundRect(ctx, pt.x - 46, pt.y + r - 6, 92, 24, 12);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.fill();
      ctx.font = '700 13px Microsoft YaHei, sans-serif';
      if (stars > 0) {
        ctx.fillStyle = '#facc15';
        ctx.fillText('★'.repeat(stars) + '☆'.repeat(3 - stars), pt.x, pt.y + r + 6);
      } else {
        ctx.fillStyle = meta.difficulty === 'boss' ? '#fca5a5' : '#e2e8f0';
        ctx.fillText(meta.tag, pt.x, pt.y + r + 6);
      }

      // 节点右上角迷你机关角标（纯矢量金钥匙 / 蓝雪花 / 紫金 ?）
      const m = meta.mechanics;
      const icons: Array<'key' | 'ice' | 'mys'> = [];
      if (m?.keyLockCount) icons.push('key');
      if (m?.iceCount) icons.push('ice');
      if (m?.mysteryCount) icons.push('mys');
      if (icons.length > 0) {
        const pillW = 12 + icons.length * 18;
        const bx = pt.x + r - pillW / 2 - 2;
        const by = pt.y - r + 4;
        roundRect(ctx, bx, by - 11, pillW, 22, 11);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = '#fde047';
        ctx.stroke();
        icons.forEach((ic, ii) => {
          const ix = bx + 15 + ii * 18;
          if (ic === 'key') {
            drawKeyIcon(ctx, ix, by, 7, '#facc15');
          } else if (ic === 'ice') {
            drawSnowIcon(ctx, ix, by, 6, '#38bdf8');
          } else {
            ctx.fillStyle = '#e879f9';
            ctx.font = '700 14px GameNum, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('?', ix, by + 0.5);
          }
        });
      }

      ctx.restore();

      if (unlocked) {
        hitRegions.push({
          id: `lobby_level_${meta.order}`,
          kind: 'lobby_btn',
          x: pt.x - r - 6,
          y: pt.y - r - 6,
          w: (r + 6) * 2,
          h: (r + 18) * 2,
          action: `start_order:${meta.order}`,
        });
      }
    });

    // 5. 每日同图挑战入口卡 (y=922..1026)
    const todayBest = pState.dailyBest[daily.date];
    roundRect(ctx, 48, 922, W - 96, 102, 22);
    const dailyGrad = ctx.createLinearGradient(48, 922, W - 48, 1024);
    dailyGrad.addColorStop(0, '#5b21b6');
    dailyGrad.addColorStop(1, '#2563eb');
    ctx.fillStyle = dailyGrad;
    ctx.shadowColor = 'rgba(15, 23, 42, 0.35)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 5;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 2.8;
    ctx.strokeStyle = '#fde047';
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#fef08a';
    ctx.font = '700 22px Microsoft YaHei, sans-serif';
    ctx.fillText(`📅 ${daily.title}`, 76, 956);
    ctx.fillStyle = '#e0e7ff';
    ctx.font = '600 15.5px Microsoft YaHei, sans-serif';
    ctx.fillText(
      todayBest
        ? `今日最佳: ${'★'.repeat(todayBest.stars)} · ${todayBest.elapsedSec.toFixed(1)}s`
        : `全服同图随机种子 · 首通奖 💎${daily.rewardDiamond}`,
      76,
      992
    );

    drawModalBtn(ctx, hitRegions, 536, 944, 140, 58, '去挑战', '#f59e0b', 'start_daily', 'lobby_btn', 20);

    // 6. 底部主操作区：开始挑战大按钮 + 排行榜 + 主题换肤
    const curOrder = Math.min(catalog.length, pState.unlockedOrder);
    const playPulseY = Math.sin(pulseClock * 3.5) * 2;
    drawModalBtn(
      ctx,
      hitRegions,
      105,
      1058 + playPulseY,
      540,
      94,
      `▶  开始第 ${curOrder} 关`,
      '#16a34a',
      `start_order:${curOrder}`,
      'lobby_btn',
      34
    );

    drawModalBtn(ctx, hitRegions, 48, 1188, 316, 74, '🏆 每日排行榜', '#0284c7', 'open_leaderboard', 'lobby_btn', 22);
    drawModalBtn(ctx, hitRegions, 386, 1188, 316, 74, `🎨 主题：${theme.name}`, theme.badgeColor, 'open_themes', 'lobby_btn', 22);

    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
    ctx.font = '600 13px Microsoft YaHei, sans-serif';
    ctx.fillText('Farm Ring v2.0 · 持续进化中', 375, 1300);
  }
}
