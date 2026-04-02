import { AuditEvent, IAuditEventStore } from './IAuditEventStore';

/**
 * InMemoryAuditEventStore — bounded in-memory ring buffer for audit events.
 *
 * Keeps the most recent N events (default 10,000). Older events are evicted
 * on insertion — no unbounded growth.
 *
 * Thread-safe for single-threaded Node.js. For production with multiple
 * workers, replace with a DB-backed implementation.
 */
export class InMemoryAuditEventStore implements IAuditEventStore {
  private readonly _events: AuditEvent[] = [];
  private readonly _maxSize: number;

  constructor(maxSize = 10_000) {
    this._maxSize = maxSize;
  }

  append(event: AuditEvent): void {
    this._events.push(event);
    // Evict oldest when exceeding capacity.
    if (this._events.length > this._maxSize) {
      this._events.splice(0, this._events.length - this._maxSize);
    }
  }

  findByStatusCode(statusCode: number, limit: number): AuditEvent[] {
    const result: AuditEvent[] = [];
    for (let i = this._events.length - 1; i >= 0 && result.length < limit; i--) {
      if (this._events[i].statusCode === statusCode) {
        result.push(this._events[i]);
      }
    }
    return result;
  }

  findByStatusCodes(statusCodes: number[], limit: number): AuditEvent[] {
    const codeSet = new Set(statusCodes);
    const result: AuditEvent[] = [];
    for (let i = this._events.length - 1; i >= 0 && result.length < limit; i--) {
      if (codeSet.has(this._events[i].statusCode)) {
        result.push(this._events[i]);
      }
    }
    return result;
  }

  findByUserId(userId: string, limit: number): AuditEvent[] {
    const result: AuditEvent[] = [];
    for (let i = this._events.length - 1; i >= 0 && result.length < limit; i--) {
      if (this._events[i].userId === userId) {
        result.push(this._events[i]);
      }
    }
    return result;
  }

  countByStatusCode(statusCode: number): number {
    let count = 0;
    for (const e of this._events) {
      if (e.statusCode === statusCode) count++;
    }
    return count;
  }

  get size(): number {
    return this._events.length;
  }

  /** Test helper — remove all events. */
  clear(): void {
    this._events.length = 0;
  }
}
