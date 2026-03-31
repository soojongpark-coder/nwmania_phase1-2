import { Result } from '../../../../shared/domain/result/Result';
import { IPaymentIdempotencyRepository } from '../../domain/repository/IPaymentIdempotencyRepository';
import { IdempotencyKey } from '../../domain/value-objects/IdempotencyKey.vo';
import { IdempotencyRecord } from '../../domain/idempotency/IdempotencyRecord';
import { DuplicatePaymentRequestException } from '../exceptions/PaymentApplicationExceptions';

// ─── Check result ─────────────────────────────────────────────────────────────

/**
 * Discriminated union returned by PaymentIdempotencyService.check().
 *
 * The use case switches on `type` to decide the next step:
 *
 *   FRESH     — key has never been seen (or has expired). Proceed with creation.
 *   IN_FLIGHT — a concurrent request with this key is being processed RIGHT NOW.
 *               Return 409 and ask the client to retry.
 *   COMPLETED — a previous request with this key succeeded. Replay cachedPayload.
 *   FAILED    — a previous request with this key failed. The key may be reused
 *               for a retry by calling beginProcessing() again.
 */
export type IdempotencyCheckResult =
  | { type: 'FRESH' }
  | { type: 'IN_FLIGHT'; paymentId: string }
  | { type: 'COMPLETED'; paymentId: string; cachedPayload: string }
  | { type: 'FAILED';    paymentId: string };

// ─── Default TTL ──────────────────────────────────────────────────────────────

/** Default idempotency record TTL: 24 hours. */
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

// ─── Service ──────────────────────────────────────────────────────────────────

/**
 * PaymentIdempotencyService — guards PaymentRequest creation against duplicate
 * submissions.
 *
 * ─── The three-phase protocol ─────────────────────────────────────────────────
 *
 *   Phase 1 — check(key)
 *     Inspect the current state of the key. Use the result to decide whether
 *     to proceed, replay a cached response, or reject the request.
 *
 *   Phase 2 — beginProcessing(key, paymentId)
 *     Register the key as "in flight". Any concurrent request that calls
 *     check() after this point will see IN_FLIGHT and receive a 409.
 *
 *   Phase 3a — complete(key, cachedPayload)
 *     Called after the PaymentRequest is saved. Transitions the record to
 *     COMPLETED and stores the serialised response. Future requests with the
 *     same key replay this payload exactly — no DB round-trip needed.
 *
 *   Phase 3b — fail(key)
 *     Called when the use case fails (domain error, infra error, etc.).
 *     Transitions the record to FAILED, allowing the same key to be retried.
 *
 * ─── Usage pattern in a use case ─────────────────────────────────────────────
 *
 * @example
 * async execute(request): Promise<Result<CreatePaymentResponseDto>> {
 *   const key = IdempotencyKey.from(request.idempotencyKey);
 *
 *   // Phase 1: check
 *   const check = await this._idempotencyService.check(key);
 *   if (check.type === 'COMPLETED') {
 *     return Result.ok(JSON.parse(check.cachedPayload) as CreatePaymentResponseDto);
 *   }
 *   if (check.type === 'IN_FLIGHT') {
 *     return Result.fail(new DuplicatePaymentRequestException(key.value));
 *   }
 *   // FAILED and FRESH both proceed:
 *
 *   // Phase 2: claim the key
 *   const begin = await this._idempotencyService.beginProcessing(key, paymentId);
 *   if (begin.isFailure) return Result.fail(begin.error);
 *
 *   try {
 *     // Do the actual work
 *     const payment = PaymentRequest.create({ ... });
 *     await this._paymentRepo.save(payment);
 *     const response = toCreatePaymentResponseDto(payment);
 *
 *     // Phase 3a: mark complete and cache the response
 *     await this._idempotencyService.complete(key, JSON.stringify(response));
 *     return Result.ok(response);
 *
 *   } catch (err) {
 *     // Phase 3b: mark failed so the key can be retried
 *     await this._idempotencyService.fail(key);
 *     throw err;
 *   }
 * }
 *
 * ─── TTL ──────────────────────────────────────────────────────────────────────
 *
 *   Records expire after `ttlMs` (default: 24 hours). Expired records are treated
 *   as FRESH by check(), allowing key recycling. Configure via constructor options.
 *
 * ─── No external cache required ───────────────────────────────────────────────
 *
 *   The service depends only on IPaymentIdempotencyRepository. The in-memory
 *   implementation (InMemoryPaymentIdempotencyRepository) requires no Redis,
 *   Memcached, or other external dependency — suitable for Phase 1.
 */
export class PaymentIdempotencyService {
  private readonly _ttlMs: number;

  constructor(
    private readonly _repo: IPaymentIdempotencyRepository,
    options?: { ttlMs?: number },
  ) {
    this._ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
  }

  // ─── Phase 1 ───────────────────────────────────────────────────────────────

