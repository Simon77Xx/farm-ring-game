import type { ThemeId } from '../config/themeConfig';
import type { BoardMode } from './types';

export interface CampaignLevelMeta {
  order: number;
  levelId: number;
  mode: BoardMode;
  title: string;
  difficulty: 'easy' | 'normal' | 'hard' | 'boss';
  tag: string;
}

export interface DailyChallengeInfo {
  date: string;
  seed: number;
  mode: BoardMode;
  title: string;
  targetTimeSec: number;
  rewardDiamond: number;
}

export interface DailyBestRecord {
  stars: number;
  elapsedSec: number;
  usedItems: number;
}

export interface AudioPrefs {
  bgmEnabled: boolean;
  sfxEnabled: boolean;
  hapticEnabled: boolean;
}

export interface PlayerProgressionState {
  version: 1;
  playerId: string;
  nickname: string;
  diamonds: number;
  coins: number;
  winStreak: number;
  bestStreak: number;
  unlockedOrder: number;
  stars: Record<string, number>;
  themeId: ThemeId;
  ftueCompleted: boolean;
  audio: AudioPrefs;
  dailyBest: Record<string, DailyBestRecord>;
}

export const DEFAULT_CAMPAIGN_CATALOG: CampaignLevelMeta[] = [
  { order: 1, levelId: 1, mode: 'circular', title: '第 1 关', difficulty: 'easy', tag: '新手果园' },
  { order: 2, levelId: 101, mode: 'rect', title: '第 2 关', difficulty: 'easy', tag: '三弯初探' },
  { order: 3, levelId: 2, mode: 'circular', title: '第 3 关', difficulty: 'normal', tag: '九色环轨' },
  { order: 4, levelId: 102, mode: 'rect', title: '第 4 关', difficulty: 'hard', tag: '四层高塔' },
  { order: 5, levelId: 3, mode: 'circular', title: '第 5 关', difficulty: 'easy', tag: '丰收快车' },
  { order: 6, levelId: 103, mode: 'rect', title: '第 6 关', difficulty: 'normal', tag: '蛇形驿站' },
  { order: 7, levelId: 4, mode: 'circular', title: '第 7 关', difficulty: 'normal', tag: '旋风谷场' },
  { order: 8, levelId: 104, mode: 'rect', title: '第 8 关', difficulty: 'boss', tag: '金秋首领' },
  { order: 9, levelId: 5, mode: 'circular', title: '第 9 关', difficulty: 'easy', tag: '狂欢奖励' },
  { order: 10, levelId: 105, mode: 'rect', title: '第 10 关', difficulty: 'normal', tag: '星夜货运' },
  { order: 11, levelId: 6, mode: 'circular', title: '第 11 关', difficulty: 'hard', tag: '极限满仓' },
  { order: 12, levelId: 106, mode: 'rect', title: '第 12 关', difficulty: 'boss', tag: '庄园之巅' },
];

/**
 * 与 Go 后端 `game.ComputeDailyChallenge` 字节级一致的 FNV-1a 32-bit 哈希，
 * 确保离线与联机模式下每日同图种子 100% 相同。
 */
export function computeDailyChallengeLocal(dateStr?: string): DailyChallengeInfo {
  const now = new Date();
  const valid =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? dateStr
      : `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
  const input = `farm-ring-daily:${valid}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const mode: BoardMode = hash % 2 === 1 ? 'rect' : 'circular';
  const title = mode === 'rect' ? '每日高塔挑战' : '每日环轨挑战';
  const seed = 100000 + (hash % 899999);
  const targetTimeSec = 95 + (hash % 45);
  return {
    date: valid,
    seed,
    mode,
    title: `${title} (${valid.slice(5)})`,
    targetTimeSec,
    rewardDiamond: 25,
  };
}

export function evaluateStars(elapsedSec: number, usedItems: number, targetSec: number): 1 | 2 | 3 {
  if (usedItems === 0 && elapsedSec <= targetSec) return 3;
  if (usedItems <= 1 || elapsedSec <= targetSec * 1.45) return 2;
  return 1;
}

const STORAGE_KEY = 'farm_ring_progression_v1';
const DEVICE_KEY = 'farm_ring_device_id_v1';

function createDefaultState(): PlayerProgressionState {
  const devSuffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  return {
    version: 1,
    playerId: '',
    nickname: `农场主_${devSuffix}`,
    diamonds: 30,
    coins: 0,
    winStreak: 0,
    bestStreak: 0,
    unlockedOrder: 1,
    stars: {},
    themeId: 'orchard',
    ftueCompleted: false,
    audio: { bgmEnabled: true, sfxEnabled: true, hapticEnabled: true },
    dailyBest: {},
  };
}

export class ProgressionManager {
  state: PlayerProgressionState;
  catalog: CampaignLevelMeta[] = DEFAULT_CAMPAIGN_CATALOG.slice();

  constructor() {
    this.state = this.load();
  }

