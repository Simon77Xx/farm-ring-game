/**
 * 强类型 EventBus（快照安全分发与句柄存活校验）：
 * 1. publish() 采用订阅快照分发，防止回调中增删订阅引发遍历异常；
 * 2. 每个订阅条目带独立 alive 存活状态，同一轮分发中若前一个回调退订/销毁了后续监听者，
 *    后续监听者会被立刻跳过，杜绝“已销毁对象仍被同轮事件调用”的悬垂回调隐患。
 */
export interface SubscriptionHandle {
  readonly id: number;
  readonly active: boolean;
  unsubscribe(): void;
}

interface SubscriberEntry<T> {
  id: number;
  alive: boolean;
  handler: (payload: T) => void;
  isOwnerAlive?: () => boolean;
}

export class EventBus<TEvents extends { [K in keyof TEvents]: unknown }> {
  private nextId = 1;
  private channels = new Map<keyof TEvents, SubscriberEntry<unknown>[]>();
  private index = new Map<number, { event: keyof TEvents; entry: SubscriberEntry<unknown> }>();

  subscribe<K extends keyof TEvents>(
    event: K,
    handler: (payload: TEvents[K]) => void,
    isOwnerAlive?: () => boolean
  ): SubscriptionHandle {
    const id = this.nextId++;
    const entry: SubscriberEntry<unknown> = {
      id,
      alive: true,
      handler: handler as (payload: unknown) => void,
      isOwnerAlive,
    };
    let list = this.channels.get(event);
    if (!list) {
      list = [];
      this.channels.set(event, list);
    }
    list.push(entry);
    this.index.set(id, { event, entry });

    return {
      id,
      get active() {
        return entry.alive;
      },
      unsubscribe: () => this.unsubscribe(id),
    };
  }

  unsubscribe(subId: number): boolean {
    const rec = this.index.get(subId);
    if (!rec) return false;
    // 立刻将 alive 置为 false，确保当前正在进行中的 publish 快照也不会再调用该条目
    rec.entry.alive = false;
    this.index.delete(subId);
    const list = this.channels.get(rec.event);
    if (list) {
      const idx = list.indexOf(rec.entry);
      if (idx >= 0) list.splice(idx, 1);
    }
    return true;
  }

  publish<K extends keyof TEvents>(event: K, payload: TEvents[K]): void {
    const list = this.channels.get(event);
    if (!list || list.length === 0) return;
    const snapshot = list.slice();
    for (const entry of snapshot) {
      if (!entry.alive) continue;
      if (entry.isOwnerAlive && !entry.isOwnerAlive()) {
        this.unsubscribe(entry.id);
        continue;
      }
      entry.handler(payload);
    }
  }

  clear(): void {
    for (const { entry } of this.index.values()) {
      entry.alive = false;
    }
    this.index.clear();
    this.channels.clear();
  }

  listenerCount<K extends keyof TEvents>(event: K): number {
    return this.channels.get(event)?.length ?? 0;
  }
}
