/**
 * PilotMonitoringDtos — read-only data transfer objects for the pilot
 * monitoring snapshot.
 *
 * ─── Design principles ────────────────────────────────────────────────────────
 *
 *   1. ALL fields are `readonly`. No mutations after construction.
 *   2. All timestamps are ISO 8601 strings — no `Date` objects cross the DTO
 *      boundary, matching the convention used by every other DTO in this layer.
 *   3. Enum values are expressed as `string` rather than importing the domain
 *      enum types. This keeps the DTO module decoupled from domain internals
 *      and safe to serialise directly to JSON.
 *   4. Every report includes a `snapshotAt` timestamp so log consumers can
 *      correlate the observation to a specific wall-clock instant.
 *   5. Calculated rates use `number | null` — `null` signals "not enough data
 *      to compute a meaningful percentage" rather than a spurious 0 % or 100 %.
 *
 * ─── Debugging intent ─────────────────────────────────────────────────────────
 *
 *   These DTOs are deliberately verbose. Every field that is computable from
 *   the raw counts is pre-computed and named so that operators can read a
 *   single snapshot object without performing mental arithmetic.
 */

// ─── Trade count by state ─────────────────────────────────────────────────────

/**
 * A single row in the trade-count breakdown.
 */
export interface TradeStateCountRow {
  /**
   * The trade state this row represents (e.g. 'PENDING', 'IN_ESCROW').
   * Matches the string value of the `TradeState` enum.
   */
  readonly state: string;

  /** Number of trades currently in this state. */
  readonly count: number;

  /**
   * Whether this state is a terminal state (COMPLETED, CANCELLED,
   * CANCELLED_EXPIRED). Terminal trades cannot transition further.
   */
  readonly isTerminal: boolean;
}

/**
 * Trade count report grouped by state.
 *
 * Covers all known states — states with zero trades are included with
 * `count: 0` so the full state machine is always visible in a single object.
 *
 * `rows` is sorted by `count` descending; the busiest states appear first.
 * `byState` provides O(1) lookup for any specific state.
 */
export interface TradeCountByStateReport {
  /** ISO 8601 timestamp when this report was generated. */
  readonly snapshotAt: string;

  /** Total trades across all states. */
  readonly totalTrades: number;

  /**
   * Trades in terminal states (COMPLETED + CANCELLED + CANCELLED_EXPIRED).
   * These trades have reached their final state and will not progress.
   */
  readonly terminalCount: number;

  /**
   * Trades in non-terminal (active) states.
   * `activeCount = totalTrades - terminalCount`.
   */
  readonly activeCount: number;

  /**
   * Per-state breakdown, sorted by `count` descending.
   * Always contains one entry for every possible `TradeState` value.
   */
  readonly rows: ReadonlyArray<TradeStateCountRow>;

  /**
   * Quick-lookup map: `state string value → count`.
   *
   * @example
   * const pendingCount = report.byState['PENDING'];  // number
   */
  readonly byState: Readonly<Record<string, number>>;
}

// ─── Payment outcome counts ───────────────────────────────────────────────────

/**
 * Payment outcome report.
 *
 * Exposes counts for each PaymentStatus and derives a `successRate` for
 * quick health-check visibility.
 *
 * ─── Success rate definition ──────────────────────────────────────────────────
 *
 *   `successRate` = (SUCCEEDED / (SUCCEEDED + CANCELLED)) × 100
 *
 *   Only terminal statuses are included in the denominator. FAILED is
 *   non-terminal (can be retried) so it is excluded from the rate but exposed
 *   separately via `failCount`. `successRate` is `null` when no terminal
 *   payments exist (denominator is zero).
 */
export interface PaymentOutcomeReport {
  /** ISO 8601 timestamp when this report was generated. */
  readonly snapshotAt: string;

  /** Payments with status SUCCEEDED (terminal, funds captured). */
  readonly successCount: number;

  /**
   * Payments with status FAILED (non-terminal — last attempt failed but
   * retries may still be possible). High values indicate PSP or mileage
   * deduction issues.
   */
  readonly failCount: number;

  /** Payments with status PENDING (awaiting first charge attempt). */
  readonly pendingCount: number;

  /** Payments with status PROCESSING (charge attempt in flight). */
  readonly processingCount: number;

  /**
   * Payments with status CANCELLED (terminal, cancelled before or during
   * processing). May indicate buyer abandonment or retry-limit exhaustion.
   */
  readonly cancelledCount: number;

  /** Total payment requests across all statuses. */
  readonly totalCount: number;

  /**
   * Percentage of terminal payments that succeeded.
   * Formula: `(successCount / (successCount + cancelledCount)) × 100`
   * `null` when `successCount + cancelledCount === 0` (no terminal payments).
   */
  readonly successRate: number | null;
}

// ─── Wallet mismatch detection ────────────────────────────────────────────────

/**
 * A single detected wallet balance inconsistency.
 *
 * Phase 1: this type is defined but never instantiated. Included so that
 * Phase 2 can extend the report without changing the top-level DTO shape.
 */
export interface WalletMismatchEntry {
  /** Wallet aggregate identifier. */
  readonly walletId: string;

  /** Owner of the wallet. */
  readonly userId: string;

  /** Currency code (e.g. 'KRW', 'USD'). */
  readonly currency: string;

  /**
   * Human-readable description of the detected inconsistency.
   *
   * Phase 2 examples:
   *   'available + reserved ≠ total (drift: 100 KRW)'
   *   'active reservation sum ≠ reserved balance (drift: 500 KRW)'
   *   'ledger entry sum ≠ expected closing balance'
   */
  readonly detectedIssue: string;
}

