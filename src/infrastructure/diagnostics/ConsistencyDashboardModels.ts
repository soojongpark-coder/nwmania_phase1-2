import { DiagnosticFinding, DiagnosticSeverity } from './DiagnosticModels';

// ─── Cross-domain correlation ───────────────────────────────────────────────

/**
 * A single trade's cross-domain consistency snapshot.
 * Correlates trade state, payment state, and wallet reservation state.
 */
export interface TradeConsistencyRecord {
  readonly tradeId:    string;
  readonly buyerId:    string;
  readonly sellerId:   string;
  readonly tradeState: string;

  readonly payment: {
    readonly found:   boolean;
    readonly status:  string | null;
    readonly amount:  number | null;
  };

  readonly reservation: {
    readonly found:   boolean;
    readonly status:  string | null;
    readonly amount:  number | null;
    readonly walletId: string | null;
  };

  readonly issues: readonly string[];
  readonly severity: DiagnosticSeverity;
}

// ─── Duplicate settlement finding ───────────────────────────────────────────

export interface DuplicateSettlementFinding {
  readonly tradeId:          string;
  readonly walletId:         string;
  readonly reservationCount: number;
  readonly settledCount:     number;
  readonly reservationIds:   readonly string[];
  readonly description:      string;
}

// ─── Domain summary block ───────────────────────────────────────────────────

export interface DomainConsistencySummary {
  readonly domain:      string;
  readonly checked:     number;
  readonly healthy:     number;
  readonly warnings:    number;
  readonly critical:    number;
  readonly findings:    readonly DiagnosticFinding[];
}

// ─── Full dashboard report ──────────────────────────────────────────────────

/**
 * ConsistencyDashboardReport — unified cross-domain consistency report.
 *
 * Combines:
 *   - Trade → Payment alignment
 *   - Wallet reservation health (dangling, expired)
 *   - Duplicate settlement detection
 *   - Per-trade cross-domain correlation
 *
 * Designed for admin dashboard rendering and scheduled health alerts.
 */
export interface ConsistencyDashboardReport {
  // ─── Per-domain summaries ───────────────────────────────────────────
  readonly tradeSummary:       DomainConsistencySummary;
  readonly paymentSummary:     DomainConsistencySummary;
  readonly walletSummary:      DomainConsistencySummary;

  // ─── Cross-domain correlations ──────────────────────────────────────
  readonly tradeRecords:       readonly TradeConsistencyRecord[];
  readonly inconsistentTrades: number;

  // ─── Duplicate settlements ──────────────────────────────────────────
  readonly duplicateSettlements: readonly DuplicateSettlementFinding[];

  // ─── Dangling reservations ──────────────────────────────────────────
  readonly danglingReservations: {
    readonly count:     number;
    readonly sampleIds: readonly string[];
  };

  // ─── Aggregate health ───────────────────────────────────────────────
  readonly isHealthy:       boolean;
  readonly totalFindings:   number;
  readonly criticalCount:   number;
  readonly warningCount:    number;
  readonly durationMs:      number;
  readonly checkedAt:       string;
}
