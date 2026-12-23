import { GAME_THEMES, type ThemeId } from '../config/themeConfig';
import type { GameController } from '../core/GameController';
import type { ProgressionManager } from '../core/ProgressionManager';
import type { FruitColor, GridDir, Vec2, VehicleId } from '../core/types';
import type { AnimRegistry } from './AnimRegistry';
import type { AssetLoader } from './AssetLoader';
import { BoardRenderer } from './render/BoardRenderer';
import { FtueRenderer } from './render/FtueRenderer';
import { FxRenderer } from './render/FxRenderer';
import { HudRenderer } from './render/HudRenderer';
import { LobbyRenderer, type LobbyRenderContext } from './render/LobbyRenderer';
import { ModalRenderer, type ModalRenderContext } from './render/ModalRenderer';
import { ParkingRenderer } from './render/ParkingRenderer';
import { LOGICAL_H, LOGICAL_W, type ActiveModal, type AppScreen, type HitRegion } from './render/types';

export type { ActiveModal, AppScreen, HitRegion };

/**
 * 750×1334 竖屏双模式高清晰渲染总调度器（模块化拆分后仅负责层级编排与状态透传）。
 */
export class CanvasRenderer {
  static readonly LOGICAL_W = LOGICAL_W;
  static readonly LOGICAL_H = LOGICAL_H;

  private readonly boardRenderer: BoardRenderer;
  private readonly parkingRenderer: ParkingRenderer;
  private readonly fxRenderer = new FxRenderer();
  private readonly hudRenderer: HudRenderer;
  private readonly lobbyRenderer: LobbyRenderer;
  private readonly modalRenderer = new ModalRenderer();
  private readonly ftueRenderer = new FtueRenderer();

  private pulseClock = 0;
  private hitRegions: HitRegion[] = [];
  private activeModal: ActiveModal = { type: 'none' };
  private themeId: ThemeId = 'orchard';

  constructor(
    private readonly assets: AssetLoader,
    animRegistry: AnimRegistry
  ) {
    this.boardRenderer = new BoardRenderer(assets, animRegistry);
    this.parkingRenderer = new ParkingRenderer(assets);
    this.hudRenderer = new HudRenderer(assets);
    this.lobbyRenderer = new LobbyRenderer(assets);
  }

  setTheme(themeId: ThemeId): void {
    this.themeId = themeId;
  }

  getThemeId(): ThemeId {
    return this.themeId;
  }

  getHitRegions(): HitRegion[] {
    return this.hitRegions;
  }

  getActiveModal(): ActiveModal {
    return this.activeModal;
  }

  setActiveModal(modal: ActiveModal): void {
    this.activeModal = modal;
  }

  // 兼容旧外部调用与测试脚本
  get levelIntroTimer(): number {
    return this.fxRenderer.levelIntroTimer;
  }
  set levelIntroTimer(v: number) {
    this.fxRenderer.levelIntroTimer = v;
  }

  showLevelIntro(title: string, sub: string, sec = 1.8): void {
    this.fxRenderer.showLevelIntro(title, sub, sec);
  }

  dismissLevelIntro(): void {
    this.fxRenderer.dismissLevelIntro();
  }

  clearEffects(): void {
    this.fxRenderer.clearAll();
  }

  showBanner(text: string, sec = 1.8): void {
    this.fxRenderer.showBanner(text, sec);
  }

  triggerScreenShake(amp = 5, sec = 0.2): void {
    this.fxRenderer.triggerScreenShake(amp, sec);
  }

  triggerSpawnerFlash(laneIndex: number, spawnerPos: Vec2, color: FruitColor): void {
    this.fxRenderer.triggerSpawnerFlash(laneIndex, spawnerPos, color);
  }

  spawnFlyFruit(
    color: FruitColor,
    from: Vec2,
    vehicleId: VehicleId,
    fallbackTo: Vec2,
    combo: number,
    hubCenter: Vec2,
    isFever = false
  ): void {
    this.fxRenderer.spawnFlyFruit(color, from, vehicleId, fallbackTo, combo, hubCenter, isFever);
  }

  spawnBurst(x: number, y: number, color: string, count = 12): void {
    this.fxRenderer.spawnBurst(x, y, color, count);
  }

  spawnFloatText(text: string, x: number, y: number, color = '#ffffff', size = 24): void {
    this.fxRenderer.spawnFloatText(text, x, y, color, size);
  }

  spawnKeyFly(from: Vec2, to: Vec2): void {
    this.fxRenderer.spawnKeyFly(from, to);
  }

  spawnIceBreak(x: number, y: number): void {
    this.fxRenderer.spawnIceBreak(x, y);
  }

  triggerBlockedShake(vehicleId: VehicleId, dir: GridDir): void {
    this.fxRenderer.triggerBlockedShake(vehicleId, dir);
  }

