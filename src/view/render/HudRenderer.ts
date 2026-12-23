import type { GameTheme } from '../../config/themeConfig';
import type { GameController } from '../../core/GameController';
import type { ItemType } from '../../core/types';
import type { AssetLoader } from '../AssetLoader';
import { drawCarFit, roundRect } from './drawUtils';
import type { HitRegion } from './types';

export interface HudRenderOptions {
  debugMode: boolean;
  isDailyMode: boolean;
  campaignOrder?: number;
}

export class HudRenderer {
  constructor(private readonly assets: AssetLoader) {}

  render(
    ctx: CanvasRenderingContext2D,
    gc: GameController,
    theme: GameTheme,
    hitRegions: HitRegion[],
    W: number,
    H: number,
    opts: HudRenderOptions
  ): void {
    const snap = gc.buildSnapshot();
    const cfg = gc.getConfig();
    const fever = gc.getFeverState();

    ctx.save();

    // ---------------- 第 1 排：正式小游戏主 HUD 栏 (y = 10..58) ----------------
    // 1. 返回大厅主页 (x=14..62)
    roundRect(ctx, 14, 10, 48, 48, 14);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#fef08a';
    ctx.font = '700 22px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⌂', 38, 34);
    hitRegions.push({ id: 'btn_home', kind: 'hud_home', x: 14, y: 10, w: 48, h: 48 });

    // 2. 设置按钮 (x=68..116)
    roundRect(ctx, 68, 10, 48, 48, 14);
    ctx.fillStyle = '#0ea5e9';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 22px Microsoft YaHei, sans-serif';
    ctx.fillText('⚙', 92, 34);
    hitRegions.push({ id: 'btn_settings', kind: 'hud_settings', x: 68, y: 10, w: 48, h: 48 });

    // 3. 倍速按钮 (x=122..178)
    roundRect(ctx, 122, 10, 56, 48, 14);
    ctx.fillStyle = snap.speedScale > 1 ? '#ea580c' : '#475569';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 20px GameNum, sans-serif';
    ctx.fillText(`×${snap.speedScale}`, 150, 35);
    hitRegions.push({ id: 'btn_speed', kind: 'hud_speed', x: 122, y: 10, w: 56, h: 48 });

    // 4. 居中关卡牌（正式版隐藏圆形/矩形调试开关；仅 ?debug=1 显示模式切换）
    if (opts.debugMode) {
      const swX = 186;
      const swY = 10;
      const swW = 248;
      const swH = 48;
      const halfW = swW / 2;
      roundRect(ctx, swX, swY, swW, swH, 24);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#f8fafc';
      ctx.stroke();

      const isCirc = snap.mode === 'circular';
      roundRect(ctx, isCirc ? swX + 4 : swX + halfW + 1, swY + 4, halfW - 5, swH - 8, 20);
      ctx.fillStyle = isCirc ? '#16a34a' : '#d97706';
      ctx.fill();

      ctx.font = '700 18px Microsoft YaHei, sans-serif';
      ctx.fillStyle = isCirc ? '#ffffff' : '#cbd5e1';
      ctx.fillText('◎ 圆形', swX + halfW / 2, swY + 25);
      ctx.fillStyle = !isCirc ? '#ffffff' : '#cbd5e1';
      ctx.fillText('⊞ 矩形', swX + halfW * 1.5, swY + 25);

      hitRegions.push({ id: 'btn_mode_circular', kind: 'hud_mode', modeTarget: 'circular', x: swX, y: swY, w: halfW, h: swH });
      hitRegions.push({ id: 'btn_mode_rect', kind: 'hud_mode', modeTarget: 'rect', x: swX + halfW, y: swY, w: halfW, h: swH });
    } else {
      roundRect(ctx, 188, 10, 290, 48, 24);
      ctx.fillStyle = opts.isDailyMode ? '#7c3aed' : 'rgba(15, 23, 42, 0.88)';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = opts.isDailyMode ? '#fde047' : '#f8fafc';
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 20px Microsoft YaHei, sans-serif';
      const modeTag = snap.mode === 'rect' ? '⊞' : '◎';
      const titleText = opts.isDailyMode
        ? `📅 ${cfg.name}`
        : `${modeTag} 主线第 ${opts.campaignOrder ?? snap.modeLevelIndex} 关`;
      ctx.fillText(titleText, 333, 35);
    }

