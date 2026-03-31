/**
 * PilotConsistencyDtos — structured output types for the pilot data consistency
 * validation service.
 *
 * ─── Design principles ────────────────────────────────────────────────────────
 *
 *   1. ALL fields are `readonly` — DTOs are never mutated after construction.
 *   2. Enum values are expressed as string literals, not imported domain enums,
 *      so the DTOs are safe to serialise directly to JSON for dashboards / alerts.
 *   3. Every violation carries enough context for an operator to locate and
 *      remediate the inconsistency without a separate lookup.
 *   4. The composite `PilotConsistencyReport` is self-contained: it includes
 *      per-check summaries AND roll-up counts so consumers can display either
 *      a quick badge or a full drill-down without additional computation.
 *
 * ─── Check IDs ────────────────────────────────────────────────────────────────
 *
 *   TRADE_PAYMENT_STATE_MISMATCH
 *     The trade's current state is inconsistent with its linked PaymentRequest's
 *     status. E.g. an IN_ESCROW trade whose payment is still PENDING, or a
 *     COMPLETED trade whose payment is FAILED.
 *
 *   MISSING_PAYMENT_FOR_TRADE
 *     The trade is in a state that logically requires a PaymentRequest (IN_PAYMENT,
 *     PAYMENT_FAILED, IN_ESCROW, WAITING_SELLER, COMPLETED, DISPUTED) but no
 *     PaymentRequest record could be found for that tradeId.
 *
 *   DANGLING_RESERVATION
 *     A WalletReservation whose status is ACTIVE references a trade that has
 *     reached a terminal state (COMPLETED, CANCELLED, CANCELLED_EXPIRED). The
 *     reservation should have been SETTLED (COMPLETED) or RELEASED/EXPIRED
 *     (CANCELLED) before or at the time the trade transitioned.
 *
 *   MISSING_SETTLEMENT_LEDGER_ENTRY
 *     A COMPLETED MILEAGE trade has no RESERVATION_SETTLED ledger entry whose
 *     referenceId matches its tradeId. This indicates the wallet accounting record
 *     was not written even though the trade reached its terminal COMPLETED state.
 *
 *   RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE
 *     A COMPLETED MILEAGE trade has a reservation record for its tradeId, but
 *     that reservation's status is not SETTLED (it is RELEASED or EXPIRED). The
 *     wallet funds were returned to the buyer, but the trade shows COMPLETED —
 *     the two domains are in an irreconcilable state and manual review is needed.
 *
 * ─── Severity levels ──────────────────────────────────────────────────────────
 *
 *   CRITICAL — data integrity is broken; operator action is required.
 *              Typical cause: crash between two persistence steps, manual DB edit,
 *              or a compensating action that only partially succeeded.
 *
 *   WARNING  — data is in an unusual but not necessarily incorrect state.
 *              Typical cause: brief race window between two concurrent writes,
 *              or a state that is technically valid but operationally unexpected.
 *
 * ─── Overall status ───────────────────────────────────────────────────────────
 *
 *   HEALTHY   — zero violations across all checks.
 *   DEGRADED  — no CRITICAL violations, but one or more WARNINGs exist.
 *   CRITICAL  — one or more CRITICAL violations detected.
 */

// ─── Identifiers ─────────────────────────────────────────────────────────────

/**
 * Stable identifier for each consistency check. Used to route alerts and to
 * filter the `checks` array in PilotConsistencyReport.
 */
export type ConsistencyCheckId =
  | 'TRADE_PAYMENT_STATE_MISMATCH'
  | 'MISSING_PAYMENT_FOR_TRADE'
  | 'DANGLING_RESERVATION'
  | 'MISSING_SETTLEMENT_LEDGER_ENTRY'
  | 'RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE';

/**
 * Severity of a single consistency violation.
 *
 * CRITICAL — immediate operator action required; do not suppress.
 * WARNING  — investigate at next opportunity; may self-resolve.
 */
export type ConsistencySeverity = 'CRITICAL' | 'WARNING';

/**
 * Rolled-up health status of the entire consistency check run.
 *
 * HEALTHY  — zero violations.
 * DEGRADED — warnings only; no critical violations.
 * CRITICAL — at least one critical violation.
 */
export type DiagnosticStatus = 'HEALTHY' | 'DEGRADED' | 'CRITICAL';

// ─── Violation ────────────────────────────────────────────────────────────────

