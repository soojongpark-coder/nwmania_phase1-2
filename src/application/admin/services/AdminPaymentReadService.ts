import { Result }                        from '../../../shared/domain/result/Result';
import { NotFoundException }               from '../../../shared/domain/exceptions/ApplicationException';
import { ILogger }                         from '../../../infrastructure/logging/Logger';
import { IPaymentRequestRepository }       from '../../../domains/payment/domain/repository/IPaymentRequestRepository';
import { IPaymentIdempotencyRepository }   from '../../../domains/payment/domain/repository/IPaymentIdempotencyRepository';
import { PaymentId }                       from '../../../domains/payment/domain/value-objects/PaymentId.vo';
import {
  AdminPaymentDto,
  AdminPaymentStatusHistoryDto,
  AdminIdempotencyStatusDto,
  toAdminPaymentDto,
  toAdminPaymentStatusHistoryDto,
  toAdminIdempotencyStatusDto,
} from '../dtos/AdminPaymentReadDtos';

/**
 * AdminPaymentReadService — read-only service for admin payment inspection.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Provides three focused read capabilities for operator tooling: a full
 *   payment snapshot, a reconstructed status history, and idempotency key
 *   inspection. All methods are side-effect-free.
 *
 * ─── Method catalogue ─────────────────────────────────────────────────────────
 *
 *   getPaymentById         — full PaymentRequest snapshot with all transactions
 *   getPaymentStatusHistory — chronological status timeline reconstructed from
 *                            the aggregate's transaction list (no separate history
 *                            table — see design note below)
 *   getIdempotencyStatus   — idempotency key lookup for tracing duplicate requests
 *                            and replaying cached responses
 *
 * ─── Status history design note ──────────────────────────────────────────────
 *
 *   Unlike the Trade domain (which has `ITradeStateHistoryRepository`), the
 *   Payment domain does not persist a separate status-history log. The full
 *   status timeline is instead derived from the `PaymentRequest` aggregate's
 *   embedded `transactions` list:
 *
 *     - Each `PaymentTransaction` records exactly when it was created (PROCESSING),
 *       and when it reached a terminal state (SUCCEEDED / FAILED / CANCELLED).
 *     - These timestamps map directly onto the PaymentRequest's status changes.
 *     - Retries produce multiple PROCESSING→FAILED sequences before a final outcome.
 *
 *   This approach is sufficient for Phase 1 audit requirements and avoids the
 *   operational overhead of a separate history table.
 *
 * ─── Error handling ───────────────────────────────────────────────────────────
 *
 *   All methods return `Result<T>`. They never throw.
 *   - `NotFoundException` (HTTP 404) when no resource exists for the given ID/key.
 *
 * ─── Logging ──────────────────────────────────────────────────────────────────
 *
 *   Each method creates a scoped child logger:
 *     getPaymentById          → `{ service, method, paymentId }`
 *     getPaymentStatusHistory → `{ service, method, paymentId }`
 *     getIdempotencyStatus    → `{ service, method, idempotencyKey }`
 *
 *   Log levels:
 *     `debug` — method entry (before any I/O)
 *     `warn`  — resource not found
 *     `info`  — successful response assembled
 */
export class AdminPaymentReadService {
  private static readonly SERVICE_NAME = 'AdminPaymentReadService';

  constructor(
    private readonly _paymentRepo:     IPaymentRequestRepository,
    private readonly _idempotencyRepo: IPaymentIdempotencyRepository,
    private readonly _logger:          ILogger,
  ) {}

