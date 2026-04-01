import { TradeType } from '../../../trade/domain/enums/TradeType.enum';
import { PaymentMethod } from '../../../payment/domain/enums/PaymentMethod.enum';
import { RiskCheckTrigger } from '../enums/RiskCheckTrigger.enum';

/**
 * RiskCheckRequest — the input to IRiskCheckService.check().
 *
 * ─── Field notes ──────────────────────────────────────────────────────────────
 *
 *   tradeId       — The trade being evaluated. Absent for TRADE_INITIATION
 *                   checks because the trade aggregate does not exist yet.
 *
 *   buyerId       — Required. Used for per-buyer velocity checks.
 *
 *   sellerId      — Required. Used for counterparty risk correlation.
 *
 *   tradeType     — ITEM_FOR_CASH / ITEM_FOR_ITEM / MIXED. Rules may weight
 *                   differently by trade type (e.g. MIXED is higher-risk).
 *
 *   trigger       — Identifies which lifecycle event initiated this check.
 *                   Allows the rule engine to apply trigger-specific logic.
 *
 *   correlationId — Request tracing ID. Written into the persisted RiskDecision
 *                   so the decision log row links back to the originating HTTP
 *                   request and all domain events from the same request.
 *
 *   amount        — Optional. Populated when the check relates to a payment
 *                   (TRADE_INITIATION, PAYMENT_PROCESSING). High-value
 *                   thresholds are a common rule type.
 *
 *   currency      — ISO 4217 code. Paired with `amount`.
 *
 *   paymentMethod — MILEAGE / EXTERNAL_PG. Rules may differ by channel
 *                   (e.g. external PG carries more fraud risk).
 *
 * ─── Extensibility ────────────────────────────────────────────────────────────
 *
 *   Phase 2: add optional context fields as new triggers are introduced.
 *   Each new field should be optional so existing callers need no updates.
 *   Example additions:
 *     itemId?:       string;   // for ITEM_FOR_ITEM trades
 *     deviceFingerprint?: string;
 *     ipAddress?:    string;
 */
export interface RiskCheckRequest {
  /**
   * Absent for TRADE_INITIATION — trade is created only after an ALLOW/FLAG decision.
   * Present for all other triggers.
   */
  readonly tradeId?:       string;
  readonly buyerId:        string;
  readonly sellerId:       string;
  readonly tradeType:      TradeType;
  readonly trigger:        RiskCheckTrigger;
  readonly correlationId:  string;
  /** Transaction amount in the smallest currency unit (e.g. 50000 for ₩50,000). */
  readonly amount?:        number;
  /** ISO 4217 currency code. */
  readonly currency?:      string;
  readonly paymentMethod?: PaymentMethod;
  /**
   * True when this is the buyer's first completed or in-progress trade on the
   * platform. Resolved by the application layer (e.g. query trade history count
   * for buyerId before constructing the request). Absent is treated as false.
   *
   * Used by `FirstTradeLimitRule` to apply tighter thresholds for new accounts.
   */
  readonly isFirstTrade?:  boolean;

  // ─── Phase 3: advanced rule context (pre-populated by application layer) ───

  /**
   * Number of distinct accounts (buyer or seller IDs) associated with the
   * buyer's device fingerprint or IP within a lookback window.
   * Populated by the application layer before constructing the request.
   * Used by MultiAccountPatternRule.
   */
  readonly buyerLinkedAccountCount?: number;

  /**
   * Number of trades initiated by the buyer within a recent time window.
   * Used by RapidRepeatTradeRule.
   */
  readonly buyerRecentTradeCount?: number;

  /**
   * Duration of the lookback window in minutes for buyerRecentTradeCount.
   * Default interpretation: 60 minutes.
   */
  readonly recentTradeWindowMinutes?: number;

  /**
   * The product type of the listing (e.g. 'GAME_ACCOUNT', 'GAME_ITEM').
   * Used by rules that apply only to specific product types.
   */
  readonly productType?: string;
}
