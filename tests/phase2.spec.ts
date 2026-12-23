import { describe, expect, it } from 'vitest';
import { LevelValidator } from '../src/config/LevelValidator';
import campaignJson from '../src/config/campaign.json';
import { getLevelById } from '../src/config/levels';
import { GameController } from '../src/core/GameController';
import type { LevelMechanicsConfig } from '../src/core/types';

interface CampaignItem {
  order: number;
  levelId: number;
  mode: 'circular' | 'rect';
  title: string;
  difficulty: string;
  tag: string;
  mechanics?: LevelMechanicsConfig;
}

const CAMPAIGN = campaignJson as CampaignItem[];

describe('Phase 2 三大机关与 12 关 JSON 管线', () => {
  it('1. 全部 12 关 campaign.json 严格通过 1:1 守恒与无死锁校验', () => {
    expect(CAMPAIGN.length).toBe(12);
    for (const item of CAMPAIGN) {
      const cfg = getLevelById(item.levelId);
      const report = LevelValidator.validate(cfg);
      expect(report.verdict, `Level ${item.order} (${item.tag}) invalid: ${report.errors.join('; ')}`).toBe('Valid');
      expect(report.errors).toEqual([]);
    }
  });

  it('2. 盲盒车：仅分配在被挡车上，前方畅通后自动揭晓颜色', () => {
    const gc = new GameController();
    const base = getLevelById(2);
    gc.loadLevel({ ...base, mechanics: { mysteryCount: 5 } });

    const mysteries = gc.getAllVehicles().filter((v) => v.mystery);
    expect(mysteries.length).toBe(5);

    const src = gc.getDispatchSource();
    // 刚开局所有盲盒车必须均处于被阻挡状态
    for (const mv of mysteries) {
      const chk = src.checkClearPath(mv.id, gc.getLayoutRects().parkingLot);
      expect(chk.ok).toBe(false);
    }

    let revealed = 0;
    gc.bus.subscribe('mysteryRevealed', () => { revealed++; });

    // 不断派发无阻挡车（必要时切推进动画），检验盲盒车随通道清空逐步揭晓
    for (let step = 0; step < 30; step++) {
      const free = src.listCars().filter((c) => !c.reservedExiting && src.checkClearPath(c.vehicleId, gc.getLayoutRects().parkingLot).ok);
      if (free[0]) gc.clickDispatchVehicle(free[0].vehicleId);
      for (let t = 0; t < 30; t++) gc.tick(0.03);
      if (revealed > 0) break;
    }
    expect(revealed).toBeGreaterThan(0);
  });

  it('3. 冰冻果蔬：不可直接收集，相邻格收集后自动破冰解冻', () => {
    const gc = new GameController();
    const base = getLevelById(1);
    gc.loadLevel({ ...base, mechanics: { iceCount: 4 } });

    const frozen = gc.getBoard().allActiveTiles().filter((t) => (t.iceLayers ?? 0) > 0);
    expect(frozen.length).toBe(4);

    // 冰冻果蔬本身严禁被 removeTile 直接消除
    expect(gc.getBoard().removeTile(frozen[0].id)).toBeNull();

    // 手动触发邻格融化（模拟邻格被车收集）
    const slot = frozen[0].slot;
    const neighborSlot = (slot + 1) % base.board.tilesPerRing;
    const thawed = gc.getBoard().thawAdjacentTiles(0, neighborSlot);
    expect(thawed.some((x) => x.tileId === frozen[0].id)).toBe(true);
    expect(gc.getBoard().getTileById(frozen[0].id)?.iceLayers).toBeUndefined();
  });

  it('4. 钥匙果 ↔ 锁链车：未解锁前拦截派车，收集钥匙果后立即解锁', () => {
    const gc = new GameController();
    const base = getLevelById(2);
    gc.loadLevel({ ...base, mechanics: { keyLockCount: 2 } });

    const lockedCars = gc.getAllVehicles().filter((v) => v.lockedByKeyId !== undefined);
    const keyTiles = gc.getBoard().allActiveTiles().filter((t) => t.keyId !== undefined);
    expect(lockedCars.length).toBeGreaterThan(0);
    expect(keyTiles.length).toBe(lockedCars.length);

    // 点击被锁车辆必须返回 locked_by_key
    const locked = lockedCars[0];
    const clickRes = gc.clickDispatchVehicle(locked.id);
    expect(clickRes.ok).toBe(false);
    expect(clickRes.reason).toBe('locked_by_key');

    // 验证 removeTile 摘下钥匙果携带 keyId
    const keyTile = keyTiles.find((t) => t.keyId === locked.lockedByKeyId)!;
    expect(keyTile).toBeDefined();
    expect(keyTile.ring).toBe(0);
    const removed = gc.getBoard().removeTile(keyTile.id);
    expect(removed?.keyId).toBe(locked.lockedByKeyId);
  });
});
