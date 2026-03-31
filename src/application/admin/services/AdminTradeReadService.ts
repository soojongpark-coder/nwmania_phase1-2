import { Result }                        from '../../../shared/domain/result/Result';
import { NotFoundException }               from '../../../shared/domain/exceptions/ApplicationException';
import { ILogger }                         from '../../../infrastructure/logging/Logger';
import { ITradeRepository }                from '../../../domains/trade/domain/repository/ITradeRepository';
import { ITradeStateHistoryRepository }    from '../../../domains/trade/domain/repository/ITradeStateHistoryRepository';
import { IPaymentRequestRepository }       from '../../../domains/payment/domain/repository/IPaymentRequestRepository';
import { TradeId }                         from '../../../domains/trade/domain/value-objects/TradeId.vo';
import {
  AdminTradeDto,
  AdminTradeStateHistoryDto,
  AdminTradeTimestampsDto,
  AdminTradePaymentLinkDto,
  toAdminTradeDto,
  toAdminTradeStateHistoryDto,
  toAdminTradeTimestampsDto,
} from '../dtos/AdminTradeReadDtos';

/**
 * AdminTradeReadService — read-only service for admin trade inspection.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Provides a set of focused read methods for the admin layer to inspect
 *   individual trades. All methods are side-effect-free: they load aggregates
 *   and return DTOs without mutating any state.
 *
 *   Designed for operator tooling, support dashboards, and dispute resolution
 *   workflows where a single trade needs to be examined in detail.
 *
 * ─── Method catalogue ─────────────────────────────────────────────────────────
 *
 *   getTradeById          — full trade snapshot (state, parties, timestamps)
 *   getTradeStateHistory  — complete audit log of all state transitions
 *   getTradeTimestamps    — temporal metadata only (created / updated / expires)
 *   getLinkedPaymentId    — cross-domain payment reference for a trade
 *
 * ─── Error handling ───────────────────────────────────────────────────────────
 *
 *   All methods return `Result<T>`. They never throw.
 *   - `NotFoundException` (HTTP 404) when no trade exists for the given UUID.
 *
 * ─── Logging ──────────────────────────────────────────────────────────────────
 *
 *   Each method creates a scoped child logger:
 *     `{ service: 'AdminTradeReadService', method: '<name>', tradeId }`
 *
 *   Log levels:
 *     `debug` — method entry (before any I/O)
 *     `warn`  — trade not found
 *     `info`  — successful response assembled
 */
export class AdminTradeReadService {
  private static readonly SERVICE_NAME = 'AdminTradeReadService';

  constructor(
    private readonly _tradeRepo:   ITradeRepository,
    private readonly _historyRepo: ITradeStateHistoryRepository,
    private readonly _paymentRepo: IPaymentRequestRepository,
    private readonly _logger:      ILogger,
  ) {}

