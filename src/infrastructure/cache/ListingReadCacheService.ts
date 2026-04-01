import { IReadCache }            from './IReadCache';
import { Listing }               from '../../domains/listing/domain/entities/Listing.entity';
import { ListingId }             from '../../domains/listing/domain/value-objects/ListingId.vo';
import { IListingRepository }    from '../../domains/listing/domain/repository/IListingRepository';
import {
  ListingReadModel,
  toListingReadModel,
}                                from '../../domains/listing/application/dtos/ListingReadModel';
import { ILogger }               from '../logging/Logger';
import { NULL_LOGGER }           from '../logging/NullLogger';

/**
 * Cache key prefix — prevents collisions with other cached entity types.
 */
const KEY_PREFIX = 'listing:';

/**
 * ListingReadCacheService — read-through cache for ListingReadModel.
 *
 * ─── How it works ─────────────────────────────────────────────────────────────
 *
 *   getById(listingId):
 *     1. Check cache for key "listing:{id}".
 *     2. HIT  → return cached ListingReadModel immediately.
 *     3. MISS → load from IListingRepository, project to ListingReadModel,
 *               store in cache, return.
 *
 *   invalidate(listingId):
 *     Called by use cases AFTER any mutation (price update, status change,
 *     attribute change, etc.) to ensure the next read gets fresh data.
 *
 * ─── What this service does NOT do ────────────────────────────────────────────
 *
 *   - Write-through: mutations go directly to the repository. The cache is
 *     invalidated, not updated, after writes.
 *   - Cache domain entities: only ListingReadModel (a DTO) is cached.
 *   - Guarantee freshness: a read may return slightly stale data. This is
 *     acceptable for listing display but NOT for order/payment decisions.
 *   - Break on cache failure: all cache errors are caught and logged.
 *     A failed cache degrades to a direct repository read.
 */
export class ListingReadCacheService {
  constructor(
    private readonly _cache:      IReadCache<ListingReadModel>,
    private readonly _listingRepo: IListingRepository,
    private readonly _logger:     ILogger = NULL_LOGGER,
    private readonly _defaultTtl: number  = 5 * 60 * 1_000, // 5 minutes
  ) {}

  /**
   * Read-through: return from cache if available, otherwise load from repo.
   * Returns undefined if the listing doesn't exist.
   */
  async getById(listingId: string): Promise<ListingReadModel | undefined> {
    const cacheKey = this._key(listingId);

    // 1. Try cache.
    try {
      const cached = await this._cache.get(cacheKey);
      if (cached) {
        this._logger.debug?.('ListingCache HIT', { listingId });
        return cached;
      }
    } catch (err) {
      this._logger.warn?.('ListingCache get failed — falling through', {
        listingId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // 2. Cache miss — load from repository.
    this._logger.debug?.('ListingCache MISS', { listingId });

    const listing = await this._listingRepo.findById(ListingId.from(listingId));
    if (!listing) return undefined;

    const readModel = toListingReadModel(listing);

    // 3. Populate cache (best-effort).
    try {
      await this._cache.set(cacheKey, readModel, this._defaultTtl);
    } catch (err) {
      this._logger.warn?.('ListingCache set failed — proceeding without cache', {
        listingId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    return readModel;
  }

  /**
   * Bulk read-through for multiple listing IDs.
   * Returns a Map of listingId → ListingReadModel (missing listings omitted).
   */
  async getMany(listingIds: readonly string[]): Promise<Map<string, ListingReadModel>> {
    const result = new Map<string, ListingReadModel>();

    for (const id of listingIds) {
      const model = await this.getById(id);
      if (model) result.set(id, model);
    }

    return result;
  }

  // ─── Invalidation hooks ───────────────────────────────────────────────

  /**
   * Invalidate a single listing's cache entry.
   * Call after any mutation: price update, status change, attribute change, etc.
   */
  async invalidate(listingId: string): Promise<void> {
    try {
      await this._cache.invalidate(this._key(listingId));
      this._logger.debug?.('ListingCache invalidated', { listingId });
    } catch (err) {
      this._logger.warn?.('ListingCache invalidate failed', {
        listingId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Invalidate multiple listings at once.
   * Call after batch operations.
   */
  async invalidateMany(listingIds: readonly string[]): Promise<void> {
    try {
      await this._cache.invalidateMany(listingIds.map((id) => this._key(id)));
    } catch (err) {
      this._logger.warn?.('ListingCache invalidateMany failed', {
        count: listingIds.length,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Flush the entire listing cache.
   * Use after deployments or data migrations.
   */
  async flush(): Promise<void> {
    await this._cache.clear();
    this._logger.info?.('ListingCache flushed');
  }

  // ─── Diagnostics ──────────────────────────────────────────────────────

  /**
   * Check whether a listing is currently cached (not expired).
   */
  async isCached(listingId: string): Promise<boolean> {
    try {
      return await this._cache.has(this._key(listingId));
    } catch {
      return false;
    }
  }

  // ─── Private ──────────────────────────────────────────────────────────

  private _key(listingId: string): string {
    return `${KEY_PREFIX}${listingId}`;
  }
}