  updateVisuals(rawDt: number, scaledDt: number): void {
    this.pulseClock += rawDt;
    this.fxRenderer.update(rawDt, scaledDt);
  }

  renderLobby(
    ctx: CanvasRenderingContext2D,
    gc: GameController,
    progression: ProgressionManager,
    lobbyInfo: Omit<LobbyRenderContext, 'pulseClock' | 'theme' | 'progression'>,
    modalInfo: Omit<ModalRenderContext, 'activeModal' | 'progression' | 'currentThemeId'>
  ): void {
    this.hitRegions = [];
    const theme = GAME_THEMES[this.themeId];
    ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);

    this.lobbyRenderer.render(ctx, this.hitRegions, {
      ...lobbyInfo,
      progression,
      theme,
      pulseClock: this.pulseClock,
    });

    this.modalRenderer.render(
      ctx,
      gc,
      this.hitRegions,
      {
        ...modalInfo,
        activeModal: this.activeModal,
        progression,
        currentThemeId: this.themeId,
      },
      false
    );
  }

  render(
    ctx: CanvasRenderingContext2D,
    gc: GameController,
    progression: ProgressionManager,
    opts: {
      debugMode: boolean;
      isDailyMode: boolean;
      campaignOrder?: number;
      showFtueStepsDone?: number;
      winAutoTimerSec?: number;
      lastWinStars?: number;
      lastWinRewardCoins?: number;
      lastWinRewardDiamonds?: number;
      dailyDate?: string;
      leaderboard?: ModalRenderContext['leaderboard'];
      serverConnected?: boolean;
    }
  ): void {
    this.hitRegions = [];
    const theme = GAME_THEMES[this.themeId];
    const W = LOGICAL_W;
    const H = LOGICAL_H;
    ctx.clearRect(0, 0, W, H);

    const shake = this.fxRenderer.getScreenShakeOffset();
    ctx.save();
    if (shake.x !== 0 || shake.y !== 0) {
      ctx.translate(shake.x, shake.y);
    }

    this.boardRenderer.drawBgLayer(ctx, gc, theme, W, H);
    if (gc.getMode() === 'rect') {
      this.boardRenderer.drawRectArenaAndTrack(ctx, gc, theme, this.fxRenderer, this.pulseClock);
      this.boardRenderer.drawRectStacksLayer(ctx, gc);
      this.parkingRenderer.drawOnTrackVehicles(ctx, gc, this.fxRenderer);
      this.boardRenderer.drawRectTunnelCaps(ctx, gc);
      this.boardRenderer.drawRectOnTrackCard(ctx, gc);
    } else {
      this.boardRenderer.drawCircularTrackLayer(ctx, gc, theme, this.pulseClock);
      this.boardRenderer.drawCircularBoardLayer(ctx, gc);
      this.parkingRenderer.drawOnTrackVehicles(ctx, gc, this.fxRenderer);
    }

    this.parkingRenderer.drawVipDock(ctx, gc, this.fxRenderer, this.hitRegions);
    this.parkingRenderer.drawParkingSlots(ctx, gc, theme, this.fxRenderer, this.hitRegions, this.pulseClock);
    this.parkingRenderer.drawParkingLot(ctx, gc, theme, this.fxRenderer, this.hitRegions);
    this.fxRenderer.render(ctx, gc, this.assets);
    this.hudRenderer.render(ctx, gc, theme, this.hitRegions, W, H, {
      debugMode: opts.debugMode,
      isDailyMode: opts.isDailyMode,
      campaignOrder: opts.campaignOrder,
    });

    // 首关前 3 步零文字聚光灯引导（仅在运行中且无弹窗时显示）
    if (
      opts.showFtueStepsDone !== undefined &&
      opts.showFtueStepsDone < 3 &&
      gc.getStatus() === 'Running' &&
      this.activeModal.type === 'none'
    ) {
      this.ftueRenderer.render(ctx, gc, opts.showFtueStepsDone, this.pulseClock);
    }

    ctx.restore();

    this.modalRenderer.render(
      ctx,
      gc,
      this.hitRegions,
      {
        activeModal: this.activeModal,
        progression,
        currentThemeId: this.themeId,
        winAutoTimerSec: opts.winAutoTimerSec ?? 0,
        lastWinStars: opts.lastWinStars ?? 3,
        lastWinRewardCoins: opts.lastWinRewardCoins ?? 0,
        lastWinRewardDiamonds: opts.lastWinRewardDiamonds ?? 0,
        isDailyMode: opts.isDailyMode,
        dailyDate: opts.dailyDate ?? '',
        leaderboard: opts.leaderboard ?? [],
        serverConnected: Boolean(opts.serverConnected),
      },
      true
    );
  }
}
