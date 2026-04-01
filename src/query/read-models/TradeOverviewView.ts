import { Trade }            from '../../domains/trade/domain/entities/Trade.entity';
import { TradeState }       from '../../domains/trade/domain/enums/TradeState.enum';
import { TradeType }        from '../../domains/trade/domain/enums/TradeType.enum';

// ─── Embedded summaries ─────────────────────────────────────────────────────

export interface TradePaymentOverview {
  readonly paymentId:    string;
  readonly status:       string;
  readonly method:       string;
  readonly amount:       number;
  readonly currency:     string;
}

export interface TradeDisputeOverview {
  readonly disputeId:    string;
  readonly state:        string;
  readonly raisedBy:     string;
  readonly reason:       string;
  readonly assignedTo:   string | null;
}

export interface TradeRiskOverview {
  readonly decision: string;
  readonly score:    number;
  readonly level:    string;
  readonly reason:   string | null;
}

// ─── Trade overview view ────────────────────────────────────────────────────

/**
 * TradeOverviewView — enriched read model for trade overview display.
 *
 * Combines trade core data with optional payment, dispute, and risk
 * summaries. All enrichment fields are nullable — missing data means
 * the enrichment was not available, not that it was empty.
 *
 * Suitable for: trade list pages, admin dashboards, user trade history.
 * Not suitable for: trade mutation decisions (use the aggregate).
 *
 * ─── Enrichment is deferred ──────────────────────────────────────────────────
 *
 *   The base projection (toTradeOverviewBase) creates the view from the
 *   Trade aggregate alone. Enrichment fields are added by the query service
 *   that has access to payment, dispute, and risk repositories.
 *   This separation allows caching the base view and enriching on demand.
 */
export interface TradeOverviewView {
  // ─── Core trade ─────────────────────────────────────────────────────
  readonly tradeId:    string;
  readonly tradeType:  TradeType;
  readonly state:      TradeState;
  readonly buyerId:    string;
  readonly sellerId:   string;
  readonly isTerminal: boolean;
  readonly createdAt:  string;
  readonly updatedAt:  string;

  // ─── Enrichment (nullable — set by query service) ───────────────────
  readonly payment:    TradePaymentOverview | null;
  readonly dispute:    TradeDisputeOverview | null;
  readonly risk:       TradeRiskOverview | null;

  // ─── Convenience flags ──────────────────────────────────────────────
  readonly hasPayment:  boolean;
  readonly hasDispute:  boolean;
  readonly hasRiskFlag: boolean;
}

/**
 * Project the base trade fields (no enrichment).
 * Enrichment fields are set to null — the query service fills them.
 */
export function toTradeOverviewBase(trade: Trade): TradeOverviewView {
  return {
    tradeId:     trade.id.value,
    tradeType:   trade.type,
    state:       trade.state,
    buyerId:     trade.buyerId,
    sellerId:    trade.sellerId,
    isTerminal:  trade.isTerminal,
    createdAt:   trade.createdAt.toISOString(),
    updatedAt:   trade.updatedAt.toISOString(),
    payment:     null,
    dispute:     null,
    risk:        null,
    hasPayment:  false,
    hasDispute:  false,
    hasRiskFlag: false,
  };
}

/**
 * Enrich a base view with optional payment/dispute/risk data.
 * Returns a new object — does not mutate the input.
 */
export function enrichTradeOverview(
  base: TradeOverviewView,
  enrichment: {
    payment?: TradePaymentOverview;
    dispute?: TradeDisputeOverview;
    risk?:    TradeRiskOverview;
  },
): TradeOverviewView {
  return {
    ...base,
    payment:     enrichment.payment ?? null,
    dispute:     enrichment.dispute ?? null,
    risk:        enrichment.risk ?? null,
    hasPayment:  !!enrichment.payment,
    hasDispute:  !!enrichment.dispute,
    hasRiskFlag: !!enrichment.risk && enrichment.risk.decision !== 'ALLOW',
  };
}
