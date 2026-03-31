import { Result } from '../../shared/domain/result/Result';
import { NotFoundException } from '../../shared/domain/exceptions/ApplicationException';
import { IDomainEvent } from '../../shared/domain/base/DomainEvent';
import { ILogger } from '../../infrastructure/logging/Logger';
import { NULL_LOGGER } from '../../infrastructure/logging/NullLogger';
import { OperationLogger } from '../../infrastructure/logging/OperationLogger';
import { ITradeRepository } from '../../domains/trade/domain/repository/ITradeRepository';
import { TradeId } from '../../domains/trade/domain/value-objects/TradeId.vo';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { IPaymentRequestRepository } from '../../domains/payment/domain/repository/IPaymentRequestRepository';
import { RefundOutcome } from '../dtos/CancelTradeResponse.dto';
import { TradeRefundDispatcher, RefundHandlerNotRegisteredException } from '../refund/TradeRefundDispatcher';
import { TradeCancellationApplicationEvent } from '../events/TradeCancellationApplicationEvent';
import { TradeCancellationNotAllowedException } from '../exceptions/CancelTradeExceptions';

// ─── Cancellable states ───────────────────────────────────────────────────────

/**
 * States from which a trade may be cancelled.
 *
 * Derived directly from the domain's ALLOWED_TRANSITIONS map in Trade.entity.ts.
 * Any state not in this set is rejected before the domain method is called.
 *
 * SUSPENDED is deliberately excluded: the domain permits SUSPENDED → PENDING
 * and SUSPENDED → IN_ESCROW (resume), but NOT SUSPENDED → CANCELLED. A risk-
 * suspended trade must be resolved by the Risk domain before it can be
 * cancelled through the normal flow.
 */
const CANCELLABLE_STATES = new Set<TradeState>([
  TradeState.PENDING,
  TradeState.IN_PAYMENT,
  TradeState.PAYMENT_FAILED,
  TradeState.IN_ESCROW,
  TradeState.DISPUTED,
]);

// ─── I/O types ────────────────────────────────────────────────────────────────

export interface TradeCancellationInput {
  tradeId:        string;
  reason:         string;
  correlationId:  string;
  /**
   * Optional wallet identifiers for the buyer's active reservation.
   * Required by MileageRefundHandler to locate and release an ACTIVE
   * reservation. When omitted, MileageRefundHandler returns SKIPPED.
   *
   * Phase 2: these will be derived automatically from the wallet repository
   * using the payment's tradeId, so callers won't need to supply them.
   */
  walletId?:      string;
  reservationId?: string;
}

export interface TradeCancellationOutcome {
  tradeId:            string;
  buyerId:            string;
  sellerId:           string;
  cancelledAt:        Date;
  cancelledFromState: TradeState;
  reason:             string;
  refundOutcome:      RefundOutcome;
  pendingEvents:      IDomainEvent[];
}

// ─── Service ──────────────────────────────────────────────────────────────────

