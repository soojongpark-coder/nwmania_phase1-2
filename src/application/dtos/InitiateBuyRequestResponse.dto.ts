import { TradeState }      from '../../domains/trade/domain/enums/TradeState.enum';
import { TradeType }       from '../../domains/trade/domain/enums/TradeType.enum';
import { PaymentMethod }   from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentStatus }   from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { Trade }           from '../../domains/trade/domain/entities/Trade.entity';
import { PaymentRequest }  from '../../domains/payment/domain/entities/PaymentRequest.entity';
import { RiskDecision }    from '../../domains/risk/domain/model/RiskDecision';
import { RiskDecisionType } from '../../domains/risk/domain/enums/RiskDecisionType.enum';

/**
 * Response DTO returned by the InitiateBuyRequest use case on success.
 *
 * Combines the newly created Trade and PaymentRequest into a single response
 * so the caller has all the identifiers needed to poll, display, or verify
 * the just-created objects without a follow-up admin lookup.
 *
 * ─── Rules ────────────────────────────────────────────────────────────────────
 *
 *   - Only scalar, serialisable values. No domain entities cross this boundary.
 *   - Timestamps are ISO 8601 strings.
 *   - trade.state will always be IN_PAYMENT (trade.initiatePayment() was called).
 *   - payment.status will always be PENDING at creation.
 *   - Internal version fields are omitted (optimistic concurrency detail).
 *
 * ─── Idempotency replay ───────────────────────────────────────────────────────
 *
 *   When a request with a previously COMPLETED idempotency key is submitted,
 *   the use case deserialises the cached JSON back into this type and returns
 *   it directly — no new aggregates are created.
 *
 * ─── Observability ────────────────────────────────────────────────────────────
 *
 *   `trade.updatedAt` is included alongside `createdAt` because the trade
 *   transitions PENDING → IN_PAYMENT during this call. A non-null `updatedAt`
 *   that differs from `createdAt` confirms that transition was applied before
 *   the aggregate was persisted — useful for pilot verification.
 *
 * ─── Risk section ─────────────────────────────────────────────────────────────
 *
 *   Every response includes a `risk` field that surfaces the outcome of the
 *   pre-trade risk evaluation. This makes the risk decision visible to the
 *   caller so the client can:
 *
 *   - Correlate the trade to its risk decision log entry (`decisionId`).
 *   - Surface a soft warning in the UI when `decisionType` is FLAG.
 *   - Record analytics on decision distribution (ALLOW vs FLAG) over time.
 *
 *   Possible `decisionType` values on a successful response:
 *     ALLOW — risk evaluation passed cleanly; no rule fired.
 *     FLAG  — at least one risk rule signalled a concern; `flagReason` is set.
 *             The trade proceeds normally — FLAG is non-blocking.
 *
 *   BLOCK decisions never reach this DTO because the use case returns
 *   `RiskBlockedException` (403) before any aggregates are created.
 */
export interface InitiateBuyRequestResponseDto {
  trade: {
    /** UUID of the newly created trade. */
    readonly tradeId: string;
    /** Always IN_PAYMENT — trade.initiatePayment() is called during creation. */
    readonly state: TradeState;
    readonly tradeType: TradeType;
    readonly buyerId: string;
    readonly sellerId: string;
    /** ISO 8601 — when the trade was created (PENDING entered). */
    readonly createdAt: string;
    /** ISO 8601 — when the last state transition occurred (PENDING → IN_PAYMENT). */
    readonly updatedAt: string;
  };

  payment: {
    /** UUID of the newly created payment request. */
    readonly paymentId: string;
    /** Always PENDING at creation. */
    readonly status: PaymentStatus;
    readonly paymentMethod: PaymentMethod;
    /** Total amount to collect, in the smallest currency unit (e.g. 50000 = ₩50,000). */
    readonly amount: number;
    /** ISO 4217 currency code. */
    readonly currency: string;
    /** ISO 8601 */
    readonly createdAt: string;
  };

  risk: {
    /**
     * UUID of the persisted `RiskDecision` log entry.
     * Use this to correlate the trade to its audit record in the risk log.
     */
    readonly decisionId:   string;
    /**
     * The aggregate outcome of the risk evaluation.
     * Always ALLOW or FLAG on a successful response; BLOCK exits before the DTO
     * is constructed.
     */
    readonly decisionType: RiskDecisionType;
    /**
     * Human-readable reason from the first flag that fired.
     * Present only when `decisionType` is FLAG; absent for ALLOW.
     */
    readonly flagReason?:  string;
  };
}

/**
 * Map a Trade + PaymentRequest + RiskDecision to the response DTO.
 *
 * @example
 * const dto = toInitiateBuyRequestResponseDto(trade, payment, riskDecision);
 * return Result.ok(dto);
 */
export function toInitiateBuyRequestResponseDto(
  trade:        Trade,
  payment:      PaymentRequest,
  riskDecision: RiskDecision,
): InitiateBuyRequestResponseDto {
  return {
    trade: {
      tradeId:   trade.id.value,
      state:     trade.state,
      tradeType: trade.type,
      buyerId:   trade.buyerId,
      sellerId:  trade.sellerId,
      createdAt: trade.createdAt.toISOString(),
      updatedAt: trade.updatedAt.toISOString(),
    },
    payment: {
      paymentId:     payment.id.value,
      status:        payment.status,
      paymentMethod: payment.paymentMethod,
      amount:        payment.amount,
      currency:      payment.currency,
      createdAt:     payment.createdAt.toISOString(),
    },
    risk: {
      decisionId:   riskDecision.decisionId,
      decisionType: riskDecision.type,
      flagReason:   riskDecision.type === RiskDecisionType.FLAG
        ? riskDecision.reason
        : undefined,
    },
  };
}
