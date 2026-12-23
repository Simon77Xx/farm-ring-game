import { describe, expect, it } from 'vitest';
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

function runGreedyBot(item: CampaignItem, seedIdx: number): { won: boolean; elapsed: number; remFruits: number; steps: number } {
  const gc = new GameController();
  const base = getLevelById(item.levelId);
  gc.loadLevel({ ...base, mechanics: item.mechanics });
  gc.setSpeedScale(2);

  let steps = 0;
  for (let tickLoop = 0; tickLoop < 2600; tickLoop++) {
    const st = gc.getStatus();
    if (st === 'Won') {
      return { won: true, elapsed: gc.getElapsedSec(), remFruits: 0, steps };
    }
    if (st === 'Lost') {
      return { won: false, elapsed: gc.getElapsedSec(), remFruits: gc.getBoard().remainingCount(), steps };
    }

    if (tickLoop % 6 === 0) {
      const inner = new Set(gc.getBoard().innerRingIdleColors());
      const snap = gc.buildSnapshot();
      // 1) 优先从候车槽发匹配色车
      let acted = false;
      for (const pv of snap.parkedVehicles) {
        if (pv.color === 'rainbow' || inner.has(pv.color)) {
          if (gc.clickParkedVehicle(pv.id).ok) {
            steps++;
            acted = true;
            break;
          }
        }
      }
      // 2) 否则从停车场发无阻挡且未加锁的车（优先匹配内圈色，带轻微随机扰动）
      if (!acted) {
        const src = gc.getDispatchSource();
        const free = src.listCars().filter((c) => {
          const vm = gc.getVehicle(c.vehicleId);
          return !c.reservedExiting && vm?.lockedByKeyId === undefined && src.checkClearPath(c.vehicleId, gc.getLayoutRects().parkingLot).ok;
        });
        // 优先解开能匹配颜色的钥匙果车色
        const keyColors = new Set(
          gc.getBoard().allActiveTiles().filter((t) => t.ring === 0 && t.keyId !== undefined && !(t.iceLayers && t.iceLayers > 0)).map((t) => t.color)
        );
        free.sort((a, b) => {
          const score = (col: typeof a.color, id: number) =>
            (keyColors.has(col) ? 10 : 0) + (inner.has(col) ? 5 : 0) + (((id + seedIdx * 7) % 3) * 0.1);
          return score(b.color, b.vehicleId) - score(a.color, a.vehicleId);
        });
        for (const cand of free) {
          const match = inner.has(cand.color);
          const hasParking = snap.parkedVehicles.length < snap.parkingSlotCount;
          if (match || hasParking) {
            if (gc.clickDispatchVehicle(cand.vehicleId).ok) {
              steps++;
              break;
            }
          }
        }
      }
    }
    gc.tick(0.05);
  }
  return { won: gc.getStatus() === 'Won', elapsed: gc.getElapsedSec(), remFruits: gc.getBoard().remainingCount(), steps };
}

describe('Bot 通关率自动校准报表 (12 关)', () => {
  it('模拟无道具贪心 Bot 跑通主线 12 关并打印统计表', () => {
    const runsPerLevel = 3;
    const rows: Array<{ order: number; tag: string; mode: string; wins: number; avgRem: number; avgSec: number; avgSteps: number }> = [];
    for (const item of CAMPAIGN) {
      let wins = 0;
      let sumRem = 0;
      let sumSec = 0;
      let sumSteps = 0;
      for (let s = 0; s < runsPerLevel; s++) {
        const res = runGreedyBot(item, s);
        if (res.won) wins++;
        sumRem += res.remFruits;
        sumSec += res.elapsed;
        sumSteps += res.steps;
      }
      rows.push({
        order: item.order,
        tag: item.tag,
        mode: item.mode,
        wins,
        avgRem: Math.round(sumRem / runsPerLevel),
        avgSec: Number((sumSec / runsPerLevel).toFixed(1)),
        avgSteps: Math.round(sumSteps / runsPerLevel),
      });
    }
    console.log('\n=== FARM RING v2.1 · 12 关 Bot 无道具校准表 ===');
    for (const r of rows) {
      const rate = `${Math.round((r.wins / runsPerLevel) * 100)}%`;
      console.log(
        `Lv.${String(r.order).padStart(2, '0')} [${r.mode.padEnd(8)}] ${r.tag} | 胜率 ${rate.padStart(4)} | 平均剩余果 ${String(r.avgRem).padStart(3)} | 平均步数 ${String(r.avgSteps).padStart(2)} | 平均耗时 ${r.avgSec}s`
      );
    }
    // 硬断言：第 1、2 关新手教学必须 100% 通关
    expect(rows[0].wins).toBe(runsPerLevel);
    expect(rows[1].wins).toBe(runsPerLevel);
  }, 30000);
});
