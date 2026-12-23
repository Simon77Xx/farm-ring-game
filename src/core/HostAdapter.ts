import type { GameStatus } from './types';

export interface HostLevelResultPayload {
  levelId: number;
  status: Extract<GameStatus, 'Won' | 'Lost'>;
  elapsedSec: number;
  collectedTiles: number;
  usedItems: number;
}

/**
 * 多端宿主接入契约（Web 本地 / Go 后端联机 / 未来微信或抖音小游戏 SDK 桥接）。
 */
export interface IGameHostAdapter {
  onModuleMounted(levelId: number): void;
  onPauseChanged(paused: boolean, reason: 'user' | 'background'): void;
  onReportLevelResult(result: HostLevelResultPayload): void;
  onModuleWillUnmount(): void;
  saveBlob(key: string, json: string): void;
  loadBlob(key: string): string | null;
  triggerHaptic?(kind: 'light' | 'medium' | 'heavy'): void;
  trackEvent?(eventName: string, meta?: Record<string, unknown>): void;
}

type MiniGameGlobal = {
  vibrateShort?: (opts?: { type?: 'light' | 'medium' | 'heavy' }) => void;
  setStorageSync?: (k: string, v: string) => void;
  getStorageSync?: (k: string) => string;
};

function detectMiniGameApi(): MiniGameGlobal | null {
  const g = globalThis as unknown as { wx?: MiniGameGlobal; tt?: MiniGameGlobal };
  return g.tt ?? g.wx ?? null;
}

/** 默认浏览器 / 小游戏自动适配宿主 */
export class BrowserHostAdapter implements IGameHostAdapter {
  readonly logs: string[] = [];
  private hapticEnabled = true;

  setHapticEnabled(enabled: boolean): void {
    this.hapticEnabled = enabled;
  }

  onModuleMounted(levelId: number): void {
    this.logs.push(`mounted:lv${levelId}`);
  }

  onPauseChanged(paused: boolean, reason: 'user' | 'background'): void {
    this.logs.push(`pause:${paused}:${reason}`);
  }

  onReportLevelResult(result: HostLevelResultPayload): void {
    this.logs.push(`result:lv${result.levelId}:${result.status}:${result.collectedTiles}`);
  }

  onModuleWillUnmount(): void {
    this.logs.push('unmount');
  }

  saveBlob(key: string, json: string): void {
    const mini = detectMiniGameApi();
    if (mini?.setStorageSync) {
      try {
        mini.setStorageSync(key, json);
        return;
      } catch {
        // 回退 localStorage
      }
    }
    try {
      globalThis.localStorage?.setItem(key, json);
    } catch {
      // 隐私模式或测试环境无 localStorage 时静默兜底
    }
  }

  loadBlob(key: string): string | null {
    const mini = detectMiniGameApi();
    if (mini?.getStorageSync) {
      try {
        const val = mini.getStorageSync(key);
        if (val) return val;
      } catch {
        // 回退 localStorage
      }
    }
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  triggerHaptic(kind: 'light' | 'medium' | 'heavy'): void {
    if (!this.hapticEnabled) return;
    const mini = detectMiniGameApi();
    if (mini?.vibrateShort) {
      try {
        mini.vibrateShort({ type: kind });
        return;
      } catch {
        // 忽略小游戏权限失败
      }
    }
    try {
      const nav = globalThis.navigator as { vibrate?: (p: number | number[]) => boolean } | undefined;
      if (nav?.vibrate) {
        nav.vibrate(kind === 'heavy' ? 28 : kind === 'medium' ? 16 : 8);
      }
    } catch {
      // 桌面浏览器静默忽略
    }
  }

  trackEvent(eventName: string, meta?: Record<string, unknown>): void {
    this.logs.push(`event:${eventName}:${meta ? JSON.stringify(meta) : ''}`);
  }
}