/**
 * Wallet mismatch detection report.
 *
 * ─── Phase 1 (placeholder) ────────────────────────────────────────────────────
 *
 *   `isPlaceholder` is always `true` in Phase 1. `detectedCount` is always 0.
 *   `entries` is always empty.
 *
 *   The `note` field documents exactly what Phase 2 will check so that the
 *   placeholder is self-describing in debugging output.
 *
 * ─── Phase 2 checks ──────────────────────────────────────────────────────────
 *
 *   Phase 2 would implement the following invariant checks per wallet:
 *     1. Balance integrity:      available + reserved === total
 *     2. Reservation consistency: Σ active-reservation amounts === reserved
 *     3. Ledger reconciliation:  Σ all ledger entries === closing balance
 *     4. Cross-domain reference: every wallet reservation references a live trade
 */
export interface WalletMismatchReport {
  /** ISO 8601 timestamp when this report was generated. */
  readonly snapshotAt: string;

  /**
   * Always `true` in Phase 1. Signals to consumers that this report is a
   * placeholder and full detection logic has not been implemented yet.
   */
  readonly isPlaceholder: true;

  /**
   * Explanation of what this section will check once implemented.
   * Always non-empty — useful for operators reading raw snapshot JSON.
   */
  readonly note: string;

  /** Number of wallets with detected inconsistencies. Always `0` in Phase 1. */
  readonly detectedCount: number;

  /**
   * Per-wallet breakdown of detected issues.
   * Always an empty array in Phase 1.
   */
  readonly entries: ReadonlyArray<WalletMismatchEntry>;
}

// ─── Risk block count ─────────────────────────────────────────────────────────

/**
 * A single risk block decision, surfaced for debugging.
 */
export interface RiskBlockEntry {
  /** Stable identifier of this risk decision. */
  readonly decisionId: string;

  /** User ID of the buyer whose operation was blocked. */
  readonly buyerId: string;

  /** User ID of the seller in the attempted trade. */
  readonly sellerId: string;

  /**
   * Trade ID associated with this decision.
   * `undefined` for TRADE_INITIATION decisions — the trade aggregate is
   * not created when a BLOCK is returned, so no tradeId exists.
   */
  readonly tradeId: string | undefined;

  /**
   * The lifecycle stage that triggered the check.
   * Matches the string value of `RiskCheckTrigger` (e.g. 'TRADE_INITIATION').
   */
  readonly trigger: string;

  /**
   * Human-readable explanation of why the operation was blocked.
   * Always present for BLOCK decisions.
   */
  readonly reason: string | undefined;

  /** ISO 8601 timestamp when the decision was produced. */
  readonly decidedAt: string;
}

/**
 * Risk decision aggregate report.
 *
 * Covers all decision types (ALLOW / FLAG / BLOCK) to give a complete picture
 * of the risk engine's activity. `recentBlocks` surfaces only BLOCK decisions
 * for quick incident debugging.
 *
 * ─── Block rate definition ────────────────────────────────────────────────────
 *
 *   `blockRate` = (blockCount / totalDecisions) × 100
 *   `null` when `totalDecisions === 0`.
 */
export interface RiskBlockReport {
  /** ISO 8601 timestamp when this report was generated. */
  readonly snapshotAt: string;

  /** Decisions where `type === BLOCK`. Operation was rejected. */
  readonly blockCount: number;

  /** Decisions where `type === FLAG`. Operation allowed but flagged. */
  readonly flagCount: number;

  /** Decisions where `type === ALLOW`. Operation permitted, no anomaly. */
  readonly allowCount: number;

  /** Total risk decisions recorded (`blockCount + flagCount + allowCount`). */
  readonly totalDecisions: number;

  /**
   * Percentage of all decisions that were BLOCKs.
   * Formula: `(blockCount / totalDecisions) × 100`
   * `null` when `totalDecisions === 0`.
   */
  readonly blockRate: number | null;

  /**
   * The most recent BLOCK decisions, ordered newest first.
   * Limited to `PilotMonitoringOptions.recentBlocksLimit` entries (default 20).
   * Useful for incident triage without querying the full decision log.
   */
  readonly recentBlocks: ReadonlyArray<RiskBlockEntry>;
}

// ─── Composite snapshot ───────────────────────────────────────────────────────

/**
 * PilotMonitoringSnapshot — a single point-in-time view of the four pilot
 * monitoring dimensions.
 *
 * Produced by `PilotMonitoringReadService.getSnapshot()`. Each sub-report
 * has its own `snapshotAt` (the time that specific query completed); the
 * top-level `generatedAt` is the wall-clock time the composite was assembled.
 *
 * @example
 * const snapshot = await monitoringService.getSnapshot();
 * logger.info({ snapshot }, 'pilot monitoring snapshot');
 * // snapshot.riskBlocks.blockRate → 0 | number | null
 * // snapshot.tradesByState.byState['PENDING'] → number
 */
export interface PilotMonitoringSnapshot {
  /**
   * ISO 8601 timestamp when `getSnapshot()` completed assembling all four
   * sub-reports.
   */
  readonly generatedAt: string;

  /** Trade counts broken down by every possible trade state. */
  readonly tradesByState: TradeCountByStateReport;

  /** Payment request counts and derived success rate. */
  readonly paymentOutcomes: PaymentOutcomeReport;

  /**
   * Wallet balance consistency check.
   * Phase 1: always a placeholder with no detected issues.
   */
  readonly walletMismatches: WalletMismatchReport;

  /** Risk engine decision counts and recent BLOCK entries. */
  readonly riskBlocks: RiskBlockReport;
}