    // 5. 主题快速切换 (x=486..534) 与 钻石商店余额 (x=542..736)
    if (!opts.debugMode) {
      roundRect(ctx, 486, 10, 48, 48, 14);
      ctx.fillStyle = theme.badgeColor;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.font = '700 21px Microsoft YaHei, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('🎨', 510, 34);
      hitRegions.push({ id: 'btn_theme', kind: 'hud_theme', x: 486, y: 10, w: 48, h: 48 });
    }

    const dmX = opts.debugMode ? 444 : 542;
    const dmW = opts.debugMode ? 292 : 194;
    const dmY = 10;
    const dmH = 48;
    roundRect(ctx, dmX, dmY, dmW, dmH, 24);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#38bdf8';
    ctx.stroke();
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '700 20px GameNum, Microsoft YaHei, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`💎 ${snap.diamonds}`, dmX + 14, dmY + 25);

    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(dmX + dmW - 23, dmY + 24, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 20px GameNum, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('+', dmX + dmW - 23, dmY + 24.5);
    hitRegions.push({ id: 'btn_diamond_shop', kind: 'hud_diamond_shop', x: dmX, y: dmY, w: dmW, h: dmH });

    // ---------------- 第 2 排：左余量纯胶囊 + 右 Fever 丰收狂飙能量条 ----------------
    const totalLeftCars =
      snap.remainingParkingCars + snap.parkedVehicles.length + snap.vipVehicles.length + snap.onTrackCount;
    roundRect(ctx, 108, 63, 304, 26, 13);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#64748b';
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 15.5px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`🍎 余 ${snap.remainingTiles}  ·  🚌 车 ${totalLeftCars}`, 260, 76.5);

    // Fever 能量条 (x=422..642)
    const fx = 422;
    const fy = 63;
    const fw = 220;
    const fh = 26;
    roundRect(ctx, fx, fy, fw, fh, 13);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fill();
    const ratio = fever.active ? Math.min(1, fever.remainSec / 7.0) : Math.min(1, fever.charge / 100);
    if (ratio > 0.02) {
      roundRect(ctx, fx + 2, fy + 2, Math.max(18, (fw - 4) * ratio), fh - 4, 11);
      const fGrad = ctx.createLinearGradient(fx, fy, fx + fw, fy);
      fGrad.addColorStop(0, fever.active ? '#ef4444' : theme.feverColorA);
      fGrad.addColorStop(1, theme.feverColorB);
      ctx.fillStyle = fGrad;
      ctx.fill();
    }
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = fever.active ? '#fef08a' : '#94a3b8';
    ctx.stroke();
    ctx.font = '700 13.5px Microsoft YaHei, sans-serif';
    ctx.textAlign = 'center';
    const feverLabel = fever.active
      ? `🔥 狂飙加速 ${fever.remainSec.toFixed(1)}s`
      : `⚡ 丰收能量 ${Math.round(fever.charge)}%`;
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.strokeText(feverLabel, fx + fw / 2, fy + fh / 2 + 0.5);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(feverLabel, fx + fw / 2, fy + fh / 2 + 0.5);

    // ---------------- 底部并排 4 个金色道具按钮 ----------------
    const btnW = 152;
    const btnH = 82;
    const gap = 22;
    const startX = (W - (btnW * 4 + gap * 3)) / 2;
    const btnY = H - btnH - 10;

    const specs: Array<{ type: ItemType; title: string }> = [
      { type: 'Refresh', title: '刷新' },
      { type: 'VipRemove', title: '消除' },
      { type: 'Sort', title: '排序' },
      { type: 'RainbowCar', title: '万能车' },
    ];

