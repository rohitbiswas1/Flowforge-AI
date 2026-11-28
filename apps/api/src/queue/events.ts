import { EventEmitter } from 'node:events';
import type { Redis } from 'ioredis';
import type { ExecutionEvent } from '../engine/types.js';
import { createRedisConnection } from './redis.js';

const MAX_BUFFERED_EVENTS = 100;
const CHANNEL_PREFIX = 'flowforge:exec-events:';

class ExecutionEventBus {
  private localEmitter = new EventEmitter();
  private buffers = new Map<string, ExecutionEvent[]>();
  private pub: Redis | null = null;
  private sub: Redis | null = null;
  private subscribedChannels = new Set<string>();

  private ensurePub(): Redis | null {
    if (this.pub) return this.pub;
    try {
      this.pub = createRedisConnection('events-pub');
      this.pub.connect().catch(() => {});
      return this.pub;
    } catch {
      return null;
    }
  }

  private ensureSub(): Redis | null {
    if (this.sub) return this.sub;
    try {
      this.sub = createRedisConnection('events-sub');
      this.sub.on('message', (channel, message) => {
        if (!channel.startsWith(CHANNEL_PREFIX)) return;
        const executionId = channel.slice(CHANNEL_PREFIX.length);
        try {
          const event = JSON.parse(message) as ExecutionEvent;
          this.pushToBuffer(executionId, event);
          this.localEmitter.emit(executionId, event);
        } catch {
          // ignore malformed event
        }
      });
      this.sub.connect().catch(() => {});
      return this.sub;
    } catch {
      return null;
    }
  }

  private pushToBuffer(executionId: string, event: ExecutionEvent): void {
    const list = this.buffers.get(executionId) ?? [];
    if (list.some((e) => e.id === event.id)) return;
    list.push(event);
    if (list.length > MAX_BUFFERED_EVENTS) {
      list.shift();
    }
    this.buffers.set(executionId, list);
  }

  async publish(event: ExecutionEvent): Promise<void> {
    this.pushToBuffer(event.executionId, event);
    const pub = this.ensurePub();
    if (pub && pub.status === 'ready') {
      try {
        await pub.publish(`${CHANNEL_PREFIX}${event.executionId}`, JSON.stringify(event));
        return;
      } catch {
        // fallback to local emit
      }
    }
    this.localEmitter.emit(event.executionId, event);
  }

  getBufferedSince(executionId: string, lastEventId?: string): ExecutionEvent[] {
    const list = this.buffers.get(executionId) ?? [];
    if (!lastEventId) return list;
    const idx = list.findIndex((e) => e.id === lastEventId);
    if (idx === -1) return list;
    return list.slice(idx + 1);
  }

  subscribe(executionId: string, listener: (event: ExecutionEvent) => void): () => void {
    const channel = `${CHANNEL_PREFIX}${executionId}`;
    const sub = this.ensureSub();
    if (sub && !this.subscribedChannels.has(channel)) {
      this.subscribedChannels.add(channel);
      sub.subscribe(channel).catch(() => {});
    }

    this.localEmitter.on(executionId, listener);
    return () => {
      this.localEmitter.off(executionId, listener);
      if (this.localEmitter.listenerCount(executionId) === 0 && sub && this.subscribedChannels.has(channel)) {
        this.subscribedChannels.delete(channel);
        sub.unsubscribe(channel).catch(() => {});
      }
    };
  }

  async close(): Promise<void> {
    this.pub?.disconnect();
    this.sub?.disconnect();
    this.pub = null;
    this.sub = null;
  }
}

export const executionEventBus = new ExecutionEventBus();