/**
 * TradeCancellationOrchestrationService — coordinates the Trade, Payment, and
 * Wallet domains to cancel a trade and attempt a refund.
 *
 * ─── Sequence ─────────────────────────────────────────────────────────────────
 *
 *   1. Load and guard the trade — must be in a cancellable state.
 *   2. Load the PaymentRequest for the trade (if any).
 *   3. Dispatch refund to the appropriate ITradeRefundHandler (best-effort).
 *   4. Call trade.cancel(reason, correlationId) → raises TradeCancelled event.
 *   5. Persist the trade.
 *   6. Pull domain events from the trade aggregate.
 *   7. Build TradeCancellationApplicationEvent.
 *   8. Return outcome.
 *
 * ─── Refund dispatch: best-effort, never blocking ─────────────────────────────
 *
 *   The refund (step 3) is fundamentally a best-effort operation. The trade
 *   MUST be cancelled regardless of whether the refund succeeds:
 *
 *   Rationale:
 *     Blocking cancellation on a refund failure would trap the trade in a
 *     non-terminal state with no way to escape if the wallet or PG is
 *     unavailable. A stuck-open reservation is always preferable to a stuck
 *     trade.
 *
 *   Possible refund outcomes (all non-blocking):
 *     NO_PAYMENT       — no PaymentRequest exists for this trade.
 *     REFUNDED         — funds returned to the buyer (wallet release or PG refund).
 *     PROVIDER_PENDING — PG confirmation is async (Phase 1 stub for EXTERNAL_PG).
 *     SKIPPED          — reservation not ACTIVE, IDs missing, no handler, etc.
 *
 * ─── Refund handler routing ───────────────────────────────────────────────────
 *
 *   The TradeRefundDispatcher routes by PaymentMethod:
 *     MILEAGE     → MileageRefundHandler (release wallet reservation)
 *     EXTERNAL_PG → ExternalPgRefundHandler (Phase 2 stub → PROVIDER_PENDING)
 *
 *   If no handler is registered for the payment method (programming error):
 *   RefundHandlerNotRegisteredException is caught and returned as SKIPPED so
 *   cancellation is never blocked by a startup misconfiguration.
 *
 * ─── State guard vs. domain method ───────────────────────────────────────────
 *
 *   The CANCELLABLE_STATES set here is the application-layer guard. It is
 *   intentionally stricter than what the domain might accept in theory, because:
 *     a) It produces a typed Result.fail() with a clear 409 code.
 *     b) It prevents surprising InvalidTradeTransitionException bubbles.
 *   The domain's assertCanTransition() inside trade.cancel() serves as a
 *   secondary safety net.
 *
 * ─── Assumptions ──────────────────────────────────────────────────────────────
 *
 *   A1. If refund dispatch succeeds (step 3) but tradeRepo.save() throws (step 5),
 *       the refund has been applied but the trade remains in its old state in the
 *       DB. This is an infrastructure error (500) that bubbles up. The refund is
 *       safe to replay — a second release attempt returns SKIPPED (not double-
 *       refund). Phase 2: wrap in idempotent retry.
 *   A2. The caller is responsible for supplying walletId + reservationId when a
 *       MILEAGE reservation needs to be released. Mismatched IDs yield SKIPPED.
 *   A3. IPaymentRequestRepository.findByTradeId() returns undefined (not throws)
 *       when no payment exists. The service treats this as NO_PAYMENT.
 */
export class TradeCancellationOrchestrationService {
  constructor(
    private readonly _tradeRepo:        ITradeRepository,
    private readonly _paymentRepo:      IPaymentRequestRepository,
    private readonly _refundDispatcher: TradeRefundDispatcher,
    private readonly _logger:           ILogger = NULL_LOGGER,
  ) {}

