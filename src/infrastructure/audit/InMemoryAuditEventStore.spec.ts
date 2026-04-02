import { InMemoryAuditEventStore } from './InMemoryAuditEventStore';
import { AuditEvent } from './IAuditEventStore';

function makeEvent(statusCode: number, overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    eventId:       `evt-${Math.random().toString(36).slice(2)}`,
    timestamp:     new Date().toISOString(),
    method:        'GET',
    path:          '/api/v1/test',
    statusCode,
    userId:        'user-1',
    ip:            '127.0.0.1',
    userAgent:     'test-agent',
    durationMs:    5,
    correlationId: 'corr-1',
    ...overrides,
  };
}

describe('InMemoryAuditEventStore', () => {
  let store: InMemoryAuditEventStore;

  beforeEach(() => {
    store = new InMemoryAuditEventStore(100);
  });

  describe('append', () => {
    it('adds events and increases size', () => {
      expect(store.size).toBe(0);
      store.append(makeEvent(401));
      expect(store.size).toBe(1);
      store.append(makeEvent(403));
      expect(store.size).toBe(2);
    });

    it('evicts oldest events when exceeding max size', () => {
      const smallStore = new InMemoryAuditEventStore(3);
      smallStore.append(makeEvent(401, { path: '/first' }));
      smallStore.append(makeEvent(401, { path: '/second' }));
      smallStore.append(makeEvent(401, { path: '/third' }));
      smallStore.append(makeEvent(401, { path: '/fourth' }));

      expect(smallStore.size).toBe(3);
      // Oldest (/first) should be evicted.
      const all = smallStore.findByStatusCode(401, 10);
      const paths = all.map((e) => e.path);
      expect(paths).not.toContain('/first');
      expect(paths).toContain('/fourth');
    });
  });

  describe('findByStatusCode', () => {
    it('returns events matching the status code in reverse order', () => {
      store.append(makeEvent(401, { path: '/a' }));
      store.append(makeEvent(200, { path: '/b' }));
      store.append(makeEvent(401, { path: '/c' }));

      const result = store.findByStatusCode(401, 10);
      expect(result.length).toBe(2);
      expect(result[0].path).toBe('/c'); // newest first
      expect(result[1].path).toBe('/a');
    });

    it('respects the limit parameter', () => {
      for (let i = 0; i < 10; i++) store.append(makeEvent(403));
      const result = store.findByStatusCode(403, 3);
      expect(result.length).toBe(3);
    });
  });

  describe('findByStatusCodes', () => {
    it('returns events matching any of the given status codes', () => {
      store.append(makeEvent(401));
      store.append(makeEvent(403));
      store.append(makeEvent(200));
      store.append(makeEvent(429));

      const result = store.findByStatusCodes([401, 403], 10);
      expect(result.length).toBe(2);
      expect(result.every((e) => [401, 403].includes(e.statusCode))).toBe(true);
    });
  });

  describe('findByUserId', () => {
    it('returns events for a specific user', () => {
      store.append(makeEvent(401, { userId: 'alice' }));
      store.append(makeEvent(403, { userId: 'bob' }));
      store.append(makeEvent(401, { userId: 'alice' }));

      const result = store.findByUserId('alice', 10);
      expect(result.length).toBe(2);
      expect(result.every((e) => e.userId === 'alice')).toBe(true);
    });
  });

  describe('countByStatusCode', () => {
    it('counts events with a specific status code', () => {
      store.append(makeEvent(401));
      store.append(makeEvent(401));
      store.append(makeEvent(403));

      expect(store.countByStatusCode(401)).toBe(2);
      expect(store.countByStatusCode(403)).toBe(1);
      expect(store.countByStatusCode(200)).toBe(0);
    });
  });

  describe('clear', () => {
    it('removes all events', () => {
      store.append(makeEvent(401));
      store.append(makeEvent(403));
      expect(store.size).toBe(2);
      store.clear();
      expect(store.size).toBe(0);
    });
  });
});
