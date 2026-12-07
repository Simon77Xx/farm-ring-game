import { getLevelById } from '../config/levels';
import { GameController } from '../core/GameController';
import { BrowserHostAdapter } from '../core/HostAdapter';
import type { BoardMode, CapacityPolicy, ItemType } from '../core/types';
import { AnimRegistry } from './AnimRegistry';
import { AssetLoader } from './AssetLoader';
import { CanvasRenderer, type ActiveModal } from './CanvasRenderer';
import { SoundFX } from './SoundFX';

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
  private winAutoTimer = 0;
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

    this.drawLoading(0);
    await this.assets.loadAll((r) => this.drawLoading(r));

    this.bindCoreEvents();
    this.bindInput();
    this.bindVisibilityPause();

    const cfg = getLevelById(initialLevelId);
    this.core.loadLevel(cfg);

    this.lastTime = performance.now();
    const loop = (now: number) => {
      if (!this.mounted) return;
      const rawDt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
      this.lastTime = now;

      this.updateModalTimers(rawDt);
      this.updateAutoLevelTransition(rawDt);

      const modalOpen = this.renderer.getActiveModal().type !== 'none';
      const isRunning = this.core.getStatus() === 'Running' && !modalOpen;
      const scaledDt = isRunning ? rawDt * this.core.getSpeedScale() : 0;

      if (!modalOpen) {
        this.core.tick(rawDt);
      }
      this.animRegistry.update(scaledDt);
      this.renderer.updateVisuals(rawDt, scaledDt);
      this.renderer.render(this.ctx, this.core, this.winAutoTimer);
      this.onStatsUpdate?.();

      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  unmount(): void {
    this.mounted = false;
    cancelAnimationFrame(this.rafId);
    this.animRegistry.stopAllAndInvalidate();
    this.renderer.clearEffects();
    this.core.dispose();
  }

  switchMode(mode: BoardMode): void {
    this.switchLevel(mode === 'rect' ? 101 : 1);
  }

  switchLevel(levelId: number, policy?: CapacityPolicy): void {
    const cfg = getLevelById(levelId);
    this.animRegistry.stopAllAndInvalidate();
    this.renderer.clearEffects();
    this.renderer.setActiveModal({ type: 'none' });
    this.winAutoTimer = 0;
    this.core.loadLevel(cfg, policy ?? this.core.getCapacityPolicy());

    if (levelId === 2) {
      this.renderer.showLevelIntro('🔥 圆形第 2 关 · 难度飙升！', '8 圈 9 色 272 颗果蔬 · 9×10 高密车阵', 2.4);
    } else if (levelId === 101) {
      this.renderer.showLevelIntro('🧩 矩形第 1 关 · 折线收集', '仅直接贴路前排可收 · 边缘箭头按序补位', 2.0);
    } else if (levelId === 102) {
      this.renderer.showLevelIntro('🔥 矩形第 2 关 · 难度飙升！', '9×15 双弯折线 · 9 色 216 颗果蔬', 2.4);
    } else if (levelId > 2) {
      const displayNo = levelId >= 100 ? levelId - 100 : levelId;
      this.renderer.showLevelIntro(`⚡ 第 ${displayNo} 关`, '新一轮 1:1 高密挑战开始', 2.0);
    }
  }

  restartLevel(): void {
    this.switchLevel(this.core.getConfig().levelId);
  }

  private updateAutoLevelTransition(rawDt: number): void {
    if (this.core.getStatus() === 'Won' && this.winAutoTimer > 0) {
      this.winAutoTimer = Math.max(0, this.winAutoTimer - rawDt);
      if (this.winAutoTimer === 0) {
        this.switchLevel(this.core.getConfig().levelId + 1);
      }
    }
  }

  private updateModalTimers(rawDt: number): void {
    const m = this.renderer.getActiveModal();
    if (m.type === 'unlock_prompt' && m.watchingProgress !== undefined) {
      m.watchingProgress += rawDt / 1.1;
      if (m.watchingProgress >= 1) {
        this.completeUnlockPrompt(m);
      }
    }
  }

  private completeUnlockPrompt(m: Extract<ActiveModal, { type: 'unlock_prompt' }>): void {
    this.renderer.setActiveModal({ type: 'none' });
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
    this.ctx.fillStyle = '#183825';
    this.ctx.fillRect(0, 0, W, H);
    this.ctx.fillStyle = '#bef264';
    this.ctx.font = '700 28px Microsoft YaHei, sans-serif';
    this.ctx.textAlign = 'center';
    this.ctx.fillText('正在加载果蔬与 3D 车模图集资源...', W / 2, H / 2 - 24);
    this.ctx.fillStyle = 'rgba(255,255,255,0.16)';
    this.ctx.fillRect(160, H / 2 + 12, 430, 18);
    this.ctx.fillStyle = '#84cc16';
    this.ctx.fillRect(160, H / 2 + 12, 430 * ratio, 18);
  }

  private bindCoreEvents(): void {
    const isAlive = () => this.mounted;

    this.core.bus.subscribe('vehicleDispatched', () => {
      this.sound.playDispatch();
    }, isAlive);

    this.core.bus.subscribe('vehicleBlocked', (ev) => {
      this.sound.playBlocked();
      this.renderer.triggerBlockedShake(ev.vehicleId, ev.dir);
      this.renderer.showBanner('前方被其他车辆挡住，请先挪开阻挡车！', 1.1);
    }, isAlive);

    this.core.bus.subscribe('tileCollected', (ev) => {
      this.sound.playCollect(ev.combo);
      const center = this.core.getBoard().getBoardCenter();
      this.renderer.spawnFlyFruit(
        ev.color,
        ev.fromPos,
        ev.vehicleId,
        ev.toPos,
        ev.combo,
        center
      );
    }, isAlive);

    this.core.bus.subscribe('vehicleExitedFull', (ev) => {
      this.sound.playFullExit();
      this.renderer.spawnBurst(ev.pos.x, ev.pos.y, '#facc15', 12);
      this.renderer.spawnFloatText('满载出发!', ev.pos.x, ev.pos.y - 20, '#86efac', 22);
    }, isAlive);

    this.core.bus.subscribe('vipVehicleActivated', (ev) => {
      this.sound.playFullExit();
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
      this.renderer.spawnBurst(ev.fromPos.x, ev.fromPos.y, '#f472b6', 18);
      this.renderer.spawnFloatText('炫彩万能车!', ev.fromPos.x, ev.fromPos.y - 24, '#fbcfe8', 24);
    }, isAlive);

    this.core.bus.subscribe('boardSorted', () => {
      this.sound.playItem();
      const center = this.core.getBoard().getBoardCenter();
      this.renderer.spawnBurst(center.x, center.y - 40, '#38bdf8', 16);
    }, isAlive);

    this.core.bus.subscribe('refillPlanned', ({ plan }) => {
      for (const s of plan.spawns) {
        this.renderer.flashSpawner(s.laneIndex, 0.55);
      }
      this.animRegistry.registerRefillGroup(
        plan.levelGen,
        plan.token,
        plan.moves,
        0.24,
        (gen, tok, taskId) => {
          this.core.onAnimTaskFinished(gen, tok, taskId);
        },
        plan.spawns
      );
    }, isAlive);

    this.core.bus.subscribe('animGroupClosed', (ev) => {
      if (ev.reason !== 'Completed') {
        this.animRegistry.stopAndSnapGroup(ev.token);
      }
    }, isAlive);

    this.core.bus.subscribe('itemUsed', (ev) => {
      this.sound.playItem();
      this.renderer.showBanner(ev.detail, 1.6);
    }, isAlive);

    this.core.bus.subscribe('gameStatusChanged', (ev) => {
      if (ev.status === 'Won') {
        this.sound.playWin();
        this.winAutoTimer = 1.6;
        this.renderer.spawnBurst(240, 320, '#facc15', 22);
        this.renderer.spawnBurst(510, 320, '#4ade80', 22);
      } else if (ev.status === 'Lost') {
        this.sound.playLose();
      }
    }, isAlive);

    this.core.bus.subscribe('stateRestored', () => {
      this.animRegistry.stopAllAndInvalidate();
      this.renderer.clearEffects();
      this.renderer.setActiveModal({ type: 'none' });
      this.renderer.showBanner('已从存档恢复当前进度！', 1.6);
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
    const modal = this.renderer.getActiveModal();

    if (modal.type !== 'none' || this.core.getStatus() !== 'Running') {
      for (let i = regions.length - 1; i >= 0; i--) {
        const r = regions[i];
        if (r.kind === 'modal_btn' && lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h) {
          this.handleModalAction(r.action ?? '');
          return true;
        }
      }
      return false;
    }

    for (let i = regions.length - 1; i >= 0; i--) {
      const r = regions[i];
      if (lx < r.x || lx > r.x + r.w || ly < r.y || ly > r.y + r.h) continue;
      switch (r.kind) {
        case 'hud_mode': {
          const targetMode = r.action === 'rect' ? 'rect' : 'circular';
          if (this.core.getConfig().boardMode !== targetMode) {
            this.sound.playItem();
            this.switchMode(targetMode);
          }
          return true;
        }
        case 'hud_speed':
          this.core.setSpeedScale(this.core.getSpeedScale() > 1 ? 1 : 2);
          this.sound.playItem();
          this.renderer.showBanner(`已切换至 ×${this.core.getSpeedScale()} 倍速`, 1.0);
          return true;
        case 'hud_settings':
          this.renderer.setActiveModal({ type: 'settings' });
          return true;
        case 'hud_diamond_shop':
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
            desc: '本关临时解锁额外候车槽 +1（进入下一关后恢复 5 槽）',
          });
          return true;
        case 'vip_slot':
        case 'parking_slot':
          if (r.vehicleId !== undefined) {
            const res = this.core.clickParkedVehicle(r.vehicleId);
            if (res.ok) {
              this.sound.playDispatch();
            } else if (res.reason === 'no_matching_inner_fruit') {
              this.sound.playBlocked();
              this.renderer.showBanner('临路前排暂无同色果蔬，请等待补位或点「排序」', 1.3);
            } else {
              this.sound.playBlocked();
              this.renderer.showBanner('当前轨道已满，请稍后再派车', 1.1);
            }
          }
          return true;
        case 'dispatch_car':
          if (r.vehicleId !== undefined) {
            const res = this.core.clickDispatchVehicle(r.vehicleId);
            if (!res.ok && res.reason === 'parking_slots_full') {
              this.sound.playBlocked();
              this.renderer.showBanner('候车槽已满！可看广告解锁右侧车位或使用道具', 1.4);
            } else if (!res.ok && res.reason === 'track_capacity_full') {
              this.sound.playBlocked();
              this.renderer.showBanner('轨道在途车辆已满，请稍候', 1.1);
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
      }
      return;
    }

    if (action === 'resume') {
      this.core.setPaused(false, 'user');
    } else if (action === 'restart') {
      this.restartLevel();
    } else if (action === 'next_level') {
      this.switchLevel(this.core.getConfig().levelId + 1);
    } else if (action === 'save_game') {
      this.core.saveToHost();
      this.renderer.setActiveModal({ type: 'none' });
      this.renderer.showBanner('已保存当前对局进度！', 1.5);
    } else if (action === 'load_game') {
      const ok = this.core.loadFromHost(getLevelById);
      this.renderer.setActiveModal({ type: 'none' });
      if (!ok) this.renderer.showBanner('暂无本地存档', 1.4);
    } else if (action === 'toggle_sound') {
      this.sound.enabled = !this.sound.enabled;
      this.renderer.setActiveModal({ type: 'none' });
      this.renderer.showBanner(this.sound.enabled ? '音效已开启' : '音效已关闭', 1.2);
    } else if (action === 'revive_expand_slot') {
      this.renderer.setActiveModal({
        type: 'unlock_prompt',
        purpose: 'expand_slot',
        method: 'ad',
        title: '看广告解锁额外候车槽复活',
        desc: '立即临时开启额外候车槽 +1 继续通关',
      });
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
