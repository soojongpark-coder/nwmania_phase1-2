import { Result } from '../../shared/domain/result/Result';
import { ConflictException } from '../../shared/domain/exceptions/ApplicationException';
import { RequestContext } from '../../infrastructure/context/RequestContext';
import { ILogger } from '../../infrastructure/logging/Logger';
import { NULL_LOGGER } from '../../infrastructure/logging/NullLogger';
import { OperationLogger } from '../../infrastructure/logging/OperationLogger';
import { ITradeRepository } from '../../domains/trade/domain/repository/ITradeRepository';
import { IPaymentRequestRepository } from '../../domains/payment/domain/repository/IPaymentRequestRepository';
import { Trade } from '../../domains/trade/domain/entities/Trade.entity';
import { PaymentRequest } from '../../domains/payment/domain/entities/PaymentRequest.entity';
import { PaymentId } from '../../domains/payment/domain/value-objects/PaymentId.vo';
import { IdempotencyKey } from '../../domains/payment/domain/value-objects/IdempotencyKey.vo';
import {
  PaymentIdempotencyService,
} from '../../domains/payment/application/services/PaymentIdempotencyService';
import { DuplicatePaymentRequestException } from '../../domains/payment/application/exceptions/PaymentApplicationExceptions';
import { IRiskCheckService } from '../../domains/risk/domain/service/IRiskCheckService';
import { RiskDecisionType } from '../../domains/risk/domain/enums/RiskDecisionType.enum';
import { RiskCheckTrigger } from '../../domains/risk/domain/enums/RiskCheckTrigger.enum';
import { RiskBlockedException } from '../exceptions/RiskExceptions';
import { InitiateBuyRequestDto } from '../dtos/InitiateBuyRequestRequest.dto';
import {
  InitiateBuyRequestResponseDto,
  toInitiateBuyRequestResponseDto,
} from '../dtos/InitiateBuyRequestResponse.dto';

/**
 * InitiateBuyRequestUseCase — cross-domain orchestrator for the buy flow.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Idempotency: replay a cached response if this key was already COMPLETED.
 *      Return 409 if the same key is currently IN_FLIGHT (concurrent request).
 *   2. Duplicate trade guard: reject if an active trade already exists between
 *      this buyer–seller pair.
 *   3. Risk check: evaluate the initiation against risk rules. Return 403 if
 *      the decision is BLOCK; FLAG is logged but non-blocking.
 *   4. Create a Trade aggregate in IN_PAYMENT state (PENDING → initiatePayment).
 *   5. Create a PaymentRequest aggregate linked to the trade ID.
 *   6. Persist both aggregates via their respective repositories.
 *   7. Mark the idempotency key COMPLETED and cache the response for replay.
 *   8. Pull domain events from both aggregates (Phase 2: dispatch via eventBus).
 *   9. Return a typed Result wrapping the combined response DTO.
 *
 * ─── Risk check placement ─────────────────────────────────────────────────────
 *
 *   The risk check (step 3) runs AFTER idempotency replay and duplicate guard
 *   (cheap, synchronous) but BEFORE aggregate creation and idempotency key
 *   locking (expensive, with side effects).
 *
 *   Rationale:
 *     - Replay and duplicate checks are cheap and always correct to run first.
 *     - Risk check may be remote (Phase 2) so we defer it past the cheap guards.
 *     - Running it BEFORE beginProcessing() means a BLOCK decision leaves no
 *       side effects — no idempotency key is consumed, no aggregates are created.
 *
 *   FLAG behaviour:
 *     - The decision is logged inside IRiskCheckService.check().
 *     - The use case treats FLAG identically to ALLOW and continues normally.
 *     - Phase 2: emit a RiskFlaggedEvent for the risk ops team.
 *
 * ─── Cross-domain design ──────────────────────────────────────────────────────
 *
 *   This use case lives in `src/application/` rather than inside either domain
 *   because it spans Trade, Payment, and Risk bounded contexts. It speaks to each
 *   domain only through their own repository / service interfaces.
 *
 * ─── Idempotency flow ─────────────────────────────────────────────────────────
 *
 *   1. check(key) → COMPLETED   : return cached payload immediately.
 *   2. check(key) → IN_FLIGHT   : return DuplicatePaymentRequestException (409).
 *   3. check(key) → FRESH/FAILED: proceed with creation.
 *   4. beginProcessing(key, paymentId) registers the key as in-flight.
 *   5. After successful persistence: complete(key, JSON.stringify(response)).
 *   6. On any error after step 4: fail(key) to allow retry.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   DuplicatePaymentRequestException (409) — key is IN_FLIGHT.
 *   ConflictException (409)                — active trade pair already exists.
 *   RiskBlockedException (403)             — risk check returned BLOCK.
 *   DatabaseException (500)                — repository failure (bubbles up).
 *
 * @example
 * const result = await useCase.execute({
 *   buyerId:        'usr_buyer',
 *   sellerId:       'usr_seller',
 *   tradeType:      TradeType.ITEM_FOR_CASH,
 *   amount:         50_000,
 *   currency:       'KRW',
 *   paymentMethod:  PaymentMethod.MILEAGE,
 *   idempotencyKey: 'client-generated-uuid',
 * });
 *
 * if (result.isFailure) {
 *   return res.status(result.error.httpStatus).json(ApiResponse.fromError(result.error));
 * }
 *
 * res.status(201).json(ApiResponse.ok(result.value));
 */