/**
 * A single detected consistency violation.
 *
 * Every violation contains enough context to identify the affected entities and
 * understand the nature of the inconsistency without additional queries.
 *
 * ─── Identifier fields ────────────────────────────────────────────────────────
 *
 *   tradeId, paymentId, walletId, reservationId are all optional because not
 *   every check type involves every entity. A DANGLING_RESERVATION violation will
 *   always have tradeId, walletId, and reservationId, but never paymentId.
 *
 * ─── details ──────────────────────────────────────────────────────────────────
 *
 *   A free-form map of additional diagnostic fields. Typical contents:
 *     { tradeState: 'IN_ESCROW', paymentStatus: 'PENDING' }    (state mismatch)
 *     { reservationStatus: 'ACTIVE', tradeState: 'CANCELLED' } (dangling)
 *     { paymentMethod: 'MILEAGE', expectedLedgerType: 'RESERVATION_SETTLED' }
 *
 *   Never include secrets or PII in `details`.
 */
export interface ConsistencyViolation {
  /** Which check detected this violation. */
  readonly checkId:        ConsistencyCheckId;

  /** How urgently this requires operator attention. */
  readonly severity:       ConsistencySeverity;

  /** Human-readable description of exactly what is wrong. */
  readonly message:        string;

  /** Trade aggregate ID involved in the violation, when applicable. */
  readonly tradeId?:       string;

  /** PaymentRequest aggregate ID involved in the violation, when applicable. */
  readonly paymentId?:     string;

  /** WalletAccount ID involved in the violation, when applicable. */
  readonly walletId?:      string;

  /** WalletReservation ID involved in the violation, when applicable. */
  readonly reservationId?: string;

  /**
   * Additional diagnostic fields for this specific violation.
   * Contents vary by checkId — see module-level JSDoc for examples.
   */
  readonly details:        Readonly<Record<string, unknown>>;

  /** ISO 8601 timestamp when this violation was detected. */
  readonly detectedAt:     string;
}

// ─── Per-check summary ────────────────────────────────────────────────────────

/**
 * Aggregated results for a single consistency check.
 *
 * `testedCount` and `violationCount` allow a consumer to display a quick
 * "N of M failed" indicator without iterating the violations array.
 */
export interface ConsistencyCheckSummary {
  /** Stable identifier matching the violations produced by this check. */
  readonly checkId:        ConsistencyCheckId;

  /** One-line human-readable description of what this check validates. */
  readonly description:    string;

  /**
   * Number of entities (pairs, reservations, or trades) examined by this check.
   * Zero when no entities of the relevant type exist in the system.
   */
  readonly testedCount:    number;

  /**
   * Number of entities that produced at least one violation.
   * `violationCount <= testedCount` is always true.
   */
  readonly violationCount: number;

  /** Every violation detected by this check during this run. */
  readonly violations:     ReadonlyArray<ConsistencyViolation>;
}

// ─── Composite report ─────────────────────────────────────────────────────────

/**
 * PilotConsistencyReport — the single return value of
 * `PilotConsistencyValidationService.validate()`.
 *
 * Contains a per-check breakdown (`checks`) plus roll-up counters for quick
 * status display. Each sub-check has its own list of violations; the roll-ups
 * are the sum across all checks.
 *
 * @example
 * const report = await consistencyService.validate();
 *
 * if (report.overallStatus === 'CRITICAL') {
 *   alerting.fire('pilot-consistency-critical', { report });
 * }
 *
 * // Quick badge:
 * console.log(`${report.criticalCount} critical, ${report.warningCount} warnings`);
 *
 * // Drill-down:
 * for (const check of report.checks) {
 *   if (check.violationCount > 0) {
 *     console.log(check.checkId, check.violations);
 *   }
 * }
 */
export interface PilotConsistencyReport {
  /** ISO 8601 timestamp when validate() assembled this report. */
  readonly generatedAt:    string;

  /**
   * Overall health status derived from the violation counts.
   * HEALTHY → DEGRADED → CRITICAL as violations accumulate.
   */
  readonly overallStatus:  DiagnosticStatus;

  /**
   * Total number of entities examined across ALL checks.
   * Useful for understanding the scope of the validation run.
   */
  readonly totalChecked:   number;

  /** Total violations across all checks (`criticalCount + warningCount`). */
  readonly violationCount: number;

  /** Number of CRITICAL-severity violations across all checks. */
  readonly criticalCount:  number;

  /** Number of WARNING-severity violations across all checks. */
  readonly warningCount:   number;

  /**
   * One `ConsistencyCheckSummary` per check, in a stable order:
   *   [0] TRADE_PAYMENT_STATE_MISMATCH
   *   [1] MISSING_PAYMENT_FOR_TRADE
   *   [2] DANGLING_RESERVATION
   *   [3] MISSING_SETTLEMENT_LEDGER_ENTRY
   *   [4] RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE
   */
  readonly checks:         ReadonlyArray<ConsistencyCheckSummary>;
}
