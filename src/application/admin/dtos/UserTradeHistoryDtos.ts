import { TradeState }       from '../../../domains/trade/domain/enums/TradeState.enum';
import { TradeType }        from '../../../domains/trade/domain/enums/TradeType.enum';
import { RiskDecisionType } from '../../../domains/risk/domain/enums/RiskDecisionType.enum';
import { RiskLevel }        from '../../../domains/risk/domain/enums/RiskLevel.enum';

// ─── Payment summary ────────────────────────────────────────────────────────

export interface TradePaymentSummaryDto {
  readonly paymentId:     string;
  readonly status:        string;
  readonly method:        string;
  readonly amount:        number;
  readonly currency:      string;
  readonly attemptCount:  number;
}

// ─── Risk marker ────────────────────────────────────────────────────────────

export interface TradeRiskMarkerDto {
  readonly logId:    string;
  readonly decision: RiskDecisionType;
  readonly score:    number;
  readonly level:    RiskLevel;
  readonly reason:   string | null;
  readonly trigger:  string;
}

// ─── Single trade entry ─────────────────────────────────────────────────────

/**
 * A single trade in the user's history.
 * Enriched with payment and risk data for admin/risk review.
 */
export interface UserTradeHistoryEntryDto {
  // ─── Trade ──────────────────────────────────────────────────────────
  readonly tradeId:    string;
  readonly tradeType:  TradeType;
  readonly state:      TradeState;
  readonly isTerminal: boolean;
  readonly buyerId:    string;
  readonly sellerId:   string;
  readonly createdAt:  string;
  readonly updatedAt:  string;

  // ─── User role in this trade ────────────────────────────────────────
  readonly userRole: 'BUYER' | 'SELLER';

  // ─── Payment ────────────────────────────────────────────────────────
  readonly payment: TradePaymentSummaryDto | null;

  // ─── Risk ───────────────────────────────────────────────────────────
  readonly riskMarkers: readonly TradeRiskMarkerDto[];

  // ─── Dispute ────────────────────────────────────────────────────────
  readonly hasDispute: boolean;
}

// ─── History container ──────────────────────────────────────────────────────

export interface UserTradeHistoryDto {
  readonly userId:       string;
  readonly trades:       readonly UserTradeHistoryEntryDto[];
  readonly totalCount:   number;
  readonly asBuyer:      number;
  readonly asSeller:     number;
  readonly activeCount:  number;
  readonly disputeCount: number;
}
