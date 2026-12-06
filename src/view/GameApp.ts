import { LEVEL_1_CONFIG, LEVEL_2_CONFIG, getLevelById } from '../config/levels';
import { GameController } from '../core/GameController';
import { BrowserHostAdapter } from '../core/HostAdapter';
import type { CapacityPolicy, ItemType } from '../core/types';
import { AnimRegistry } from './AnimRegistry';
import { AssetLoader } from './AssetLoader';
import { CanvasRenderer } from './CanvasRenderer';
import { SoundFX } from './SoundFX';

/**
 * 视图与引擎场景适配器（主循环、资源与场景生命周期管理）：
 * - 统一管理 RAF 主循环、官方素材加载、EventBus 订阅、AnimRegistry 逐节点清理与触控转发；
 * - 监听前后台切换自动暂停，完整对接 IGameHostAdapter。
 */
export class GameApp {
  readonly host = new BrowserHostAdapter();
  readonly core = new GameController(this.host);
  readonly assets = new AssetLoader();
  readonly animRegistry = new AnimRegistry();
  readonly sound = new SoundFX();
  readonly renderer: CanvasRenderer;

  private ctx: CanvasRenderingContext2D;
  private rafId = 0;
  private lastTime = 0;
  private mounted = false;
  private onStatsUpdate?: () => void;