  // ─────────────────────────────────────────────────────────────────────────────
  // getTradeById
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Retrieve a full trade snapshot by its UUID.
   *
   * Maps the Trade aggregate to `AdminTradeDto`, which contains every scalar
   * field an operator needs to understand the current state of the trade.
   *
   * @param tradeId  UUID string of the target trade.
   * @returns        `Result.ok(AdminTradeDto)` on success.
   *                 `Result.fail(NotFoundException)` when the trade does not exist.
   */
  async getTradeById(tradeId: string): Promise<Result<AdminTradeDto>> {
    const log = this._logger.child({
      service:  AdminTradeReadService.SERVICE_NAME,
      method:   'getTradeById',
      tradeId,
    });

    log.debug('Loading trade by id');

    const trade = await this._tradeRepo.findById(TradeId.from(tradeId));

    if (!trade) {
      log.warn('Trade not found');
      return Result.fail(new NotFoundException('Trade', tradeId));
    }

    const dto = toAdminTradeDto(trade);

    log.info('Trade snapshot assembled', { state: dto.state });

    return Result.ok(dto);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // getTradeStateHistory
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Retrieve the complete state transition audit log for a trade.
   *
   * Entries are ordered oldest-first (ascending `transitionedAt`).
   * Returns an `AdminTradeStateHistoryDto` with `entryCount === 0` for trades
   * that have never had a history entry appended (e.g. just created).
   *
   * @param tradeId  UUID string of the target trade.
   * @returns        `Result.ok(AdminTradeStateHistoryDto)` on success.
   *                 `Result.fail(NotFoundException)` when the trade does not exist.
   */
  async getTradeStateHistory(tradeId: string): Promise<Result<AdminTradeStateHistoryDto>> {
    const log = this._logger.child({
      service:  AdminTradeReadService.SERVICE_NAME,
      method:   'getTradeStateHistory',
      tradeId,
    });

    log.debug('Loading trade state history');

    // Confirm the trade exists before returning potentially-empty history.
    const trade = await this._tradeRepo.findById(TradeId.from(tradeId));

    if (!trade) {
      log.warn('Trade not found');
      return Result.fail(new NotFoundException('Trade', tradeId));
    }

    const entries = await this._historyRepo.findByTradeId(trade.id);

    const dto = toAdminTradeStateHistoryDto(tradeId, entries);

    log.info('Trade state history assembled', { entryCount: dto.entryCount });

    return Result.ok(dto);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // getTradeTimestamps
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Retrieve the temporal metadata for a trade without loading the full snapshot.
   *
   * Useful for scripts and dashboards that only need to know when the trade was
   * created, last mutated, or when it will expire — without paying the serialisation
   * cost of the full `AdminTradeDto`.
   *
   * @param tradeId  UUID string of the target trade.
   * @returns        `Result.ok(AdminTradeTimestampsDto)` on success.
   *                 `Result.fail(NotFoundException)` when the trade does not exist.
   */
  async getTradeTimestamps(tradeId: string): Promise<Result<AdminTradeTimestampsDto>> {
    const log = this._logger.child({
      service:  AdminTradeReadService.SERVICE_NAME,
      method:   'getTradeTimestamps',
      tradeId,
    });

    log.debug('Loading trade timestamps');

    const trade = await this._tradeRepo.findById(TradeId.from(tradeId));

    if (!trade) {
      log.warn('Trade not found');
      return Result.fail(new NotFoundException('Trade', tradeId));
    }

    const dto = toAdminTradeTimestampsDto(trade);

    log.info('Trade timestamps assembled', { expiresAt: dto.expiresAt });

    return Result.ok(dto);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // getLinkedPaymentId
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Retrieve the cross-domain payment reference for a trade.
   *
   * A trade has at most one `PaymentRequest`. This method answers:
   *   - Has a payment been initiated for this trade yet?
   *   - If so, what is its UUID and current lifecycle status?
   *
   * Returns a DTO with `hasPayment: false` and `paymentId: null` when the
   * buyer has not yet initiated payment (e.g. trade is still PENDING or was
   * cancelled before payment started).
   *
   * @param tradeId  UUID string of the target trade.
   * @returns        `Result.ok(AdminTradePaymentLinkDto)` on success.
   *                 `Result.fail(NotFoundException)` when the trade does not exist.
   */
  async getLinkedPaymentId(tradeId: string): Promise<Result<AdminTradePaymentLinkDto>> {
    const log = this._logger.child({
      service:  AdminTradeReadService.SERVICE_NAME,
      method:   'getLinkedPaymentId',
      tradeId,
    });

    log.debug('Loading linked payment id');

    // Confirm the trade exists before querying the payment domain.
    const trade = await this._tradeRepo.findById(TradeId.from(tradeId));

    if (!trade) {
      log.warn('Trade not found');
      return Result.fail(new NotFoundException('Trade', tradeId));
    }

    const payment = await this._paymentRepo.findByTradeId(tradeId);

    const dto: AdminTradePaymentLinkDto = payment
      ? {
          tradeId,
          paymentId:     payment.id.value,
          hasPayment:    true,
          paymentStatus: payment.status as string,
        }
      : {
          tradeId,
          paymentId:     null,
          hasPayment:    false,
          paymentStatus: null,
        };

    log.info('Payment link assembled', { hasPayment: dto.hasPayment });

    return Result.ok(dto);
  }
}