  async execute(
    input: TradeCancellationInput,
  ): Promise<Result<TradeCancellationOutcome>> {

    let log = OperationLogger.create(this._logger, 'trade.cancel', input.correlationId);
    log.start({ tradeId: input.tradeId });

    // ─── Step 1: Load and guard the trade ─────────────────────────────────────
    //
    // All side effects are deferred until the guard passes. Nothing touches the
    // payment repo, wallet, or the trade aggregate if the state is not cancellable.

    const trade = await this._tradeRepo.findById(TradeId.from(input.tradeId));

    if (!trade) {
      log.warn('trade.cancel: Trade not found', { tradeId: input.tradeId });
      return Result.fail(new NotFoundException('Trade', input.tradeId));
    }

    // Enrich log with tradeId for all subsequent entries.
    log = log.withTradeId(trade.id.value);

    if (!CANCELLABLE_STATES.has(trade.state)) {
      log.warn('trade.cancel: trade not in a cancellable state', {
        tradeState: trade.state,
      });
      return Result.fail(
        new TradeCancellationNotAllowedException(input.tradeId, trade.state),
      );
    }

    // Capture the pre-cancellation state for the response and event payload.
    const cancelledFromState = trade.state;

    // ─── Step 2: Load payment ─────────────────────────────────────────────────
    //
    // One trade has at most one PaymentRequest.
    // Returns undefined if the buyer has not yet initiated payment (e.g. the
    // trade is still PENDING or the payment record was not created before the
    // trade was cancelled).

    const payment = await this._paymentRepo.findByTradeId(input.tradeId);

    // ─── Step 3: Attempt refund (best-effort) ─────────────────────────────────
    //
    // Dispatched only when a payment record exists. The outcome is informational
    // and never gates the cancellation.

    const refundOutcome = await this._attemptRefund(payment, input);

    log.step('refund-dispatched', {
      refundStatus: refundOutcome.status,
      refundMethod: 'method' in refundOutcome ? refundOutcome.method : undefined,
    });

    // ─── Step 4: Cancel the trade ─────────────────────────────────────────────
    //
    // Transitions the trade to CANCELLED and records the reason.
    // Raises TradeCancelled on the aggregate (collected, not dispatched yet).
    // Cannot throw: the CANCELLABLE_STATES guard (step 1) already confirmed the
    // transition is valid. domain.assertCanTransition() is a secondary safety net.

    trade.cancel(input.reason, input.correlationId);

    // ─── Step 5: Persist ──────────────────────────────────────────────────────
    //
    // If the refund dispatch succeeded (step 3) but this save throws, the refund
    // has been applied while the trade is still in its old state in the DB.
    // That exception bubbles up as HTTP 500 (see assumption A1).
    // The refund is idempotently safe to replay — a second attempt would yield
    // SKIPPED (reservation already terminal), so a retry of the full cancel
    // operation resolves cleanly.

    await this._tradeRepo.save(trade);

    // ─── Step 6: Pull domain events ───────────────────────────────────────────

    const tradeEvents = trade.pullDomainEvents();

    // ─── Step 7: Build application-level event ────────────────────────────────

    const applicationEvent = new TradeCancellationApplicationEvent({
      tradeId:            input.tradeId,
      buyerId:            trade.buyerId,
      sellerId:           trade.sellerId,
      cancelledAt:        trade.updatedAt,
      cancelledFromState,
      reason:             input.reason,
      correlationId:      input.correlationId,
      refund:
        refundOutcome.status === 'REFUNDED'
          ? {
              method:    refundOutcome.method,
              amount:    refundOutcome.amount,
              currency:  refundOutcome.currency,
              reference: refundOutcome.reference,
            }
          : undefined,
    });

    // ─── Step 8: Return ───────────────────────────────────────────────────────

    log.success('trade.cancel: completed', {
      cancelledFromState,
      refundStatus: refundOutcome.status,
    });

    return Result.ok({
      tradeId:            input.tradeId,
      buyerId:            trade.buyerId,
      sellerId:           trade.sellerId,
      cancelledAt:        trade.updatedAt,
      cancelledFromState,
      reason:             input.reason,
      refundOutcome,
      pendingEvents: [...tradeEvents, applicationEvent],
    });
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  /**
   * Attempt a refund for the given payment.
   *
   * Returns:
   *   NO_PAYMENT       — payment is undefined (no payment record for this trade).
   *   REFUNDED         — handler returned REFUNDED.
   *   PROVIDER_PENDING — handler returned PROVIDER_PENDING.
   *   SKIPPED          — handler returned SKIPPED, or no handler is registered
   *                      for the payment method (treated as a graceful skip).
   *
   * Never throws for expected failures. Infrastructure errors bubble up.
   */
  private async _attemptRefund(
    payment: Awaited<ReturnType<IPaymentRequestRepository['findByTradeId']>>,
    input:   TradeCancellationInput,
  ): Promise<RefundOutcome> {
    if (!payment) {
      return { status: 'NO_PAYMENT' };
    }

    try {
      const result = await this._refundDispatcher.dispatch(payment.paymentMethod, {
        payment,
        correlationId:  input.correlationId,
        walletId:       input.walletId,
        reservationId:  input.reservationId,
      });

      // Augment the handler's result with the payment method so the caller
      // doesn't need to look it up separately.
      switch (result.status) {
        case 'REFUNDED':
          return {
            status:     'REFUNDED',
            method:     payment.paymentMethod,
            amount:     result.amount,
            currency:   result.currency,
            reference:  result.reference,
            refundedAt: result.refundedAt,
          };
        case 'PROVIDER_PENDING':
          return {
            status: 'PROVIDER_PENDING',
            method: payment.paymentMethod,
            note:   result.note,
          };
        case 'SKIPPED':
          return {
            status: 'SKIPPED',
            method: payment.paymentMethod,
            reason: result.reason,
          };
      }
    } catch (err) {
      // No handler registered for this payment method — degrade gracefully.
      // This is a startup misconfiguration (programming error), not a domain
      // failure. Cancellation must never be blocked by a missing handler.
      if (err instanceof RefundHandlerNotRegisteredException) {
        return {
          status: 'SKIPPED',
          method: payment.paymentMethod,
          reason: err.message,
        };
      }
      // Re-throw infrastructure errors (DB down, network failure, etc.).
      throw err;
    }
  }
}
