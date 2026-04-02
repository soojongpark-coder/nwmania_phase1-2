/**
 * PilotDashboardReadModel — the exact data shape an operator sees
 * when they open the pilot status dashboard.
 *
 * Each section maps to one monitoring concern. All fields are
 * pre-computed — the frontend renders directly, no client-side logic.
 */

// ─── Active trades by state ─────────────────────────────────────────────────

export interface TradesByStateBlock {
  readonly pending:          number;
  readonly inPayment:        number;
  readonly paymentFailed:    number;
  readonly inEscrow:         number;
  readonly waitingSeller:    number;
  readonly disputed:         number;
  readonly suspended:        number;
  readonly completed:        number;
  readonly cancelled:        number;
  readonly cancelledExpired: number;
  readonly totalActive:      number;
  readonly totalTerminal:    number;
}

// ─── Payment failures ───────────────────────────────────────────────────────

export interface PaymentFailuresBlock {
  readonly failedCount:     number;
  readonly pendingCount:    number;
  readonly succeededCount:  number;
  readonly failureRate:     number;   // 0–100 percentage
  readonly sampleFailedIds: readonly string[];
}

// ─── Unresolved reconciliation ──────────────────────────────────────────────

export interface ReconciliationBlock {
  readonly needsReconciliation: number;
  readonly resolved:            number;
  readonly total:               number;
  readonly sampleEntityIds:     readonly string[];
}

// ─── Dangling reservations ──────────────────────────────────────────────────

export interface DanglingReservationsBlock {
  readonly danglingCount:    number;
  readonly totalActive:      number;
  readonly sampleIds:        readonly string[];
}

// ─── Dispute counts ─────────────────────────────────────────────────────────

export interface DisputeCountsBlock {
  readonly raised:          number;
  readonly underReview:     number;
  readonly evidenceRequested: number;
  readonly resolvedBuyer:   number;
  readonly resolvedSeller:  number;
  readonly cancelled:       number;
  readonly totalOpen:       number;
  readonly totalResolved:   number;
}

// ─── Wallet invariant violations ────────────────────────────────────────────

export interface WalletViolationsBlock {
  readonly walletsChecked:   number;
  readonly walletsHealthy:   number;
  readonly walletsViolated:  number;
  readonly violations:       readonly {
    readonly walletId: string;
    readonly codes:    readonly string[];
  }[];
}

// ─── Authorization failures ────────────────────────────────────────────────

export interface AuthorizationFailuresBlock {
  /** Total 401 responses recorded in the audit store. */
  readonly total401:       number;
  /** Total 403 responses recorded in the audit store. */
  readonly total403:       number;
  /** Total 429 (rate-limited) responses recorded in the audit store. */
  readonly total429:       number;
  /** Combined auth failure count (401 + 403). */
  readonly totalAuthFailures: number;
  /** Most recent auth failure events (up to 20). */
  readonly recentFailures: readonly {
    readonly timestamp:     string;
    readonly statusCode:    number;
    readonly method:        string;
    readonly path:          string;
    readonly userId:        string;
    readonly ip:            string;
    readonly correlationId: string;
  }[];
}

// ─── Recent critical admin actions ─────────────────────────────────────────

export interface AdminActionsBlock {
  /** Total correction actions executed. */
  readonly totalActions:    number;
  /** Count by status: COMPLETED, FAILED, QUEUED, REJECTED. */
  readonly byStatus:        Readonly<Record<string, number>>;
  /** Count by action type (e.g. TRIGGER_RECOMPUTE, REQUEST_RECONCILIATION). */
  readonly byActionType:    Readonly<Record<string, number>>;
  /** Count by severity: LOW, MEDIUM, HIGH, CRITICAL. */
  readonly bySeverity:      Readonly<Record<string, number>>;
  /** Most recent correction actions (up to 20). */
  readonly recentActions: readonly {
    readonly correctionId: string;
    readonly actionType:   string;
    readonly status:       string;
    readonly targetId:     string;
    readonly targetType:   string;
    readonly initiatedBy:  string;
    readonly severity:     string;
    readonly summary:      string;
    readonly executedAt:   string;
  }[];
}

// ─── Full dashboard ─────────────────────────────────────────────────────────

export interface PilotDashboardReadModel {
  readonly tradesByState:          TradesByStateBlock;
  readonly paymentFailures:        PaymentFailuresBlock;
  readonly reconciliation:         ReconciliationBlock;
  readonly danglingReservations:   DanglingReservationsBlock;
  readonly disputeCounts:          DisputeCountsBlock;
  readonly walletViolations:       WalletViolationsBlock;
  readonly authorizationFailures:  AuthorizationFailuresBlock;
  readonly adminActions:           AdminActionsBlock;

  readonly isHealthy:          boolean;
  readonly generatedAt:        string;
  readonly durationMs:         number;
}