export class InitiateBuyRequestUseCase {
  constructor(
    private readonly _tradeRepo:         ITradeRepository,
    private readonly _paymentRepo:        IPaymentRequestRepository,
    private readonly _idempotencyService: PaymentIdempotencyService,
    private readonly _riskCheckService:   IRiskCheckService,
    private readonly _logger:            ILogger = NULL_LOGGER,
  ) {}

  async execute(
    request: InitiateBuyRequestDto,
  ): Promise<Result<InitiateBuyRequestResponseDto>> {
    const correlationId = RequestContext.getCorrelationId();

    let log = OperationLogger.create(this._logger, 'trade.initiate', correlationId);
    log.start({ buyerId: request.buyerId, sellerId: request.sellerId });

    // ─── Step 1: Idempotency check ───────────────────────────────────────────
    //
    // Parse the key first — IdempotencyKey.from() throws DomainInvariantException
    // for malformed keys. The Zod schema already validates length/whitespace so
    // this should not throw in practice; it's a domain invariant safety net.
    const key = IdempotencyKey.from(request.idempotencyKey);
    const idempotencyCheck = await this._idempotencyService.check(key);

    if (idempotencyCheck.type === 'COMPLETED') {
      // Replay the cached response verbatim — no new aggregates created.
      const cached = JSON.parse(
        idempotencyCheck.cachedPayload,
      ) as InitiateBuyRequestResponseDto;
      log.success('trade.initiate: idempotency replay', {
        paymentId: cached.payment.paymentId,
      });
      return Result.ok(cached);
    }

    if (idempotencyCheck.type === 'IN_FLIGHT') {
      log.warn('trade.initiate: idempotency key IN_FLIGHT (concurrent duplicate)', {
        idempotencyKey: key.value,
      });
      return Result.fail(new DuplicatePaymentRequestException(key.value));
    }

    // FRESH or FAILED — proceed with creation.

    // ─── Step 2: Duplicate active trade pair guard ───────────────────────────
    //
    // Reject if an active trade already exists between this buyer and seller
    // in either direction. Application-level policy, not a domain invariant.
    const activeTrades = await this._tradeRepo.findActiveByUserId(request.buyerId);
    const duplicatePair = activeTrades.some(
      (t) =>
        (t.buyerId === request.buyerId && t.sellerId === request.sellerId) ||
        (t.buyerId === request.sellerId && t.sellerId === request.buyerId),
    );

    if (duplicatePair) {
      log.warn('trade.initiate: duplicate active trade pair rejected', {
        buyerId:  request.buyerId,
        sellerId: request.sellerId,
      });
      return Result.fail(
        new ConflictException('Trade', `${request.buyerId}:${request.sellerId}`),
      );
    }

    // ─── Step 3: Risk check ──────────────────────────────────────────────────
    //
    // Performed BEFORE beginProcessing() so a BLOCK decision leaves no
    // idempotency side effects. The trade hasn't been created yet, so tradeId
    // is absent in the request (TRADE_INITIATION trigger).
    //
    // FLAG: the decision is logged inside the service and surfaced in the
    //       response DTO's `risk.decisionType` field. The trade proceeds
    //       normally — FLAG is non-blocking.
    //       Phase 2: emit a RiskFlaggedEvent for the risk ops team.
    // BLOCK: return 403. No aggregates are created, no key is consumed.
    //
    // isFirstTrade context: resolve whether this is the buyer's first-ever
    // trade on the platform by querying ALL historical trade records for this
    // buyer (including terminal trades). Rules such as FirstTradeLimitRule use
    // this context to apply tighter thresholds for new accounts. The query
    // runs AFTER the cheap duplicate guard so activeTrades is already available
    // and we avoid a redundant repository call in the common case.
    const allBuyerTrades  = await this._tradeRepo.findByBuyerId(request.buyerId);
    const isFirstTrade    = allBuyerTrades.length === 0;

    const riskDecision = await this._riskCheckService.check({
      buyerId:       request.buyerId,
      sellerId:      request.sellerId,
      tradeType:     request.tradeType,
      trigger:       RiskCheckTrigger.TRADE_INITIATION,
      correlationId,
      amount:        request.amount,
      currency:      request.currency,
      paymentMethod: request.paymentMethod,
      isFirstTrade,
    });

    // Enrich all subsequent log entries with the risk decision ID.
    log = log.withRiskDecisionId(riskDecision.decisionId);

    if (riskDecision.type === RiskDecisionType.BLOCK) {
      log.warn('trade.initiate: risk BLOCK — operation rejected', {
        riskDecisionType: riskDecision.type,
        ruleId:           riskDecision.ruleId,
        reason:           riskDecision.reason,
      });
      return Result.fail(
        new RiskBlockedException(
          RiskCheckTrigger.TRADE_INITIATION,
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

    // ─── Step 4: Pre-generate payment ID and begin idempotency processing ────
    //
    // Pre-generate the payment ID before registering the key so the idempotency
    // record carries the payment ID from the moment it is created. This allows
    // any monitoring or support tooling to correlate IN_FLIGHT records.
    const paymentId = PaymentId.generate().value;
    const beginResult = await this._idempotencyService.beginProcessing(key, paymentId);

    if (beginResult.isFailure) {
      // beginProcessing() fails if the key concurrently transitioned to
      // PROCESSING or COMPLETED between our check() and this call.
      log.warn('trade.initiate: idempotency beginProcessing race — concurrent duplicate', {
        idempotencyKey: key.value,
      });
      return Result.fail(new DuplicatePaymentRequestException(key.value));
    }

    // ─── Step 5: Create Trade (PENDING → IN_PAYMENT) ─────────────────────────
    //
    // Trade.create() starts in PENDING; initiatePayment() transitions to IN_PAYMENT
    // and raises TradePaymentInitiated. Both writes are separate DB ops in Phase 1;
    // Phase 2 should wrap them in a unit of work / transaction.
    let trade: Trade;
    let payment: PaymentRequest;

    try {
      trade = Trade.create({
        buyerId:       request.buyerId,
        sellerId:      request.sellerId,
        type:          request.tradeType,
        correlationId,
      });

      trade.initiatePayment(correlationId);

      await this._tradeRepo.save(trade);

      // Enrich log with tradeId now that the trade aggregate exists.
      log = log.withTradeId(trade.id.value);
      log.step('trade-created', { tradeState: trade.state });

      // ─── Step 6: Create PaymentRequest (linked to trade) ─────────────────
      payment = PaymentRequest.create({
        id:            paymentId,
        tradeId:       trade.id.value,
        payerId:       request.buyerId,
        amount:        request.amount,
        currency:      request.currency,
        paymentMethod: request.paymentMethod,
        correlationId,
      });

      await this._paymentRepo.save(payment, key.value);

      // Enrich log with paymentRequestId now that the payment aggregate exists.
      log = log.withPaymentId(payment.id.value);
      log.step('payment-created', { paymentStatus: payment.status });
    } catch (err) {
      // Persist failure: mark the idempotency key as FAILED so the client can
      // retry with the same key. Then re-throw so the global error handler
      // returns a 500 and logs the infrastructure error.
      await this._idempotencyService.fail(key);
      throw err;
    }

    // ─── Step 7: Build response and mark idempotency COMPLETED ───────────────
    const response = toInitiateBuyRequestResponseDto(trade, payment, riskDecision);
    await this._idempotencyService.complete(key, JSON.stringify(response));

    log.success('trade.initiate: completed', {
      riskDecisionType: riskDecision.type,
    });

    // ─── Step 8: Collect domain events (Phase 2: dispatch via eventBus) ──────
    const _tradeEvents   = trade.pullDomainEvents();   // eslint-disable-line @typescript-eslint/no-unused-vars
    const _paymentEvents = payment.pullDomainEvents(); // eslint-disable-line @typescript-eslint/no-unused-vars
    // TODO (Phase 2): await this._eventBus.publishAll([..._tradeEvents, ..._paymentEvents]);

    return Result.ok(response);
  }
}