    specs.forEach((sp, idx) => {
      const bx = startX + idx * (btnW + gap);
      const st = snap.itemStates[sp.type];
      const exhausted = st.usedInLevel >= st.maxPerLevel;
      const isSelected =
        (sp.type === 'VipRemove' && snap.selectionMode === 'vip') ||
        (sp.type === 'RainbowCar' && snap.selectionMode === 'rainbow');

      ctx.save();
      if (exhausted) ctx.globalAlpha = 0.52;

      ctx.font = '700 21px GameNum, Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4.6;
      ctx.strokeStyle = '#3f2e18';
      ctx.strokeText(`${st.usedInLevel}/${st.maxPerLevel}`, bx + btnW / 2, btnY - 12);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${st.usedInLevel}/${st.maxPerLevel}`, bx + btnW / 2, btnY - 12);

      roundRect(ctx, bx, btnY + 4, btnW, btnH - 2, 16);
      ctx.fillStyle = '#b45309';
      ctx.fill();

      roundRect(ctx, bx, btnY, btnW, btnH - 6, 16);
      const goldGrad = ctx.createLinearGradient(bx, btnY, bx, btnY + btnH);
      goldGrad.addColorStop(0, isSelected ? '#fef08a' : '#fde047');
      goldGrad.addColorStop(1, isSelected ? '#f59e0b' : '#eab308');
      ctx.fillStyle = goldGrad;
      ctx.fill();
      ctx.lineWidth = isSelected ? 4 : 3;
      ctx.strokeStyle = isSelected ? '#ef4444' : '#78350f';
      ctx.stroke();

      if (sp.type === 'Refresh') {
        drawCarFit(ctx, this.assets, 'S', 'UR', 'red', bx + 78, btnY + 28, 72, 46);
        ctx.font = '700 28px Microsoft YaHei, sans-serif';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#14532d';
        ctx.strokeText('⟳', bx + 46, btnY + 32);
        ctx.fillStyle = '#4ade80';
        ctx.fillText('⟳', bx + 46, btnY + 32);
      } else if (sp.type === 'VipRemove') {
        drawCarFit(ctx, this.assets, 'L', 'UL', 'blue', bx + 76, btnY + 26, 86, 50);
        ctx.font = '700 22px GameTitle, sans-serif';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#0f172a';
        ctx.strokeText('vip', bx + btnW / 2, btnY + 38);
        ctx.fillStyle = '#ffffff';
        ctx.fillText('vip', bx + btnW / 2, btnY + 38);
      } else if (sp.type === 'Sort') {
        const fruitA = this.assets.getFruit('orange');
        const fruitB = this.assets.getFruit('cyan');
        if (fruitA) ctx.drawImage(fruitA, bx + 80, btnY + 7, 32, 32);
        if (fruitB) ctx.drawImage(fruitB, bx + 95, btnY + 19, 32, 32);
        ctx.font = '700 26px Microsoft YaHei, sans-serif';
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = '#14532d';
        ctx.strokeText('⇄', bx + 50, btnY + 28);
        ctx.fillStyle = '#38bdf8';
        ctx.fillText('⇄', bx + 50, btnY + 28);
      } else {
        drawCarFit(ctx, this.assets, 'M', 'UR', 'rainbow', bx + 76, btnY + 28, 80, 48);
        ctx.font = '700 20px Microsoft YaHei, sans-serif';
        ctx.fillStyle = '#fef08a';
        ctx.fillText('★', bx + 112, btnY + 20);
      }

      ctx.font = '700 24px Microsoft YaHei, sans-serif';
      ctx.lineWidth = 5.5;
      ctx.strokeStyle = '#451a03';
      ctx.strokeText(sp.title, bx + btnW / 2, btnY + btnH - 16);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(sp.title, bx + btnW / 2, btnY + btnH - 16);

      if (!exhausted) {
        const badgeX = bx + btnW - 5;
        const badgeY = btnY + 1;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, 16, 0, Math.PI * 2);
        if (st.charges > 0) ctx.fillStyle = '#16a34a';
        else if (!st.freeUnlockedInLevel) ctx.fillStyle = st.freeUnlockMethod === 'share' ? '#22c55e' : '#0ea5e9';
        else ctx.fillStyle = '#475569';
        ctx.fill();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 16px Microsoft YaHei, sans-serif';
        const tag =
          st.charges > 0
            ? String(st.charges)
            : !st.freeUnlockedInLevel
            ? st.freeUnlockMethod === 'share'
              ? '转'
              : '赏'
            : '+';
        ctx.fillText(tag, badgeX, badgeY + 1);
      }

      ctx.restore();

      hitRegions.push({
        id: `item_${sp.type}`,
        kind: 'item',
        x: bx,
        y: btnY - 14,
        w: btnW,
        h: btnH + 16,
        itemType: sp.type,
      });
    });

    ctx.restore();
  }
}