  // ─────────────────────────────────────────────────────────────────────────────
  // getPaymentById
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Retrieve a full payment request snapshot by its UUID.
   *
   * Returns every field an operator needs to understand the current state of a
   * payment, including the complete transaction list (all charge attempts).
   * Transactions are ordered oldest-first so the sequence of retries can be
   * read chronologically.
   *
   * @param paymentId  UUID string of the target PaymentRequest.
   * @returns          `Result.ok(AdminPaymentDto)` on success.
   *                   `Result.fail(NotFoundException)` when the payment does not exist.
   */
  async getPaymentById(paymentId: string): Promise<Result<AdminPaymentDto>> {
    const log = this._logger.child({
      service:   AdminPaymentReadService.SERVICE_NAME,
      method:    'getPaymentById',
      paymentId,
    });

    log.debug('Loading payment by id');

    const payment = await this._paymentRepo.findById(PaymentId.from(paymentId));

    if (!payment) {
      log.warn('Payment not found');
      return Result.fail(new NotFoundException('PaymentRequest', paymentId));
    }

    const dto = toAdminPaymentDto(payment);

    log.info('Payment snapshot assembled', {
      status:       dto.status,
      attemptCount: dto.attemptCount,
      isTerminal:   dto.isTerminal,
    });

    return Result.ok(dto);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // getPaymentStatusHistory
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Retrieve the reconstructed status history for a payment.
   *
   * The history is derived from the aggregate's embedded transaction list —
   * see the class-level design note for the reconstruction algorithm.
   *
   * Always returns at least one event (the initial PENDING state).
   * For payments with retries, the history shows every PROCESSING → FAILED
   * cycle followed by the final outcome.
   *
   * @param paymentId  UUID string of the target PaymentRequest.
   * @returns          `Result.ok(AdminPaymentStatusHistoryDto)` on success.
   *                   `Result.fail(NotFoundException)` when the payment does not exist.
   */
  async getPaymentStatusHistory(paymentId: string): Promise<Result<AdminPaymentStatusHistoryDto>> {
    const log = this._logger.child({
      service:   AdminPaymentReadService.SERVICE_NAME,
      method:    'getPaymentStatusHistory',
      paymentId,
    });

    log.debug('Loading payment status history');

    const payment = await this._paymentRepo.findById(PaymentId.from(paymentId));

    if (!payment) {
      log.warn('Payment not found');
      return Result.fail(new NotFoundException('PaymentRequest', paymentId));
    }

    const dto = toAdminPaymentStatusHistoryDto(payment);

    log.info('Payment status history assembled', { eventCount: dto.eventCount });

    return Result.ok(dto);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // getIdempotencyStatus
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Retrieve the idempotency record for a given key.
   *
   * Useful for operators investigating duplicate or in-flight payment requests:
   *   - `PROCESSING` — another request with this key is still in-flight.
   *   - `COMPLETED`  — the use case succeeded; a cached response is stored.
   *   - `FAILED`     — the use case failed; the key may be reused for a retry.
   *
   * The repository already applies TTL filtering — expired records are treated
   * as absent. If this method returns a DTO, the key was valid at the time of
   * the query. The `expiresAt` field shows when it will become recyclable.
   *
   * @param idempotencyKey  The raw idempotency key string to look up.
   * @returns               `Result.ok(AdminIdempotencyStatusDto)` on success.
   *                        `Result.fail(NotFoundException)` when the key does not
   *                        exist or has already expired.
   */
  async getIdempotencyStatus(
    idempotencyKey: string,
  ): Promise<Result<AdminIdempotencyStatusDto>> {
    const log = this._logger.child({
      service:        AdminPaymentReadService.SERVICE_NAME,
      method:         'getIdempotencyStatus',
      idempotencyKey,
    });

    log.debug('Loading idempotency record');

    const record = await this._idempotencyRepo.findByKey(idempotencyKey);

    if (!record) {
      log.warn('Idempotency record not found or expired');
      return Result.fail(new NotFoundException('IdempotencyRecord', idempotencyKey));
    }

    const dto = toAdminIdempotencyStatusDto(record);

    log.info('Idempotency record assembled', {
      status:     dto.status,
      hasPayload: dto.hasPayload,
    });

    return Result.ok(dto);
  }
}