  constructor(private readonly canvas: HTMLCanvasElement, onStatsUpdate?: () => void) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.onStatsUpdate = onStatsUpdate;
    this.renderer = new CanvasRenderer(this.assets, this.animRegistry);
  }

  async mount(initialLevelId = 1): Promise<void> {
    if (this.mounted) return;
    this.mounted = true;

    // 绘制加载过渡画面
    this.drawLoading(0);
    await this.assets.loadAll((r) => this.drawLoading(r));

    this.bindCoreEvents();
    this.bindInput();
    this.bindVisibilityPause();

    const cfg = getLevelById(initialLevelId) ?? LEVEL_1_CONFIG;
    this.core.loadLevel(cfg);

    this.lastTime = performance.now();
    const loop = (now: number) => {
      if (!this.mounted) return;
      const rawDt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
      this.lastTime = now;

      const isRunning = this.core.getStatus() === 'Running';
      const scaledDt = isRunning ? rawDt * this.core.getSpeedScale() : 0;

      // 逻辑与逐节点动画使用完全一致的 scaledDt，暂停时双双冻结
      this.core.tick(rawDt);
      this.animRegistry.update(scaledDt);
      this.renderer.updateVisuals(rawDt, scaledDt);
      this.renderer.render(this.ctx, this.core);
      this.onStatsUpdate?.();

      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  unmount(): void {
    this.mounted = false;
    cancelAnimationFrame(this.rafId);
    // 严格遵守安全退场顺序：停循环 → 逐节点停止所有子节点动作并失效回调哨兵 → 清逻辑锁与事件
    this.animRegistry.stopAllAndInvalidate();
    this.renderer.clearEffects();
    this.core.dispose();
  }

  switchLevel(levelId: number, policy?: CapacityPolicy): void {
    const cfg = getLevelById(levelId);
    if (!cfg) return;
    this.animRegistry.stopAllAndInvalidate();
    this.renderer.clearEffects();
    this.core.loadLevel(cfg, policy ?? this.core.getCapacityPolicy());
    this.renderer.showBanner(`已加载 ${cfg.name}`, 1.6);
  }

  restartLevel(): void {
    this.switchLevel(this.core.getConfig().levelId);
  }

  private drawLoading(ratio: number): void {
    const W = CanvasRenderer.LOGICAL_W;
    const H = CanvasRenderer.LOGICAL_H;
    this.ctx.fillStyle = '#183825';
    this.ctx.fillRect(0, 0, W, H);
    this.ctx.fillStyle = '#bef264';
    this.ctx.font = '700 28px Microsoft YaHei, sans-serif';
    this.ctx.textAlign = 'center';
    this.ctx.fillText('正在加载官方果蔬与 3D 车模资源...', W / 2, H / 2 - 24);
    this.ctx.fillStyle = 'rgba(255,255,255,0.16)';
    this.ctx.fillRect(160, H / 2 + 12, 430, 18);
    this.ctx.fillStyle = '#84cc16';
    this.ctx.fillRect(160, H / 2 + 12, 430 * ratio, 18);
  }

  private bindCoreEvents(): void {
    const isAlive = () => this.mounted;

    this.core.bus.subscribe('vehicleDispatched', (ev) => {
      this.sound.playDispatch();
      if (!ev.directToTrack) {
        this.renderer.showBanner('最内圈暂无同色，车辆驶入候车槽暂存', 1.3);
      }
    }, isAlive);

    this.core.bus.subscribe('vehicleBlocked', (ev) => {
      this.sound.playBlocked();
      this.renderer.triggerBlockedShake(ev.vehicleId, ev.dir);
      this.renderer.showBanner('前方被其他车辆挡住，请先挪开阻挡车！', 1.2);
    }, isAlive);

    this.core.bus.subscribe('tileCollected', (ev) => {
      this.sound.playCollect(ev.combo);
      this.renderer.spawnFlyFruit(ev.color, ev.fromPos, ev.toPos, ev.combo);
    }, isAlive);

    this.core.bus.subscribe('vehicleExitedFull', (ev) => {
      this.sound.playFullExit();
      this.renderer.spawnBurst(ev.pos.x, ev.pos.y, '#facc15', 18);
      this.renderer.spawnFloatText('满载出发!', ev.pos.x, ev.pos.y - 24, '#86efac', 26);
    }, isAlive);

    this.core.bus.subscribe('vehiclesMerged', (ev) => {
      this.sound.playMerge();
      const midPos = this.core.getParkingSlotWorldPos(ev.slotIndices[1] ?? 2);
      this.renderer.spawnBurst(midPos.x, midPos.y, '#facc15', 26);
      this.renderer.spawnFloatText('3车合一 · 升级大车!', midPos.x, midPos.y - 36, '#fde047', 28);
      this.renderer.showBanner('候车区 3 辆同色车自动合成超级大车并上轨！', 2.0);
    }, isAlive);

    this.core.bus.subscribe('refillPlanned', ({ plan }) => {
      this.animRegistry.registerRefillGroup(
        plan.levelGen,
        plan.token,
        plan.moves,
        0.34,
        (gen, tok, taskId) => {
          this.core.onAnimTaskFinished(gen, tok, taskId);
        }
      );
    }, isAlive);

    this.core.bus.subscribe('animGroupClosed', (ev) => {
      if (ev.reason !== 'Completed') {
        this.animRegistry.stopAndSnapGroup(ev.token);
      }
    }, isAlive);

    this.core.bus.subscribe('itemUsed', (ev) => {
      if (ev.type === 'RainbowCar') {
        this.sound.playRainbow();
        this.renderer.spawnBurst(375, 425, '#f472b6', 24);
      } else {
        this.sound.playItem();
      }
      this.renderer.showBanner(ev.detail, 1.8);
    }, isAlive);

    this.core.bus.subscribe('gameStatusChanged', (ev) => {
      if (ev.status === 'Won') {
        this.sound.playWin();
        this.renderer.spawnBurst(240, 360, '#facc15', 26);
        this.renderer.spawnBurst(510, 360, '#4ade80', 26);
      } else if (ev.status === 'Lost') {
        this.sound.playLose();
      }
    }, isAlive);

    this.core.bus.subscribe('stateRestored', () => {
      this.animRegistry.stopAllAndInvalidate();
      this.renderer.clearEffects();
      this.renderer.showBanner('已从存档完整恢复对局进度！', 1.8);
    }, isAlive);
  }

  private bindInput(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const lx = ((e.clientX - rect.left) / rect.width) * CanvasRenderer.LOGICAL_W;
      const ly = ((e.clientY - rect.top) / rect.height) * CanvasRenderer.LOGICAL_H;
      this.handleLogicalClick(lx, ly);
    });
  }

  handleLogicalClick(lx: number, ly: number): boolean {
    const regions = this.renderer.getHitRegions();
    // 弹窗打开时优先响应弹窗按钮
    const status = this.core.getStatus();
    if (status !== 'Running') {
      for (let i = regions.length - 1; i >= 0; i--) {
        const r = regions[i];
        if (r.kind === 'modal_btn' && lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h) {
          this.handleModalAction(r.action ?? '');
          return true;
        }
        if (r.kind === 'hud_pause' && lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h) {
          this.core.setPaused(false, 'user');
          return true;
        }
      }
      return false;
    }

    for (let i = regions.length - 1; i >= 0; i--) {
      const r = regions[i];
      if (lx < r.x || lx > r.x + r.w || ly < r.y || ly > r.y + r.h) continue;
      switch (r.kind) {
        case 'hud_speed':
          this.core.setSpeedScale(this.core.getSpeedScale() > 1 ? 1 : 2);
          this.sound.playItem();
          this.renderer.showBanner(`已切换至 ×${this.core.getSpeedScale()} 倍速`, 1.1);
          return true;
        case 'hud_pause':
          this.core.setPaused(true, 'user');
          return true;
        case 'item':
          if (r.itemType) this.triggerItem(r.itemType);
          return true;
        case 'expand_slot':
          this.triggerItem('ExpandSlot');
          return true;
        case 'parking_slot':
          if (r.vehicleId !== undefined) {
            const res = this.core.clickParkedVehicle(r.vehicleId);
            if (res.ok) this.sound.playDispatch();
            else this.renderer.showBanner('当前轨道已满，请稍后再派车', 1.2);
          }
          return true;
        case 'dispatch_car':
          if (r.vehicleId !== undefined) {
            const res = this.core.clickDispatchVehicle(r.vehicleId);
            if (!res.ok && res.reason === 'parking_slots_full') {
              this.sound.playBlocked();
              this.renderer.showBanner('候车槽已满！请点亮起的候车槽车辆或使用道具', 1.5);
            } else if (!res.ok && res.reason === 'track_capacity_full') {
              this.sound.playBlocked();
              this.renderer.showBanner('轨道在途车辆已达上限，请稍候', 1.2);
            }
          }
          return true;
      }
    }
    return false;
  }

  private triggerItem(type: ItemType): void {
    const res = this.core.useItem(type);
    if (!res.ok) {
      this.sound.playBlocked();
      this.renderer.showBanner(res.detail, 1.4);
    }
  }

  private handleModalAction(action: string): void {
    if (action === 'resume') {
      this.core.setPaused(false, 'user');
    } else if (action === 'restart') {
      this.restartLevel();
    } else if (action === 'next_level') {
      const target = this.core.getConfig().levelId === 1 ? LEVEL_2_CONFIG.levelId : LEVEL_1_CONFIG.levelId;
      this.switchLevel(target);
    } else if (action === 'revive_rainbow') {
      const res = this.core.useItem('RainbowCar');
      if (!res.ok) {
        this.restartLevel();
      }
    }
  }

  private bindVisibilityPause(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.core.getStatus() === 'Running') {
        this.core.setPaused(true, 'background');
      }
    });
  }
}
