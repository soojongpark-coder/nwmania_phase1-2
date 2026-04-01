import { InMemoryReadCache } from './InMemoryReadCache';

describe('InMemoryReadCache', () => {
  let cache: InMemoryReadCache<string>;

  beforeEach(() => {
    cache = new InMemoryReadCache<string>(60_000);
  });

  describe('get/set', () => {
    it('returns undefined on miss', async () => {
      expect(await cache.get('missing')).toBeUndefined();
    });

    it('returns value after set', async () => {
      await cache.set('key', 'value');
      expect(await cache.get('key')).toBe('value');
    });

    it('overwrites existing key', async () => {
      await cache.set('key', 'v1');
      await cache.set('key', 'v2');
      expect(await cache.get('key')).toBe('v2');
    });
  });

  describe('TTL', () => {
    it('returns undefined after TTL expires', async () => {
      const shortCache = new InMemoryReadCache<string>(1); // 1ms
      await shortCache.set('key', 'value');
      await new Promise((r) => setTimeout(r, 10));
      expect(await shortCache.get('key')).toBeUndefined();
    });

    it('respects per-set TTL override', async () => {
      await cache.set('key', 'value', 1); // 1ms override
      await new Promise((r) => setTimeout(r, 10));
      expect(await cache.get('key')).toBeUndefined();
    });

    it('no expiry when TTL is 0', async () => {
      const noTtlCache = new InMemoryReadCache<string>(0);
      await noTtlCache.set('key', 'value');
      expect(await noTtlCache.get('key')).toBe('value');
    });
  });

  describe('invalidate', () => {
    it('removes a key', async () => {
      await cache.set('key', 'value');
      await cache.invalidate('key');
      expect(await cache.get('key')).toBeUndefined();
    });

    it('no-op for missing key', async () => {
      await cache.invalidate('nonexistent'); // should not throw
    });
  });

  describe('invalidateMany', () => {
    it('removes multiple keys', async () => {
      await cache.set('a', '1');
      await cache.set('b', '2');
      await cache.invalidateMany(['a', 'b']);
      expect(await cache.get('a')).toBeUndefined();
      expect(await cache.get('b')).toBeUndefined();
    });
  });

  describe('clear', () => {
    it('removes all entries', async () => {
      await cache.set('a', '1');
      await cache.set('b', '2');
      await cache.clear();
      expect(cache.size).toBe(0);
    });
  });

  describe('has', () => {
    it('returns false for missing key', async () => {
      expect(await cache.has('missing')).toBe(false);
    });

    it('returns true for existing key', async () => {
      await cache.set('key', 'value');
      expect(await cache.has('key')).toBe(true);
    });

    it('returns false for expired key', async () => {
      const shortCache = new InMemoryReadCache<string>(1);
      await shortCache.set('key', 'value');
      await new Promise((r) => setTimeout(r, 10));
      expect(await shortCache.has('key')).toBe(false);
    });
  });
});
