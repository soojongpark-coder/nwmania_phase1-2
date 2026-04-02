import { v4 as uuidv4 } from 'uuid';
import { Result } from '../../shared/domain/result/Result';
import { NotFoundException } from '../../shared/domain/exceptions/ApplicationException';
import { RequestContext } from '../../infrastructure/context/RequestContext';
import { ILogger } from '../../infrastructure/logging/Logger';
import { NULL_LOGGER } from '../../infrastructure/logging/NullLogger';
import { OperationLogger } from '../../infrastructure/logging/OperationLogger';
import { ITradeRepository } from '../../domains/trade/domain/repository/ITradeRepository';
import { TradeId } from '../../domains/trade/domain/value-objects/TradeId.vo';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { IPaymentRequestRepository } from '../../domains/payment/domain/repository/IPaymentRequestRepository';
import { PaymentId } from '../../domains/payment/domain/value-objects/PaymentId.vo';
import { PaymentStatus } from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { PaymentMethod, ATOMIC_PAYMENT_CHANNELS } from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentGatewayResolver } from '../../domains/payment/application/services/PaymentGatewayResolver';
import { ReserveWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReserveWalletAmountUseCase';
import { ReleaseReservedWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReleaseReservedWalletAmountUseCase';
import { IRiskCheckService } from '../../domains/risk/domain/service/IRiskCheckService';
import { RiskDecisionType } from '../../domains/risk/domain/enums/RiskDecisionType.enum';
import { RiskCheckTrigger } from '../../domains/risk/domain/enums/RiskCheckTrigger.enum';
import { RiskBlockedException } from '../exceptions/RiskExceptions';
import { ProcessPaymentRequestDto }     from '../dtos/ProcessPaymentRequest.dto';
import { ProcessPaymentResponseDto }    from '../dtos/ProcessPaymentResponse.dto';
import { ReserveWalletAmountResponseDto } from '../../domains/wallet/application/dtos/ReserveWalletAmountResponse.dto';
import {
  PaymentNotProcessableException,
  TradeNotInPaymentException,
  WalletIdRequiredForMileageException,
  WalletReservationFailedException,
  PaymentChargeFailedException,
  UnsupportedPaymentMethodException,
} from '../exceptions/ProcessPaymentExceptions';
import { OperationIdempotencyGuard } from '../../infrastructure/idempotency/OperationIdempotencyGuard';
import { IOperationIdempotencyStore } from '../../infrastructure/idempotency/IOperationIdempotencyStore';

/**
 * ProcessPaymentUseCase — cross-domain orchestrator for the payment processing flow.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Load and guard the PaymentRequest (must be PENDING) and Trade (must be
 *      IN_PAYMENT).
 *   2. Risk check: evaluate the payment attempt against risk rules. Return 403
 *      if the decision is BLOCK; FLAG is logged but non-blocking.
 *   3. For MILEAGE: reserve the buyer's wallet amount before any charge.
 *   4. Begin a charge attempt on the PaymentRequest (PENDING → PROCESSING).
 *   5. Call the payment gateway to charge (or settle the reservation for MILEAGE).
 *   6a. On SUCCEEDED: record success, move trade to IN_ESCROW, persist both.
 *   6b. On FAILED:    record failure, release wallet reservation (MILEAGE only),
 *                     move trade to PAYMENT_FAILED, persist both, return failure.
 *   7. Return a typed Result wrapping the combined response DTO.
 *
 * ─── Compensating logic ───────────────────────────────────────────────────────
 *
 *   Compensation is applied in reverse order of side effects:
 *
 *   Scenario A — reservation fails (step 3):
 *     → No charge attempted. No payment or trade state change.
 *     → Return WalletReservationFailedException.
 *
 *   Scenario B — charge fails (step 5):
 *     → PaymentRequest.recordFailure()  (PROCESSING → FAILED)
 *     → releaseReservation()            (MILEAGE only — undo the hold)
 *     → trade.markPaymentFailed()       (IN_PAYMENT → PAYMENT_FAILED)
 *     → Persist payment + trade.
 *     → Return PaymentChargeFailedException.
 *
 *   Scenario C — persistence fails after a successful charge (step 6a):
 *     → This is an infrastructure error. The wallet reservation has already been
 *       settled (deducted) — it cannot be reversed without a void call.
 *     → The exception is NOT caught here. The global error handler returns 500.
 *     → Manual reconciliation is needed: the payment record in the DB did not
 *       update, but the wallet was debited. Phase 2: add idempotent retry +
 *       gateway void on abandoned PROCESSING transactions.
 *
 * ─── Risk check placement ─────────────────────────────────────────────────────
 *
 *   The risk check (step 2) runs AFTER all entity guards (payment exists, not
 *   already processed, trade in right state, method supported) but BEFORE wallet
 *   reservation and the payment attempt (steps 3–5).
 *
 *   Rationale:
 *     - Guards are cheap reads with no side effects — run them first.
 *     - Risk check may be remote (Phase 2) so we defer it past cheap guards.
 *     - Running it BEFORE wallet reservation means a BLOCK decision leaves no
 *       side effects: payment stays PENDING, trade stays IN_PAYMENT, no funds
 *       are held. The client can retry the same paymentRequestId after remediation.
 *
 *   FLAG behaviour:
 *     - The decision is logged inside IRiskCheckService.check().
 *     - The use case treats FLAG identically to ALLOW and continues normally.
 *     - Phase 2: emit a RiskFlaggedEvent for the risk ops team.
 *
 * ─── Cross-domain design ──────────────────────────────────────────────────────
 *
 *   Lives in `src/application/` (not inside any domain folder) because it
 *   coordinates Trade, Payment, Wallet, and Risk bounded contexts. Each domain
 *   is accessed only through its own repository or service interface.
 *
 * ─── Phase 1 limitations ──────────────────────────────────────────────────────
 *
 *   - Only MILEAGE and EXTERNAL_PG are supported. MILEAGE_AND_PG returns
 *     UnsupportedPaymentMethodException.
 *   - EXTERNAL_PG stub returns SUCCEEDED immediately — no real gateway call.
 *   - PENDING (async PG confirmation) is not handled in Phase 1.
 *
 * @example
 * const result = await useCase.execute({
 *   paymentRequestId: 'pay-uuid',
 *   walletId:         'wlt-uuid', // required for MILEAGE
 * });
 *
 * if (result.isFailure) {
 *   return res.status(result.error.httpStatus).json(ApiResponse.fromError(result.error));
 * }
 * // result.value: ProcessPaymentResponseDto
 */
export class ProcessPaymentUseCase {
  private readonly _idempotencyGuard?: OperationIdempotencyGuard;

  constructor(
    private readonly _tradeRepo:          ITradeRepository,
    private readonly _paymentRepo:         IPaymentRequestRepository,
    private readonly _gatewayResolver:     PaymentGatewayResolver,
    private readonly _reserveUseCase:      ReserveWalletAmountUseCase,
    private readonly _releaseUseCase:      ReleaseReservedWalletAmountUseCase,
    private readonly _riskCheckService:    IRiskCheckService,
    private readonly _logger:             ILogger = NULL_LOGGER,
    idempotencyStore?:                    IOperationIdempotencyStore,
  ) {
    if (idempotencyStore) {
      this._idempotencyGuard = new OperationIdempotencyGuard(idempotencyStore);
    }
  }

  async execute(
    request: ProcessPaymentRequestDto,
  ): Promise<Result<ProcessPaymentResponseDto>> {
    // ─── Idempotency guard ──────────────────────────────────────────────
    // Uses paymentRequestId as the natural idempotency key.
    // If the same paymentRequestId is submitted twice:
    //   - PROCESSING → 409 (in-flight duplicate)
    //   - COMPLETED  → replay cached response
    //   - FAILED     → allow retry
    if (this._idempotencyGuard) {
      return this._idempotencyGuard.execute(
        request.paymentRequestId,
        'payment.process',
        () => this._executeCore(request),
        (dto) => JSON.stringify(dto),
        (json) => JSON.parse(json) as ProcessPaymentResponseDto,
      );
    }

    return this._executeCore(request);
  }

  private async _executeCore(
    request: ProcessPaymentRequestDto,
  ): Promise<Result<ProcessPaymentResponseDto>> {
    const correlationId = RequestContext.getCorrelationId();

    let log = OperationLogger.create(this._logger, 'payment.process', correlationId);
    log.start({ paymentRequestId: request.paymentRequestId });

    // ─── Step 1a: Load and guard the PaymentRequest ──────────────────────────
    const paymentId = PaymentId.from(request.paymentRequestId);
    const payment   = await this._paymentRepo.findById(paymentId);

    if (!payment) {
      log.warn('payment.process: PaymentRequest not found', {
        paymentRequestId: request.paymentRequestId,
      });
      return Result.fail(new NotFoundException('PaymentRequest', request.paymentRequestId));
    }

    // Enrich all subsequent log entries with the paymentRequestId.
    log = log.withPaymentId(payment.id.value);

    if (payment.status !== PaymentStatus.PENDING) {
      log.warn('payment.process: PaymentRequest not processable (wrong status)', {
        paymentRequestId: request.paymentRequestId,
        paymentStatus:    payment.status,
      });
      return Result.fail(
        new PaymentNotProcessableException(request.paymentRequestId, payment.status),
      );
    }

    // ─── Step 1b: Load and guard the Trade ───────────────────────────────────
    const trade = await this._tradeRepo.findById(TradeId.from(payment.tradeId));

    if (!trade) {
      log.warn('payment.process: Trade not found', { tradeId: payment.tradeId });
      return Result.fail(new NotFoundException('Trade', payment.tradeId));
    }

    // Enrich all subsequent log entries with the tradeId.
    log = log.withTradeId(trade.id.value);

    if (trade.state !== TradeState.IN_PAYMENT) {
      log.warn('payment.process: Trade not in IN_PAYMENT state', {
        tradeId:    trade.id.value,
        tradeState: trade.state,
      });
      return Result.fail(
        new TradeNotInPaymentException(payment.tradeId, trade.state),
      );
    }

    // ─── Step 1c: Guard unsupported payment methods ───────────────────────────
    //
    // MILEAGE_AND_PG (split payment) requires two charge transactions and is
    // not implemented in Phase 1. Guard here rather than letting beginAttempt()
    // throw a DomainInvariantException from deep in the call stack.
    if (!ATOMIC_PAYMENT_CHANNELS.has(payment.paymentMethod)) {
      log.warn('payment.process: unsupported payment method', {
        paymentMethod: payment.paymentMethod,
      });
      return Result.fail(new UnsupportedPaymentMethodException(payment.paymentMethod));
    }

    // ─── Step 2: Risk check (PAYMENT_PROCESSING) ────────────────────────────
    //
    // All guards have passed — we have a valid, processable payment+trade pair.
    // Check risk BEFORE reserving wallet funds so a BLOCK has no side effects:
    //   • payment remains PENDING (the client can retry after remediation)
    //   • trade remains IN_PAYMENT
    //   • no wallet funds are held
    //
    // FLAG: the decision is logged inside the service. We continue normally.
    //       Phase 2: emit a RiskFlaggedEvent for the risk ops team.
    // BLOCK: return 403. No funds are reserved, no payment attempt is made.
    const riskDecision = await this._riskCheckService.check({
      tradeId:       trade.id.value,
      buyerId:       trade.buyerId,
      sellerId:      trade.sellerId,
      tradeType:     trade.type,
      trigger:       RiskCheckTrigger.PAYMENT_PROCESSING,
      correlationId,
      amount:        payment.amount,
      currency:      payment.currency,
      paymentMethod: payment.paymentMethod,
    });

    // Enrich all subsequent log entries with the risk decision ID.
    log = log.withRiskDecisionId(riskDecision.decisionId);

    if (riskDecision.type === RiskDecisionType.BLOCK) {
      log.warn('payment.process: risk BLOCK — payment rejected', {
        riskDecisionType: riskDecision.type,
        ruleId:           riskDecision.ruleId,
        reason:           riskDecision.reason,
      });
      return Result.fail(
        new RiskBlockedException(
          RiskCheckTrigger.PAYMENT_PROCESSING,
          riskDecision.reason,
          riskDecision.ruleId,
        ),
      );
    }

    if (riskDecision.type === RiskDecisionType.FLAG) {
      log.step('risk-flagged', {
        riskDecisionType: riskDecision.type,
        ruleId:           riskDecision.ruleId,
      });
    }

    // FLAG: logged; proceed with the payment attempt as normal.

    // ─── Step 3: Reserve wallet amount (MILEAGE only) ────────────────────────
    //
    // Funds are held BEFORE the charge attempt. If the charge later fails,
    // the reservation is released (compensating action in step 6b).
    // For EXTERNAL_PG there is no wallet reservation in Phase 1.
    let reservationInfo: ReserveWalletAmountResponseDto | undefined;

    if (payment.paymentMethod === PaymentMethod.MILEAGE) {
      if (!request.walletId) {
        log.warn('payment.process: walletId required for MILEAGE but not provided');
        return Result.fail(new WalletIdRequiredForMileageException());
      }

      const reserveResult = await this._reserveUseCase.execute({
        walletId:      request.walletId,
        amount:        payment.amount,
        currency:      payment.currency,
        referenceId:   payment.tradeId,
        referenceType: 'trade',
        correlationId,
      });

      if (reserveResult.isFailure) {
        log.warn('payment.process: wallet reservation failed', {
          walletId: request.walletId,
          amount:   payment.amount,
          currency: payment.currency,
          error:    reserveResult.error.message,
        });
        // Reservation failed — no charge attempted, no state changes.
        return Result.fail(new WalletReservationFailedException(reserveResult.error));
      }

      reservationInfo = reserveResult.value;
      log.step('wallet-reservation-created', {
        walletId:      reservationInfo.walletId,
        reservationId: reservationInfo.reservationId,
        amount:        reservationInfo.amount,
        currency:      reservationInfo.currency,
      });
    }

    // ─── Step 4: Begin payment attempt (PENDING → PROCESSING) ───────────────
    const transactionId = uuidv4();

    payment.beginAttempt(
      transactionId,
      payment.paymentMethod,
      payment.amount,
      payment.currency,
      correlationId,
    );

    log.step('charge-attempt-started', {
      transactionId,
      paymentMethod: payment.paymentMethod,
      amount:        payment.amount,
      currency:      payment.currency,
    });

    // ─── Step 5: Charge via gateway ──────────────────────────────────────────
    //
    // MILEAGE:     gateway calls IWalletPaymentPort.settleReservation() internally,
    //              passing { walletId, reservationId } from the metadata.
    //              Returns SUCCEEDED (synchronous) or FAILED.
    //
    // EXTERNAL_PG: Phase 1 stub — returns SUCCEEDED immediately without a real
    //              network call. Phase 2 will return PENDING for async PG flows.
    const gateway = this._gatewayResolver.resolve(payment.paymentMethod);

    const chargeResult = await gateway.charge({
      transactionId,
      paymentRequestId: payment.id.value,
      payerId:          payment.payerId,
      amount:           payment.amount,
      currency:         payment.currency,
      channel:          payment.paymentMethod,
      correlationId,
      metadata:         reservationInfo
        ? ({ walletId: reservationInfo.walletId, reservationId: reservationInfo.reservationId } as Record<string, unknown>)
        : undefined,
    });

    // ─── Step 6a: Charge SUCCEEDED ────────────────────────────────────────────
    if (chargeResult.status === 'SUCCEEDED') {
      payment.recordSuccess(transactionId, correlationId);

      // Trade: IN_PAYMENT → IN_ESCROW
      // Funds confirmed; trade is now in progress awaiting delivery.
      trade.enterEscrow(correlationId);

      // Persist both.
      // NOTE: If either save throws (infrastructure error), the exception bubbles
      // to the global handler as 500. The wallet reservation is already settled —
      // see class JSDoc Scenario C for the recovery guidance.
      await this._paymentRepo.save(payment);
      await this._tradeRepo.save(trade);

      log.success('payment.process: charge succeeded — trade in escrow', {
        transactionId,
        paymentMethod: payment.paymentMethod,
        tradeState:    trade.state,
      });

      // Locate the transaction that just succeeded. It is guaranteed to exist
      // because beginAttempt() registered it and recordSuccess() marked it.
      const txSnap = payment.transactions
        .find((t) => t.toSnapshot().id === transactionId)!
        .toSnapshot();

      return Result.ok({
        payment: {
          paymentId:     payment.id.value,
          status:        payment.status,
          paymentMethod: payment.paymentMethod,
          amount:        payment.amount,
          currency:      payment.currency,
          attemptCount:  payment.attemptCount,
          transaction: {
            transactionId,
            channel:     txSnap.channel,
            status:      txSnap.status,
            pgReference: txSnap.pgReference,
            createdAt:   txSnap.createdAt.toISOString(),
            succeededAt: txSnap.succeededAt!.toISOString(),
          },
          createdAt: payment.createdAt.toISOString(),
          updatedAt: payment.updatedAt.toISOString(),
        },
        trade: {
          tradeId:   trade.id.value,
          state:     trade.state,
          buyerId:   trade.buyerId,
          sellerId:  trade.sellerId,
          createdAt: trade.createdAt.toISOString(),
          updatedAt: trade.updatedAt.toISOString(),
        },
        wallet: reservationInfo
          ? {
              walletId:              reservationInfo.walletId,
              reservationId:         reservationInfo.reservationId,
              status:                reservationInfo.status,
              reservedAmount:        reservationInfo.amount,
              currency:              reservationInfo.currency,
              availableBalanceAfter: reservationInfo.availableBalanceAfter,
              reservedBalanceAfter:  reservationInfo.reservedBalanceAfter,
              reservedAt:            reservationInfo.reservedAt,
              expiresAt:             reservationInfo.expiresAt,
            }
          : undefined,
      });
    }

    // ─── Step 6b: Charge FAILED — compensate ─────────────────────────────────
    if (chargeResult.status === 'FAILED') {
      log.warn('payment.process: charge failed — compensating', {
        transactionId,
        reason: chargeResult.reason,
      });

      // Mark the payment attempt as failed.
      payment.recordFailure(transactionId, chargeResult.reason, correlationId);

      // Compensation: release the wallet reservation so the buyer's funds are
      // returned to their available balance. This must happen before persisting
      // the payment failure so the buyer's wallet is unblocked.
      if (reservationInfo) {
        // Best-effort: if release fails (e.g. reservation already expired), log
        // and continue — the TTL on the reservation will eventually release it.
        // We do not return an additional error here so the primary charge failure
        // is surfaced cleanly to the caller.
        await this._releaseUseCase.execute({
          walletId:      reservationInfo.walletId,
          reservationId: reservationInfo.reservationId,
          correlationId,
        });
      }

      // Trade: IN_PAYMENT → PAYMENT_FAILED — allows retry via retryPayment().
      trade.markPaymentFailed(correlationId);

      // Persist both.
      await this._paymentRepo.save(payment);
      await this._tradeRepo.save(trade);

      return Result.fail(
        new PaymentChargeFailedException(request.paymentRequestId, chargeResult.reason),
      );
    }

    // ─── Step 6c: Charge PENDING (EXTERNAL_PG async, Phase 2) ───────────────
    //
    // Phase 1 stub always returns SUCCEEDED so this branch is unreachable today.
    // Phase 2: call payment.markTransactionSubmitted(), persist, and return a
    // pending DTO. The trade stays IN_PAYMENT until the webhook confirms.
    //
    // Phase 2 placeholder: markTransactionSubmitted + save + return pending DTO.
    await this._paymentRepo.save(payment);

    return Result.fail(
      new PaymentNotProcessableException(
        request.paymentRequestId,
        payment.status,
      ),
    );
  }
}