  static getOrCreateDeviceId(): string {
    try {
      const existing = globalThis.localStorage?.getItem(DEVICE_KEY);
      if (existing && existing.length >= 4) return existing;
      const gen = `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      globalThis.localStorage?.setItem(DEVICE_KEY, gen);
      return gen;
    } catch {
      return `mem_${Date.now().toString(36)}`;
    }
  }

  load(): PlayerProgressionState {
    try {
      const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw) as Partial<PlayerProgressionState>;
      const base = createDefaultState();
      return {
        ...base,
        ...parsed,
        version: 1,
        stars: parsed.stars && typeof parsed.stars === 'object' ? { ...parsed.stars } : {},
        audio: {
          ...base.audio,
          ...(parsed.audio ?? {}),
        },
        dailyBest: parsed.dailyBest && typeof parsed.dailyBest === 'object' ? { ...parsed.dailyBest } : {},
      };
    } catch {
      return createDefaultState();
    }
  }

  save(): void {
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // 忽略无 localStorage 或隐私模式错误
    }
  }

  getTotalStars(): number {
    return Object.values(this.state.stars).reduce((acc, s) => acc + Math.min(3, Math.max(0, s)), 0);
  }

  getMaxPossibleStars(): number {
    return this.catalog.length * 3;
  }

  setCatalog(levels: CampaignLevelMeta[]): void {
    if (Array.isArray(levels) && levels.length > 0) {
      this.catalog = levels.slice().sort((a, b) => a.order - b.order);
    }
  }

  getMetaByOrder(order: number): CampaignLevelMeta | undefined {
    return this.catalog.find((m) => m.order === order);
  }

  getMetaByLevelId(levelId: number): CampaignLevelMeta | undefined {
    return this.catalog.find((m) => m.levelId === levelId);
  }

  getNextLevelMeta(currentOrder: number): CampaignLevelMeta | undefined {
    return this.catalog.find((m) => m.order === currentOrder + 1);
  }

  isStreakBuffActive(): boolean {
    return this.state.winStreak >= 3;
  }

  recordLevelWin(order: number, stars: 1 | 2 | 3): { rewardCoins: number; rewardDiamonds: number } {
    const key = String(order);
    const prevStars = this.state.stars[key] ?? 0;
    if (stars > prevStars) this.state.stars[key] = stars;

    if (order >= this.state.unlockedOrder && order < this.catalog.length) {
      this.state.unlockedOrder = order + 1;
    }
    this.state.winStreak += 1;
    if (this.state.winStreak > this.state.bestStreak) {
      this.state.bestStreak = this.state.winStreak;
    }

    const firstClear = prevStars === 0;
    const rewardCoins = firstClear ? 120 + stars * 30 : 40 + stars * 10;
    const rewardDiamonds = firstClear ? 10 + (stars === 3 ? 5 : 0) : 0;
    this.state.coins += rewardCoins;
    this.state.diamonds += rewardDiamonds;
    this.save();
    return { rewardCoins, rewardDiamonds };
  }

  recordLevelLoss(): void {
    this.state.winStreak = 0;
    this.save();
  }

  recordDailyWin(date: string, stars: 1 | 2 | 3, elapsedSec: number, usedItems: number, rewardDiamonds: number): boolean {
    const prev = this.state.dailyBest[date];
    const isFirstToday = !prev;
    const isBetter =
      !prev ||
      stars > prev.stars ||
      (stars === prev.stars && elapsedSec < prev.elapsedSec) ||
      (stars === prev.stars && elapsedSec === prev.elapsedSec && usedItems < prev.usedItems);
    if (isBetter) {
      this.state.dailyBest[date] = { stars, elapsedSec: Number(elapsedSec.toFixed(2)), usedItems };
    }
    this.state.winStreak += 1;
    if (this.state.winStreak > this.state.bestStreak) {
      this.state.bestStreak = this.state.winStreak;
    }
    if (isFirstToday) {
      this.state.diamonds += rewardDiamonds;
      this.state.coins += 200;
    }
    this.save();
    return isFirstToday;
  }

  setTheme(themeId: ThemeId): void {
    this.state.themeId = themeId;
    this.save();
  }

  setFtueCompleted(): void {
    if (!this.state.ftueCompleted) {
      this.state.ftueCompleted = true;
      this.save();
    }
  }

  syncDiamonds(diamonds: number): void {
    this.state.diamonds = Math.max(0, Math.floor(diamonds));
    this.save();
  }

  mergeRemoteProfile(remote: {
    id?: string;
    nickname?: string;
    diamonds?: number;
    coins?: number;
    winStreak?: number;
    bestStreak?: number;
    unlockedOrder?: number;
    themeId?: string;
    stars?: Record<string, number>;
  }): void {
    if (remote.id) this.state.playerId = remote.id;
    if (remote.nickname) this.state.nickname = remote.nickname;
    if (typeof remote.diamonds === 'number') this.state.diamonds = Math.max(this.state.diamonds, remote.diamonds);
    if (typeof remote.coins === 'number') this.state.coins = Math.max(this.state.coins, remote.coins);
    if (typeof remote.winStreak === 'number') this.state.winStreak = Math.max(this.state.winStreak, remote.winStreak);
    if (typeof remote.bestStreak === 'number') this.state.bestStreak = Math.max(this.state.bestStreak, remote.bestStreak);
    if (typeof remote.unlockedOrder === 'number') {
      this.state.unlockedOrder = Math.max(this.state.unlockedOrder, remote.unlockedOrder);
    }
    if (remote.themeId === 'orchard' || remote.themeId === 'autumn' || remote.themeId === 'nightmarket') {
      this.state.themeId = remote.themeId;
    }
    if (remote.stars) {
      for (const [k, v] of Object.entries(remote.stars)) {
        if (typeof v === 'number' && v > (this.state.stars[k] ?? 0)) {
          this.state.stars[k] = v;
        }
      }
    }
    this.save();
  }
}