  /**
   * Inspect the current state of an idempotency key.
   *
   * The repository's `findByKey()` returns `undefined` for expired/missing records,
   * so this method never needs to check `expiresAt` directly.
   *
   * @param key  The idempotency key to check.
   * @returns    A discriminated union describing what to do next.
   */
  async check(key: IdempotencyKey): Promise<IdempotencyCheckResult> {
    const record = await this._repo.findByKey(key.value);

    if (!record) {
      return { type: 'FRESH' };
    }

    switch (record.status) {
      case 'PROCESSING':
        return { type: 'IN_FLIGHT', paymentId: record.paymentId };

      case 'COMPLETED':
        return {
          type:          'COMPLETED',
          paymentId:     record.paymentId,
          // cachedPayload is guaranteed non-null for COMPLETED records.
          cachedPayload: record.cachedPayload!,
        };

      case 'FAILED':
        return { type: 'FAILED', paymentId: record.paymentId };
    }
  }

  // ─── Phase 2 ───────────────────────────────────────────────────────────────

  /**
   * Register the key as "currently being processed".
   *
   * Creates a PROCESSING record that makes concurrent requests see IN_FLIGHT.
   *
   * ─── Retry semantics ──────────────────────────────────────────────────────
   *
   *   - FRESH key  : new record created.
   *   - FAILED key : old record replaced (the previous attempt failed, so the
   *                  same key is recycled for this retry attempt).
   *   - PROCESSING or COMPLETED key : returns Result.fail with
   *     DuplicatePaymentRequestException — the caller should surface a 409.
   *
   * This is a safety net in addition to the check() + switch flow above.
   * In the typical flow the use case checks first, so this guard only fires
   * if two requests race between the check and this call.
   *
   * @param key        The idempotency key to claim.
   * @param paymentId  The ID of the PaymentRequest being created (caller-generated).
   *
   * @returns Result.void() on success, Result.fail(DuplicatePaymentRequestException)
   *          when the key is already live.
   */
  async beginProcessing(key: IdempotencyKey, paymentId: string): Promise<Result<void>> {
    const existing = await this._repo.findByKey(key.value);

    if (existing && (existing.status === 'PROCESSING' || existing.status === 'COMPLETED')) {
      return Result.fail(new DuplicatePaymentRequestException(key.value));
    }

    // FRESH or FAILED — register as PROCESSING.
    const now = new Date();
    const record: IdempotencyRecord = {
      key:           key.value,
      paymentId,
      status:        'PROCESSING',
      cachedPayload: null,
      createdAt:     now,
      processedAt:   null,
      expiresAt:     new Date(now.getTime() + this._ttlMs),
    };

    await this._repo.save(record);
    return Result.void();
  }

  // ─── Phase 3a ──────────────────────────────────────────────────────────────

  /**
   * Transition the record from PROCESSING → COMPLETED and cache the response.
   *
   * Call this immediately after the PaymentRequest has been saved to the
   * repository. The `cachedPayload` will be returned verbatim to all future
   * requests with the same key within the TTL window.
   *
   * @param key            The key to mark as complete.
   * @param cachedPayload  The JSON-serialised response DTO to cache.
   *                       Pass `JSON.stringify(responseDto)` here.
   *
   * @throws Error when no PROCESSING record exists for the key, which indicates
   *               the use case forgot to call beginProcessing() first.
   */
  async complete(key: IdempotencyKey, cachedPayload: string): Promise<void> {
    const record = await this._repo.findByKey(key.value);

    if (!record || record.status !== 'PROCESSING') {
      throw new Error(
        `PaymentIdempotencyService.complete(): expected a PROCESSING record for ` +
          `key "${key.value}" but found ${record ? `"${record.status}"` : 'nothing'}. ` +
          `Ensure beginProcessing() was called before complete().`,
      );
    }

    await this._repo.save({
      ...record,
      status:        'COMPLETED',
      cachedPayload,
      processedAt:   new Date(),
    });
  }

  // ─── Phase 3b ──────────────────────────────────────────────────────────────

  /**
   * Transition the record from PROCESSING → FAILED.
   *
   * Call this in the catch block of your use case when creation fails. A FAILED
   * key may be retried — the next call to beginProcessing() with the same key
   * will succeed and overwrite this record.
   *
   * @param key  The key to mark as failed.
   *
   * @throws Error when no PROCESSING record exists for the key.
   */
  async fail(key: IdempotencyKey): Promise<void> {
    const record = await this._repo.findByKey(key.value);

    if (!record || record.status !== 'PROCESSING') {
      throw new Error(
        `PaymentIdempotencyService.fail(): expected a PROCESSING record for ` +
          `key "${key.value}" but found ${record ? `"${record.status}"` : 'nothing'}. ` +
          `Ensure beginProcessing() was called before fail().`,
      );
    }

    await this._repo.save({
      ...record,
      status:      'FAILED',
      processedAt: new Date(),
    });
  }
}
