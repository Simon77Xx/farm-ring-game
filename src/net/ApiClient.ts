import type { CampaignLevelMeta, DailyChallengeInfo } from '../core/ProgressionManager';

export interface LeaderboardEntry {
  playerId: string;
  nickname: string;
  stars: number;
  elapsedSec: number;
  usedItems: number;
  submittedAt: number;
}

export interface RemoteProfile {
  id: string;
  nickname: string;
  platform: string;
  diamonds: number;
  coins: number;
  winStreak: number;
  bestStreak: number;
  themeId: string;
  unlockedOrder: number;
  stars: Record<string, number>;
}

/**
 * 轻量 Go 后端 REST 客户端：
 * - 自动兼容同源 Go 托管与 VITE_API_BASE 环境变量；
 * - GitHub Pages 纯静态环境下探测失败后静默进入离线模式，绝不抛未捕获错误或阻塞游戏。
 */
export class ApiClient {
  private baseUrl: string;
  private token = '';
  connected = false;

  constructor() {
    const envBase = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE;
    this.baseUrl = envBase ? envBase.replace(/\/+$/, '') : '';
  }

  private get urlPrefix(): string {
    return this.baseUrl;
  }

  private async request<T>(path: string, init?: RequestInit, timeoutMs = 1800): Promise<T | null> {
    if (typeof fetch !== 'function') return null;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...((init?.headers as Record<string, string> | undefined) ?? {}),
      };
      if (this.token) {
        headers.Authorization = `Bearer ${this.token}`;
      }
      const res = await fetch(`${this.urlPrefix}${path}`, {
        ...init,
        headers,
        signal: ctrl?.signal,
      });
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async connectAndLogin(deviceId: string, nickname: string): Promise<RemoteProfile | null> {
    // 仅在显式配置 API 地址或非 github.io 域时探测同源后端，避免静态站多余 404 控制台报错
    const host = typeof location !== 'undefined' ? location.hostname : '';
    if (!this.baseUrl && host.endsWith('github.io')) {
      this.connected = false;
      return null;
    }
    const health = await this.request<{ status: string }>('/api/v1/health', undefined, 900);
    if (!health || health.status !== 'ok') {
      this.connected = false;
      return null;
    }
    const login = await this.request<{ token: string; profile: RemoteProfile }>('/api/v1/auth/guest', {
      method: 'POST',
      body: JSON.stringify({ deviceId, nickname, platform: 'web' }),
    });
    if (!login || !login.token) {
      this.connected = false;
      return null;
    }
    this.token = login.token;
    this.connected = true;
    return login.profile;
  }

  async fetchLevels(): Promise<CampaignLevelMeta[] | null> {
    if (!this.connected) return null;
    const resp = await this.request<{ levels: CampaignLevelMeta[] }>('/api/v1/levels');
    return resp?.levels ?? null;
  }

  async syncProfile(patch: Partial<RemoteProfile>): Promise<RemoteProfile | null> {
    if (!this.connected) return null;
    const resp = await this.request<{ profile: RemoteProfile }>('/api/v1/profile', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    return resp?.profile ?? null;
  }

  async uploadSave(saveJson: string): Promise<boolean> {
    if (!this.connected) return false;
    const resp = await this.request<{ ok: boolean }>('/api/v1/save', {
      method: 'PUT',
      body: saveJson,
    });
    return Boolean(resp?.ok);
  }

  async fetchSave(): Promise<string | null> {
    if (!this.connected) return null;
    const resp = await this.request<{ save: unknown }>('/api/v1/save');
    if (!resp || !resp.save) return null;
    return JSON.stringify(resp.save);
  }

  async fetchDaily(dateStr?: string): Promise<{ daily: DailyChallengeInfo; leaderboard: LeaderboardEntry[] } | null> {
    if (!this.connected) return null;
    const q = dateStr ? `?date=${encodeURIComponent(dateStr)}` : '';
    return this.request<{ daily: DailyChallengeInfo; leaderboard: LeaderboardEntry[] }>(`/api/v1/daily${q}`);
  }

  async submitDailyScore(payload: {
    date: string;
    stars: number;
    elapsedSec: number;
    usedItems: number;
  }): Promise<{ rank: number; leaderboard: LeaderboardEntry[] } | null> {
    if (!this.connected) return null;
    return this.request<{ rank: number; leaderboard: LeaderboardEntry[] }>('/api/v1/daily/score', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async reportReward(source: string, currency: 'diamonds' | 'coins', amount: number, refId?: string): Promise<void> {
    if (!this.connected) return;
    await this.request('/api/v1/economy/reward', {
      method: 'POST',
      body: JSON.stringify({ source, currency, amount, refId }),
    });
  }

  async trackEvent(eventName: string, levelId?: number, mode?: string, meta?: Record<string, unknown>): Promise<void> {
    if (!this.connected) return;
    await this.request('/api/v1/telemetry', {
      method: 'POST',
      body: JSON.stringify({ eventName, levelId, mode, meta }),
    });
  }
}
