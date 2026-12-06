import type { GameStatus } from './types';

export interface HostLevelResultPayload {
  levelId: number;
  status: Extract<GameStatus, 'Won' | 'Lost'>;
  elapsedSec: number;
  collectedTiles: number;
  usedItems: number;
}

/**
 * 大型 App 宿主接入契约（模块化宿主环境适配接口）：
 * 业务主 App 通过该接口将游戏子模块嵌入大厅/活动页，统一接管初始化、前后台暂停、结算上报与卸载。
 */
export interface IGameHostAdapter {
  onModuleMounted(levelId: number): void;
  onPauseChanged(paused: boolean, reason: 'user' | 'background'): void;
  onReportLevelResult(result: HostLevelResultPayload): void;
  onModuleWillUnmount(): void;
  saveBlob(key: string, json: string): void;
  loadBlob(key: string): string | null;
}

/** 默认浏览器本地宿主适配器（接入 localStorage 与 document visibilitychange） */
export class BrowserHostAdapter implements IGameHostAdapter {
  readonly logs: string[] = [];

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
    try {
      globalThis.localStorage?.setItem(key, json);
    } catch {
      // 隐私模式或测试环境无 localStorage 时静默兜底
    }
  }

  loadBlob(key: string): string | null {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }
}
