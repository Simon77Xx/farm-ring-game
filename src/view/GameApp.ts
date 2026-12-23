import {
  createDailyChallengeLevel,
  getLevelById,
  getLevelByModeAndIndex,
} from '../config/levels';
import type { ThemeId } from '../config/themeConfig';
import { GameController } from '../core/GameController';
import { BrowserHostAdapter } from '../core/HostAdapter';
import {
  ProgressionManager,
  computeDailyChallengeLocal,
  evaluateStars,
  type DailyChallengeInfo,
} from '../core/ProgressionManager';
import type { BoardMode, CapacityPolicy, ItemType } from '../core/types';
import { ApiClient, type LeaderboardEntry } from '../net/ApiClient';
import { AnimRegistry } from './AnimRegistry';
import { AssetLoader } from './AssetLoader';
import { AudioEngine } from './AudioEngine';
import { CanvasRenderer, type ActiveModal, type AppScreen } from './CanvasRenderer';

export interface MountOptions {
  initialScreen?: AppScreen;
  debugMode?: boolean;
  initialLevelId?: number;
  initialMode?: BoardMode;
}

export class GameApp {
  readonly host = new BrowserHostAdapter();
  readonly core = new GameController(this.host);
  readonly progression = new ProgressionManager();
  readonly api = new ApiClient();
  readonly assets = new AssetLoader();
  readonly animRegistry = new AnimRegistry();
  readonly sound = new AudioEngine();
  readonly renderer: CanvasRenderer;

  private ctx: CanvasRenderingContext2D;
  private rafId = 0;
  private lastTime = 0;
  private mounted = false;
  private winAutoTimer = 0;
  private screen: AppScreen = 'lobby';
  private debugMode = false;

  private currentOrder = 1;
  private isDailyMode = false;
  private dailyInfo: DailyChallengeInfo = computeDailyChallengeLocal();
  private leaderboard: LeaderboardEntry[] = [];
  private ftueStepsDone = 0;
  private prevFeverActive = false;

  private lastWinStars = 3;
  private lastWinRewardCoins = 0;
  private lastWinRewardDiamonds = 0;
  private onStatsUpdate?: () => void;

  constructor(private readonly canvas: HTMLCanvasElement, onStatsUpdate?: () => void) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.onStatsUpdate = onStatsUpdate;
    this.renderer = new CanvasRenderer(this.assets, this.animRegistry);
    this.applyAudioPrefs();
    this.renderer.setTheme(this.progression.state.themeId);
    this.syncLocalLeaderboard();
  }

  getScreen(): AppScreen {
    return this.screen;
  }

  private applyAudioPrefs(): void {
    const a = this.progression.state.audio;
    this.sound.setBgmEnabled(a.bgmEnabled);
    this.sound.setSfxEnabled(a.sfxEnabled);
    this.sound.setHapticEnabled(a.hapticEnabled);
    this.host.setHapticEnabled(a.hapticEnabled);
  }

  private syncLocalLeaderboard(): void {
    const todayBest = this.progression.state.dailyBest[this.dailyInfo.date];
    if (todayBest) {
      this.leaderboard = [
        {
          playerId: this.progression.state.playerId || 'local',
          nickname: this.progression.state.nickname,
          stars: todayBest.stars,
          elapsedSec: todayBest.elapsedSec,
          usedItems: todayBest.usedItems,
          submittedAt: Date.now(),
        },
      ];
    } else {
      this.leaderboard = [];
    }
  }

  async mount(
    initialLevelId = 1,
    initialMode?: BoardMode,
    options?: MountOptions
  ): Promise<void> {
    if (this.mounted) return;
    this.mounted = true;
    this.debugMode = Boolean(options?.debugMode);

    this.drawLoading(0);
    await this.assets.loadAll((r) => this.drawLoading(r));

    this.bindCoreEvents();
    this.bindInput();
    this.bindVisibilityPause();

    // 初始化默认局（即使在大厅也保持 core 有效，方便无闪烁切入和快照）
    const cfg = initialMode
      ? getLevelByModeAndIndex(initialMode, initialLevelId)
      : getLevelById(initialLevelId);
    this.core.loadLevel(cfg);
    this.core.setDiamondsDirect(this.progression.state.diamonds);
    this.screen = options?.initialScreen ?? 'lobby';
    if (this.screen === 'playing' && cfg.levelId === 1 && !this.progression.state.ftueCompleted) {
      this.ftueStepsDone = 0;
    }

    // 异步连接 Go 后端（失败或 github.io 纯静态环境下静默降级为离线模式）
    void this.bootstrapRemoteBackend();

    this.lastTime = performance.now();
    const loop = (now: number) => {
      if (!this.mounted) return;
      const rawDt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
      this.lastTime = now;

      this.updateModalTimers(rawDt);
      this.updateAutoLevelTransition(rawDt);

      if (this.screen === 'lobby') {
        this.renderer.updateVisuals(rawDt, 0);
        this.renderer.renderLobby(
          this.ctx,
          this.core,
          this.progression,
          { daily: this.dailyInfo, serverConnected: this.api.connected },
          {
            winAutoTimerSec: 0,
            lastWinStars: this.lastWinStars,
            lastWinRewardCoins: this.lastWinRewardCoins,
            lastWinRewardDiamonds: this.lastWinRewardDiamonds,
            isDailyMode: false,
            dailyDate: this.dailyInfo.date,
            leaderboard: this.leaderboard,
            serverConnected: this.api.connected,
          }
        );
      } else {
        const modalOpen = this.renderer.getActiveModal().type !== 'none';
        const isRunning = this.core.getStatus() === 'Running' && !modalOpen;
        const scaledDt = isRunning ? rawDt * this.core.getSpeedScale() : 0;

        if (!modalOpen) {
          this.core.tick(rawDt);
        }
        this.animRegistry.update(scaledDt);
        this.renderer.updateVisuals(rawDt, scaledDt);
        const showFtue =
          !this.isDailyMode &&
          !this.debugMode &&
          this.currentOrder === 1 &&
          this.core.getConfig().levelId === 1 &&
          !this.progression.state.ftueCompleted
            ? this.ftueStepsDone
            : undefined;
        this.renderer.render(this.ctx, this.core, this.progression, {
          debugMode: this.debugMode,
          isDailyMode: this.isDailyMode,
          campaignOrder: this.currentOrder,
          showFtueStepsDone: showFtue,
          winAutoTimerSec: this.winAutoTimer,
          lastWinStars: this.lastWinStars,
          lastWinRewardCoins: this.lastWinRewardCoins,
          lastWinRewardDiamonds: this.lastWinRewardDiamonds,
          dailyDate: this.dailyInfo.date,
          leaderboard: this.leaderboard,
          serverConnected: this.api.connected,
        });
      }

      this.onStatsUpdate?.();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  private async bootstrapRemoteBackend(): Promise<void> {
    const devId = ProgressionManager.getOrCreateDeviceId();
    const remote = await this.api.connectAndLogin(devId, this.progression.state.nickname);
    if (!remote) return;
    this.progression.mergeRemoteProfile(remote);
    this.renderer.setTheme(this.progression.state.themeId);
    this.core.setDiamondsDirect(this.progression.state.diamonds);

    const levels = await this.api.fetchLevels();
    if (levels) this.progression.setCatalog(levels);

    const dailyRes = await this.api.fetchDaily(this.dailyInfo.date);
    if (dailyRes) {
      this.dailyInfo = dailyRes.daily;
      this.leaderboard = dailyRes.leaderboard;
    }
  }

  unmount(): void {
    this.mounted = false;
    cancelAnimationFrame(this.rafId);
    this.sound.stopBgm();
    this.animRegistry.stopAllAndInvalidate();
    this.renderer.clearEffects();
    this.core.dispose();
  }

  goToLobby(): void {
    this.animRegistry.stopAllAndInvalidate();
    this.renderer.clearEffects();
    this.renderer.setActiveModal({ type: 'none' });
    this.winAutoTimer = 0;
    this.isDailyMode = false;
    this.screen = 'lobby';
    this.sound.playClick();
  }

  startCampaignOrder(order: number): void {
    const meta = this.progression.getMetaByOrder(order) ?? this.progression.catalog[0];
    if (!meta) return;
    this.isDailyMode = false;
    this.currentOrder = meta.order;
    this.screen = 'playing';
    this.switchLevel(meta.levelId, undefined, meta.mechanics);
    if (meta.order === 1 && !this.progression.state.ftueCompleted) {
      this.ftueStepsDone = 0;
    }
    if (this.progression.isStreakBuffActive()) {
      this.core.applyWinStreakBuff();
      this.renderer.showBanner(`🔥 ${this.progression.state.winStreak}连胜加持：开局赠「刷新」×1！`, 2.2);
    }
    void this.api.trackEvent('level_start', meta.levelId, meta.mode, { order: meta.order });
  }

  startDailyChallenge(): void {
    this.isDailyMode = true;
    this.screen = 'playing';
    const cfg = createDailyChallengeLevel(this.dailyInfo.mode, this.dailyInfo.seed, this.dailyInfo.date);
    this.animRegistry.stopAllAndInvalidate();
    this.renderer.clearEffects();
    this.renderer.setActiveModal({ type: 'none' });
    this.winAutoTimer = 0;
    this.prevFeverActive = false;
    this.core.loadLevel(cfg);
    this.core.setDiamondsDirect(this.progression.state.diamonds);
    this.renderer.showLevelIntro(`📅 ${this.dailyInfo.title}`, '全服同图随机种子 · 冲刺三星榜首', 1.8);
    void this.api.trackEvent('daily_start', cfg.levelId, cfg.mode, { date: this.dailyInfo.date });
  }

  switchMode(mode: BoardMode, modeLevelIndex = 1): void {
    const cfg = getLevelByModeAndIndex(mode, modeLevelIndex);
    this.isDailyMode = false;
    const found = this.progression.getMetaByLevelId(cfg.levelId);
    if (found) this.currentOrder = found.order;
    this.switchLevel(cfg.levelId);
  }

  switchLevel(
    levelId: number,
    policy?: CapacityPolicy,
    mechanicsOverride?: import('../core/types').LevelMechanicsConfig
  ): void {
    const baseCfg = getLevelById(levelId);
    const found = this.progression.getMetaByLevelId(levelId);
    const mech = mechanicsOverride ?? found?.mechanics;
    const cfg = mech ? { ...baseCfg, mechanics: mech } : baseCfg;
    this.animRegistry.stopAllAndInvalidate();
    this.renderer.clearEffects();
    this.renderer.setActiveModal({ type: 'none' });
    this.winAutoTimer = 0;
    this.prevFeverActive = false;
    this.core.loadLevel(cfg, policy ?? this.core.getCapacityPolicy());
    this.core.setDiamondsDirect(this.progression.state.diamonds);

    if (found) this.currentOrder = found.order;

    const mechHint: string[] = [];
    if (mech?.keyLockCount) mechHint.push(`🔑钥匙锁链×${mech.keyLockCount}`);
    if (mech?.iceCount) mechHint.push(`❄冰冻果蔬×${mech.iceCount}`);
    if (mech?.mysteryCount) mechHint.push(`?盲盒车×${mech.mysteryCount}`);
    const mechSub = mechHint.length > 0 ? `本关机关：${mechHint.join(' · ')}` : '';

    const mIdx = cfg.modeLevelIndex ?? 1;
    const isRect = cfg.mode === 'rect';
    if (mechHint.length > 0 && found?.difficulty === 'boss') {
      this.renderer.showLevelIntro(`👑 第 ${found.order} 关 · ${found.tag}`, mechSub, 2.0);
    } else if (mechHint.length > 0) {
      this.renderer.showLevelIntro(`⚡ 主线第 ${found?.order ?? mIdx} 关 · ${found?.tag ?? cfg.name}`, mechSub, 1.9);
    } else if (mIdx === 2) {
      this.renderer.showLevelIntro(
        isRect ? '🔥 矩形高塔 · 难度飙升！' : '🔥 九色环轨 · 难度飙升！',
        isRect ? '三弯蛇道 · 4层异色高塔 · 满格9色车阵' : '满格9色车阵 · 6圈大果持续续补',
        1.6
      );
    }
  }

  restartLevel(): void {
    if (this.isDailyMode) {
      this.startDailyChallenge();
      return;
    }
    this.progression.recordLevelLoss();
    void this.syncRemoteProfile();
    this.switchLevel(this.core.getConfig().levelId);
  }

  setTheme(themeId: ThemeId): void {
    this.progression.setTheme(themeId);
    this.renderer.setTheme(themeId);
    this.sound.playClick();
    void this.syncRemoteProfile();
  }

  private async syncRemoteProfile(): Promise<void> {
    if (!this.api.connected) return;
    await this.api.syncProfile({
      nickname: this.progression.state.nickname,
      themeId: this.progression.state.themeId,
      unlockedOrder: this.progression.state.unlockedOrder,
      winStreak: this.progression.state.winStreak,
      bestStreak: this.progression.state.bestStreak,
      diamonds: this.progression.state.diamonds,
      coins: this.progression.state.coins,
      stars: this.progression.state.stars,
    });
  }

  private updateAutoLevelTransition(rawDt: number): void {
    if (this.screen !== 'playing' || this.isDailyMode) return;
    if (this.core.getStatus() === 'Won' && this.winAutoTimer > 0) {
      this.winAutoTimer = Math.max(0, this.winAutoTimer - rawDt);
      if (this.winAutoTimer === 0) {
        const nextMeta = this.progression.getNextLevelMeta(this.currentOrder);
        if (nextMeta) {
          this.startCampaignOrder(nextMeta.order);
        } else {
          this.goToLobby();
        }
      }
    }
  }

  private updateModalTimers(rawDt: number): void {
    const m = this.renderer.getActiveModal();
    if (m.type === 'unlock_prompt' && m.watchingProgress !== undefined) {
      m.watchingProgress += rawDt / 1.05;
      if (m.watchingProgress >= 1) {
        this.completeUnlockPrompt(m);
      }
    }
  }

  private completeUnlockPrompt(m: Extract<ActiveModal, { type: 'unlock_prompt' }>): void {
    this.renderer.setActiveModal({ type: 'none' });
    if (m.purpose === 'revive') {
      const rv = this.core.reviveFromLost();
      if (rv.ok) {
        this.sound.playRevive();
        this.host.triggerHaptic('medium');
        this.renderer.spawnBurst(375, 760, '#4ade80', 22);
        this.renderer.showBanner(`挽留成功！腾挪 ${rv.movedToVip} 辆进 VIP${rv.expanded ? ' 并扩 1 槽' : ''}`, 2.2);
        void this.api.trackEvent('revive_ad', this.core.getConfig().levelId, this.core.getMode());
      }
      return;
    }

    if (m.purpose === 'expand_slot') {
      if (this.core.unlockExtraParkingSlotByAd()) {
        this.sound.playItem();
        this.renderer.showBanner('当前关已临时解锁额外候车槽 +1！', 1.8);
      }
      return;
    }

    if (m.purpose === 'item_free' && m.itemType) {
      const res = this.core.unlockItemFreeOnce(m.itemType);
      if (res.ok) {
        this.sound.playItem();
        this.renderer.showBanner(res.detail, 1.6);
        this.triggerItem(m.itemType);
      }
    }
  }

  private drawLoading(ratio: number): void {
    const W = CanvasRenderer.LOGICAL_W;
    const H = CanvasRenderer.LOGICAL_H;
    this.ctx.fillStyle = '#143824';
    this.ctx.fillRect(0, 0, W, H);
    this.ctx.fillStyle = '#bef264';
    this.ctx.font = '700 44px GameTitle, Microsoft YaHei, sans-serif';
    this.ctx.textAlign = 'center';
    this.ctx.fillText('FARM RING', W / 2, H / 2 - 58);
    this.ctx.fillStyle = '#e2f8d4';
    this.ctx.font = '700 22px Microsoft YaHei, sans-serif';
    this.ctx.fillText('正在加载 9 色果蔬与 3D 车模图集...', W / 2, H / 2 - 8);
    this.ctx.fillStyle = 'rgba(255,255,255,0.18)';
    this.ctx.fillRect(160, H / 2 + 24, 430, 18);
    this.ctx.fillStyle = '#84cc16';
    this.ctx.fillRect(160, H / 2 + 24, 430 * ratio, 18);
  }

  private bindCoreEvents(): void {
    const isAlive = () => this.mounted;

    this.core.bus.subscribe('vehicleDispatched', () => {
      this.sound.playDispatch();
      this.host.triggerHaptic('light');
      this.renderer.dismissLevelIntro();
      if (!this.isDailyMode && this.currentOrder === 1 && !this.progression.state.ftueCompleted) {
        this.ftueStepsDone += 1;
        if (this.ftueStepsDone >= 3) {
          this.progression.setFtueCompleted();
          this.renderer.showBanner('🎉 上手成功！继续清空全场吧', 1.8);
        }
      }
    }, isAlive);

    this.core.bus.subscribe('vehicleBlocked', (ev) => {
      this.sound.playBlocked();
      this.host.triggerHaptic('medium');
      this.renderer.triggerBlockedShake(ev.vehicleId, ev.dir);
    }, isAlive);

    this.core.bus.subscribe('tileCollected', (ev) => {
      const fever = this.core.getFeverState().active;
      this.sound.playCollect(ev.combo, fever);
      const center = this.core.getBoard().getEffectCenter();
      this.renderer.spawnFlyFruit(ev.color, ev.fromPos, ev.vehicleId, ev.toPos, ev.combo, center, fever);
    }, isAlive);

    this.core.bus.subscribe('feverChanged', (ev) => {
      if (ev.active && !this.prevFeverActive) {
        this.prevFeverActive = true;
        this.sound.playFeverStart();
        this.host.triggerHaptic('heavy');
        this.renderer.triggerScreenShake(6, 0.25);
        this.renderer.spawnFloatText('🔥 丰收狂飙加速！', 375, 290, '#fde047', 30);
        this.renderer.spawnBurst(375, 360, '#f59e0b', 22);
      } else if (!ev.active) {
        this.prevFeverActive = false;
      }
    }, isAlive);

    this.core.bus.subscribe('keyCollected', (ev) => {
      this.sound.playUnlockChain();
      this.host.triggerHaptic('heavy');
      for (const target of ev.unlockedTargets) {
        this.renderer.spawnKeyFly(ev.fromPos, target.pos);
        this.renderer.spawnFloatText('铁链已解锁!', target.pos.x, target.pos.y - 26, '#fde047', 22);
      }
      this.renderer.showBanner('已收集钥匙果，对应锁链车已解锁！', 1.9);
    }, isAlive);

    this.core.bus.subscribe('tileThawed', (ev) => {
      this.sound.playIceCrack();
      this.renderer.spawnIceBreak(ev.pos.x, ev.pos.y);
    }, isAlive);

    this.core.bus.subscribe('mysteryRevealed', (ev) => {
      this.sound.playMysteryReveal();
      this.renderer.spawnBurst(ev.pos.x, ev.pos.y, '#e879f9', 14);
      this.renderer.spawnFloatText('盲盒揭晓!', ev.pos.x, ev.pos.y - 24, '#f5d0fe', 20);
    }, isAlive);

    this.core.bus.subscribe('tileSpawned', (ev) => {
      this.renderer.triggerSpawnerFlash(ev.laneIndex, ev.spawnerPos, ev.color);
    }, isAlive);

    this.core.bus.subscribe('vehicleExitedFull', (ev) => {
      this.sound.playFullExit();
      this.host.triggerHaptic('light');
      this.renderer.spawnBurst(ev.pos.x, ev.pos.y, '#facc15', 14);
      this.renderer.spawnFloatText('满载出发!', ev.pos.x, ev.pos.y - 20, '#86efac', 22);
    }, isAlive);

    this.core.bus.subscribe('vipVehicleActivated', (ev) => {
      this.sound.playFullExit();
      this.host.triggerHaptic('medium');
      this.renderer.spawnBurst(ev.fromPos.x, ev.fromPos.y, '#f59e0b', 16);
      this.renderer.spawnFloatText(
        ev.directToTrack ? 'VIP 直出收果!' : '进入 VIP 专位!',
        ev.fromPos.x,
        ev.fromPos.y - 22,
        '#fef08a',
        22
      );
    }, isAlive);

    this.core.bus.subscribe('rainbowVehicleActivated', (ev) => {
      this.sound.playRainbow();
      this.host.triggerHaptic('medium');
      this.renderer.spawnBurst(ev.fromPos.x, ev.fromPos.y, '#f472b6', 18);
      this.renderer.spawnFloatText('炫彩万能车!', ev.fromPos.x, ev.fromPos.y - 24, '#fbcfe8', 24);
    }, isAlive);

    this.core.bus.subscribe('boardSorted', () => {
      this.sound.playItem();
      const center = this.core.getBoard().getEffectCenter();
      this.renderer.spawnBurst(center.x, center.y - 20, '#38bdf8', 16);
    }, isAlive);

    this.core.bus.subscribe('refillPlanned', ({ plan }) => {
      this.animRegistry.registerRefillGroup(plan.levelGen, plan.token, plan.moves, 0.24, (gen, tok, taskId) => {
        this.core.onAnimTaskFinished(gen, tok, taskId);
      });
    }, isAlive);

    this.core.bus.subscribe('animGroupClosed', (ev) => {
      if (ev.reason !== 'Completed') {
        this.animRegistry.stopAndSnapGroup(ev.token);
      }
    }, isAlive);

    this.core.bus.subscribe('itemUsed', (ev) => {
      this.sound.playItem();
      this.renderer.showBanner(ev.detail, 1.5);
    }, isAlive);

    this.core.bus.subscribe('diamondsChanged', (ev) => {
      this.progression.syncDiamonds(ev.diamonds);
      void this.syncRemoteProfile();
    }, isAlive);

    this.core.bus.subscribe('gameStatusChanged', (ev) => {
      if (ev.status === 'Won') {
        this.sound.playWin();
        this.host.triggerHaptic('heavy');
        const elapsed = this.core.getElapsedSec();
        const used = this.core.getUsedItems();
        const target = this.isDailyMode
          ? this.dailyInfo.targetTimeSec
          : this.core.getConfig().mode === 'rect'
          ? 110
          : 95;
        this.lastWinStars = evaluateStars(elapsed, used, target);

        if (this.isDailyMode) {
          const firstToday = this.progression.recordDailyWin(
            this.dailyInfo.date,
            this.lastWinStars as 1 | 2 | 3,
            elapsed,
            used,
            this.dailyInfo.rewardDiamond
          );
          this.lastWinRewardCoins = firstToday ? 200 : 60;
          this.lastWinRewardDiamonds = firstToday ? this.dailyInfo.rewardDiamond : 0;
          this.core.setDiamondsDirect(this.progression.state.diamonds);
          this.syncLocalLeaderboard();
          void this.submitDailyScoreRemote(elapsed, used);
        } else {
          const rw = this.progression.recordLevelWin(this.currentOrder, this.lastWinStars as 1 | 2 | 3);
          this.lastWinRewardCoins = rw.rewardCoins;
          this.lastWinRewardDiamonds = rw.rewardDiamonds;
          this.core.setDiamondsDirect(this.progression.state.diamonds);
          this.winAutoTimer = 3.2;
          void this.syncRemoteProfile();
          void this.api.trackEvent('level_win', this.core.getConfig().levelId, this.core.getMode(), {
            stars: this.lastWinStars,
            elapsedSec: Number(elapsed.toFixed(1)),
          });
        }
        this.renderer.spawnBurst(240, 320, '#facc15', 22);
        this.renderer.spawnBurst(510, 320, '#4ade80', 22);
      } else if (ev.status === 'Lost') {
        this.sound.playLose();
        this.host.triggerHaptic('heavy');
        void this.api.trackEvent('level_lost', this.core.getConfig().levelId, this.core.getMode(), {
          remaining: this.core.getBoard().remainingCount(),
        });
      }
    }, isAlive);

    this.core.bus.subscribe('stateRestored', () => {
      this.animRegistry.stopAllAndInvalidate();
      this.renderer.clearEffects();
      this.renderer.setActiveModal({ type: 'none' });
      this.renderer.showBanner('已从存档恢复当前进度！', 1.6);
    }, isAlive);
  }

  private async submitDailyScoreRemote(elapsed: number, used: number): Promise<void> {
    if (!this.api.connected) return;
    const res = await this.api.submitDailyScore({
      date: this.dailyInfo.date,
      stars: this.lastWinStars,
      elapsedSec: Math.max(5, Number(elapsed.toFixed(2))),
      usedItems: used,
    });
    if (res) {
      this.leaderboard = res.leaderboard;
    }
    await this.syncRemoteProfile();
  }

  private bindInput(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      this.sound.unlockAndStartBgm();
      const rect = this.canvas.getBoundingClientRect();
      const lx = ((e.clientX - rect.left) / rect.width) * CanvasRenderer.LOGICAL_W;
      const ly = ((e.clientY - rect.top) / rect.height) * CanvasRenderer.LOGICAL_H;
      this.handleLogicalClick(lx, ly);
    });
  }

  handleLogicalClick(lx: number, ly: number): boolean {
    const regions = this.renderer.getHitRegions();
    const modal = this.renderer.getActiveModal();

    if (modal.type !== 'none' || (this.screen === 'playing' && this.core.getStatus() !== 'Running')) {
      for (let i = regions.length - 1; i >= 0; i--) {
        const r = regions[i];
        if (r.kind === 'modal_btn' && lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h) {
          this.handleModalAction(r.action ?? '');
          return true;
        }
      }
      return false;
    }

    if (this.screen === 'lobby') {
      for (let i = regions.length - 1; i >= 0; i--) {
        const r = regions[i];
        if (r.kind === 'lobby_btn' && lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h) {
          this.handleLobbyAction(r.action ?? '');
          return true;
        }
      }
      return false;
    }

    for (let i = regions.length - 1; i >= 0; i--) {
      const r = regions[i];
      if (lx < r.x || lx > r.x + r.w || ly < r.y || ly > r.y + r.h) continue;
      switch (r.kind) {
        case 'hud_home':
          this.goToLobby();
          return true;
        case 'hud_theme':
          this.sound.playClick();
          this.renderer.setActiveModal({ type: 'theme_picker' });
          return true;
        case 'hud_mode':
          if (r.modeTarget && r.modeTarget !== this.core.getMode()) {
            this.sound.playItem();
            this.switchMode(r.modeTarget, 1);
          }
          return true;
        case 'hud_speed':
          this.core.setSpeedScale(this.core.getSpeedScale() > 1 ? 1 : 2);
          this.sound.playItem();
          this.renderer.showBanner(`已切换至 ×${this.core.getSpeedScale()} 倍速`, 1.0);
          return true;
        case 'hud_settings':
          this.sound.playClick();
          this.renderer.setActiveModal({ type: 'settings' });
          return true;
        case 'hud_diamond_shop':
          this.sound.playClick();
          this.renderer.setActiveModal({ type: 'diamond_shop' });
          return true;
        case 'item':
          if (r.itemType) this.triggerItem(r.itemType);
          return true;
        case 'expand_slot':
          this.renderer.setActiveModal({
            type: 'unlock_prompt',
            purpose: 'expand_slot',
            method: 'ad',
            title: '观看激励广告扩容车位',
            desc: '本关临时解锁额外候车槽 +1（下一关恢复 5 槽）',
          });
          return true;
        case 'vip_slot':
        case 'parking_slot':
          if (r.vehicleId !== undefined) {
            const res = this.core.clickParkedVehicle(r.vehicleId);
            if (res.ok) {
              this.sound.playDispatch();
            } else {
              this.sound.playBlocked();
              this.renderer.triggerBlockedShake(r.vehicleId, 'R');
            }
          }
          return true;
        case 'dispatch_car':
          if (r.vehicleId !== undefined) {
            const res = this.core.clickDispatchVehicle(r.vehicleId);
            if (!res.ok && res.reason === 'locked_by_key') {
              this.renderer.showBanner('🔒 请先收集上方带 🔑 钥匙的果蔬解锁！', 1.6);
            } else if (!res.ok && res.reason === 'parking_slots_full') {
              this.sound.playBlocked();
              this.renderer.showBanner('候车槽已满！可看广告扩容或使用道具', 1.3);
            } else if (!res.ok && res.reason === 'track_capacity_full') {
              this.sound.playBlocked();
              this.renderer.showBanner('当前轨道已满，请稍候', 1.0);
            }
          }
          return true;
      }
    }

    if (this.core.getSelectionMode() !== 'none') {
      this.core.setSelectionMode('none');
      this.renderer.showBanner('已取消选车模式', 1.0);
    }
    return false;
  }

  private handleLobbyAction(action: string): void {
    this.sound.playClick();
    if (action.startsWith('start_order:')) {
      const order = Number(action.slice('start_order:'.length)) || 1;
      this.startCampaignOrder(order);
    } else if (action === 'start_daily') {
      this.startDailyChallenge();
    } else if (action === 'open_leaderboard') {
      this.openLeaderboardModal();
    } else if (action === 'open_themes') {
      this.renderer.setActiveModal({ type: 'theme_picker' });
    } else if (action === 'open_settings') {
      this.renderer.setActiveModal({ type: 'settings' });
    } else if (action === 'open_shop') {
      this.renderer.setActiveModal({ type: 'diamond_shop' });
    }
  }

  private openLeaderboardModal(): void {
    this.renderer.setActiveModal({ type: 'leaderboard' });
    if (this.api.connected) {
      void this.api.fetchDaily(this.dailyInfo.date).then((res) => {
        if (res) this.leaderboard = res.leaderboard;
      });
    } else {
      this.syncLocalLeaderboard();
    }
  }

  private triggerItem(type: ItemType): void {
    const res = this.core.executeItem(type);
    if (res.ok) {
      if (res.needTarget) {
        this.sound.playItem();
        this.renderer.showBanner(res.detail, 2.2);
      }
      return;
    }

    const st = this.core.getItemState(type);
    if (res.needUnlock === 'free') {
      const isShare = st.freeUnlockMethod === 'share';
      this.renderer.setActiveModal({
        type: 'unlock_prompt',
        purpose: 'item_free',
        method: st.freeUnlockMethod,
        itemType: type,
        title: isShare ? `转发免费解锁「${st.displayName}」` : `看广告免费解锁「${st.displayName}」`,
        desc: isShare
          ? `本关第 1 次转发好友即可免费获得「${st.displayName}」×1`
          : `本关第 1 次观看广告即可免费获得「${st.displayName}」×1`,
      });
      return;
    }

    if (res.needUnlock === 'diamond') {
      if (this.core.getDiamonds() >= st.diamondCost) {
        this.renderer.setActiveModal({
          type: 'unlock_prompt',
          purpose: 'item_diamond',
          method: 'diamond',
          itemType: type,
          costDiamonds: st.diamondCost,
          title: `购买「${st.displayName}」×1`,
          desc: `免费次数已用完，消耗 ${st.diamondCost} 钻石可再次使用（当前 💎 ${this.core.getDiamonds()}）`,
        });
      } else {
        this.renderer.setActiveModal({
          type: 'diamond_shop',
          fromLabel: `购买「${st.displayName}」需 💎${st.diamondCost}`,
        });
      }
      return;
    }

    this.sound.playBlocked();
    this.renderer.showBanner(res.detail, 1.4);
  }

  private handleModalAction(action: string): void {
    if (action === 'close_modal') {
      this.renderer.setActiveModal({ type: 'none' });
      return;
    }
    if (action === 'go_lobby') {
      this.goToLobby();
      return;
    }
    if (action === 'open_themes') {
      this.renderer.setActiveModal({ type: 'theme_picker' });
      return;
    }
    if (action === 'open_leaderboard') {
      this.openLeaderboardModal();
      return;
    }
    if (action.startsWith('select_theme:')) {
      const tid = action.slice('select_theme:'.length) as ThemeId;
      if (tid === 'orchard' || tid === 'autumn' || tid === 'nightmarket') {
        this.setTheme(tid);
      }
      return;
    }
    if (action === 'confirm_unlock') {
      const m = this.renderer.getActiveModal();
      if (m.type !== 'unlock_prompt') return;
      if (m.method === 'diamond' && m.itemType) {
        const buy = this.core.buyItemWithDiamonds(m.itemType);
        this.renderer.setActiveModal({ type: 'none' });
        if (buy.ok) {
          this.sound.playItem();
          this.triggerItem(m.itemType);
        } else if (buy.needTopUp) {
          this.renderer.setActiveModal({ type: 'diamond_shop', fromLabel: buy.detail });
        }
      } else {
        m.watchingProgress = 0.02;
      }
      return;
    }
    if (action.startsWith('buy_pack:')) {
      const pkgId = action.slice('buy_pack:'.length);
      const res = this.core.purchaseDiamondPackage(pkgId);
      if (res.ok) {
        this.sound.playWin();
        this.renderer.setActiveModal({ type: 'none' });
        this.renderer.showBanner(`模拟充值成功！获得 💎 +${res.added}`, 1.8);
        void this.api.reportReward('shop_mock', 'diamonds', res.added, pkgId);
      }
      return;
    }
    if (action === 'toggle_bgm') {
      this.progression.state.audio.bgmEnabled = !this.progression.state.audio.bgmEnabled;
      this.progression.save();
      this.applyAudioPrefs();
      return;
    }
    if (action === 'toggle_sfx') {
      this.progression.state.audio.sfxEnabled = !this.progression.state.audio.sfxEnabled;
      this.progression.save();
      this.applyAudioPrefs();
      return;
    }
    if (action === 'toggle_haptic') {
      this.progression.state.audio.hapticEnabled = !this.progression.state.audio.hapticEnabled;
      this.progression.save();
      this.applyAudioPrefs();
      return;
    }
    if (action === 'resume') {
      this.core.setPaused(false, 'user');
    } else if (action === 'restart') {
      this.restartLevel();
    } else if (action === 'next_level') {
      const nextMeta = this.progression.getNextLevelMeta(this.currentOrder);
      if (nextMeta) this.startCampaignOrder(nextMeta.order);
      else this.goToLobby();
    } else if (action === 'save_game') {
      const json = this.core.saveToHost();
      void this.api.uploadSave(json);
      this.renderer.setActiveModal({ type: 'none' });
      this.renderer.showBanner(this.api.connected ? '已保存至本地与 Go 云端！' : '已保存当前对局进度！', 1.5);
    } else if (action === 'load_game') {
      const ok = this.core.loadFromHost(getLevelById);
      this.renderer.setActiveModal({ type: 'none' });
      if (!ok) this.renderer.showBanner('暂无本地存档', 1.4);
    } else if (action === 'revive_ad') {
      this.renderer.setActiveModal({
        type: 'unlock_prompt',
        purpose: 'revive',
        method: 'ad',
        title: '看广告免费挽留复活',
        desc: '腾挪最多 2 辆候车进 VIP 专位，并临时扩 1 槽继续！',
      });
    } else if (action === 'revive_diamond') {
      if (this.core.getDiamonds() >= 60) {
        this.core.addDiamonds(-60, 'revive');
        const rv = this.core.reviveFromLost();
        if (rv.ok) {
          this.sound.playRevive();
          this.renderer.spawnBurst(375, 760, '#38bdf8', 22);
          this.renderer.showBanner(`钻石复活成功！腾挪 ${rv.movedToVip} 辆进 VIP`, 2.0);
        }
      } else {
        this.renderer.setActiveModal({
          type: 'diamond_shop',
          fromLabel: '挽留复活需 💎60',
        });
      }
    }
  }

  private bindVisibilityPause(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.screen === 'playing' && this.core.getStatus() === 'Running') {
        this.core.setPaused(true, 'background');
      }
    });
  }
}
