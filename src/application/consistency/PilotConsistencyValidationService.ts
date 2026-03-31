import { ILogger }             from '../../infrastructure/logging/Logger';
import { NULL_LOGGER }         from '../../infrastructure/logging/NullLogger';
import { TradeState,
         TERMINAL_TRADE_STATES } from '../../domains/trade/domain/enums/TradeState.enum';
import { PaymentStatus }       from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { PaymentMethod }       from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { ReservationStatus }   from '../../domains/wallet/domain/enums/ReservationStatus.enum';
import { LedgerEntryType }     from '../../domains/wallet/domain/enums/LedgerEntryType.enum';
import {
  IPilotConsistencyQueryPort,
  TradePaymentPair,
  ReservationRecord,
  LedgerSettlementRecord,
} from './ports/IPilotConsistencyQueryPort';
import {
  ConsistencyCheckId,
  ConsistencySeverity,
  ConsistencyViolation,
  ConsistencyCheckSummary,
  DiagnosticStatus,
  PilotConsistencyReport,
} from './dtos/PilotConsistencyDtos';

// ─── Options ──────────────────────────────────────────────────────────────────

/**
 * Tuneable options for the consistency validation service.
 */
export interface PilotConsistencyOptions {
  /**
   * When `true` (default), SUSPENDED trades are skipped for the
   * TRADE_PAYMENT_STATE_MISMATCH and MISSING_PAYMENT_FOR_TRADE checks.
   *
   * Rationale: SUSPENDED freezes the trade at an arbitrary mid-flow state
   * and does not carry a `suspendedFromState` field in the query projection.
   * Validating a SUSPENDED trade against payment status without knowing what
   * state it was frozen from produces false positives.
   *
   * Set to `false` only when the query port can supply `suspendedFromState`
   * as part of the TradeRecord projection.
   *
   * @default true
   */
  readonly skipSuspendedTrades?: boolean;
}

// ─── Internal constants ───────────────────────────────────────────────────────

/**
 * The set of PaymentStatus values that are valid for each TradeState that has
 * a defined payment expectation.
 *
 * States absent from this map (PENDING, CANCELLED, CANCELLED_EXPIRED,
 * SUSPENDED) either have no strict payment status requirement (CANCELLED,
 * CANCELLED_EXPIRED) or are handled separately (PENDING, SUSPENDED).
 */
const VALID_PAYMENT_STATUSES = new Map<TradeState, ReadonlySet<PaymentStatus>>([
  [TradeState.IN_PAYMENT,     new Set([PaymentStatus.PENDING, PaymentStatus.PROCESSING])],
  [TradeState.PAYMENT_FAILED, new Set([PaymentStatus.FAILED])],
  [TradeState.IN_ESCROW,      new Set([PaymentStatus.SUCCEEDED])],
  [TradeState.WAITING_SELLER, new Set([PaymentStatus.SUCCEEDED])],
  [TradeState.COMPLETED,      new Set([PaymentStatus.SUCCEEDED])],
  [TradeState.DISPUTED,       new Set([PaymentStatus.SUCCEEDED])],
]);

/**
 * Trade states for which a PaymentRequest MUST exist.
 * A trade in any of these states with no linked payment is a critical anomaly.
 */
const STATES_REQUIRING_PAYMENT = new Set<TradeState>([
  TradeState.IN_PAYMENT,
  TradeState.PAYMENT_FAILED,
  TradeState.IN_ESCROW,
  TradeState.WAITING_SELLER,
  TradeState.COMPLETED,
  TradeState.DISPUTED,
]);

/**
 * Check descriptions — surfaced in ConsistencyCheckSummary.description.
 */
const CHECK_DESCRIPTIONS: Record<ConsistencyCheckId, string> = {
  TRADE_PAYMENT_STATE_MISMATCH:
    'Trade state is inconsistent with the linked PaymentRequest status',
  MISSING_PAYMENT_FOR_TRADE:
    'Trade is in a state that requires a PaymentRequest, but none was found',
  DANGLING_RESERVATION:
    'ACTIVE wallet reservation references a terminal trade',
  MISSING_SETTLEMENT_LEDGER_ENTRY:
    'COMPLETED MILEAGE trade has no RESERVATION_SETTLED ledger entry',
  RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE:
    'COMPLETED MILEAGE trade has a reservation that is not in SETTLED status',
};

// ─── Service ──────────────────────────────────────────────────────────────────

/**
 * PilotConsistencyValidationService — cross-domain data integrity checker for
 * the migration pilot phase.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   The pilot uses Phase 1 persistence that lacks cross-aggregate transactions.
 *   A crash or race between two sequential saves can leave the system in a
 *   partially-applied state that no single domain's invariants will catch.
 *   This service performs holistic cross-domain consistency checks designed to
 *   detect exactly those split-brain scenarios.
 *
 * ─── The five checks ──────────────────────────────────────────────────────────
 *
 *   1. TRADE_PAYMENT_STATE_MISMATCH
 *      For each trade that has a linked PaymentRequest, verify the combination
 *      of (tradeState, paymentStatus) is a valid operational state. Invalid
 *      combos indicate a crash between the payment save and the trade-state
 *      transition (or vice versa).
 *
 *      Valid combinations:
 *        IN_PAYMENT     + PENDING | PROCESSING      — charge in progress
 *        PAYMENT_FAILED + FAILED                    — charge failed, retry pending
 *        IN_ESCROW      + SUCCEEDED                 — funds held
 *        WAITING_SELLER + SUCCEEDED                 — funds held, awaiting seller
 *        COMPLETED      + SUCCEEDED                 — trade closed out
 *        DISPUTED       + SUCCEEDED                 — under review, funds held
 *        CANCELLED      + any                       — cancellation path is broad
 *        CANCELLED_EXPIRED + any                    — same
 *        PENDING        + PENDING (WARNING only)    — unusual but non-critical
 *
 *   2. MISSING_PAYMENT_FOR_TRADE
 *      Trades in IN_PAYMENT, PAYMENT_FAILED, IN_ESCROW, WAITING_SELLER,
 *      COMPLETED, or DISPUTED must have a PaymentRequest. Absence indicates
 *      a crash after the trade was saved but before the payment was created.
 *
 *   3. DANGLING_RESERVATION
 *      Any WalletReservation with status ACTIVE whose referenceId is a terminal
 *      trade (COMPLETED, CANCELLED, or CANCELLED_EXPIRED). The reservation
 *      should have been SETTLED (trade completed) or RELEASED/EXPIRED (trade
 *      cancelled) before or at the time the trade transitioned. An ACTIVE
 *      reservation on a terminal trade locks funds indefinitely.
 *
 *   4. MISSING_SETTLEMENT_LEDGER_ENTRY
 *      For every COMPLETED MILEAGE trade, verify that at least one
 *      RESERVATION_SETTLED ledger entry exists with referenceId = tradeId.
 *      Absence means the wallet was not debited even though the trade closed —
 *      the seller was never paid.
 *
 *   5. RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE
 *      For every COMPLETED MILEAGE trade that has a reservation record, verify
 *      the reservation's status is SETTLED. A RELEASED or EXPIRED status means
 *      the buyer's funds were returned despite the trade showing COMPLETED —
 *      money left the wallet and came back, but the trade says it succeeded.
 *
 * ─── Data loading strategy ────────────────────────────────────────────────────
 *
 *   validate() issues queries in two rounds to minimise round-trips:
 *
 *   Round 1 (concurrent):
 *     • findAllTradesWithPayments()  — identifies all consistency violations
 *       related to trade-payment state.
 *     • findAllTradeReservations()   — identifies dangling reservations.
 *
 *   Round 2 (after round 1, only when needed):
 *     • findSettlementLedgerEntriesByTradeIds([...completedMileageTradeIds])
 *       — scoped to only COMPLETED MILEAGE trades; skipped entirely if there
 *         are none.
 *
 * ─── No shared mutable state ──────────────────────────────────────────────────
 *
 *   The service stores only the query port, logger, and options — all set at
 *   construction time and never mutated. Every call to `validate()` produces
 *   a fresh read from the query port.
 *
 * @example
 * const report = await consistencyService.validate();
 *
 * if (report.overallStatus !== 'HEALTHY') {
 *   logger.error('pilot-consistency: violations detected', {
 *     overallStatus: report.overallStatus,
 *     criticalCount: report.criticalCount,
 *     warningCount:  report.warningCount,
 *   });
 * }
 */
export class PilotConsistencyValidationService {
  private readonly _skipSuspended: boolean;

  constructor(
    private readonly _query:   IPilotConsistencyQueryPort,
    private readonly _logger:  ILogger = NULL_LOGGER,
    options: PilotConsistencyOptions = {},
  ) {
    this._skipSuspended = options.skipSuspendedTrades ?? true;
  }

  // ─── Public entry point ────────────────────────────────────────────────────

  /**
   * Run all consistency checks and return a structured diagnostic report.
   *
   * The method is safe to call concurrently from multiple requests — it has
   * no shared mutable state and issues only read queries.
   */
  async validate(): Promise<PilotConsistencyReport> {
    const generatedAt = new Date().toISOString();

    this._logger.debug('pilot-consistency: validation started');

    // ─── Round 1: load base data sets concurrently ──────────────────────────
    const [pairs, reservations] = await Promise.all([
      this._query.findAllTradesWithPayments(),
      this._query.findAllTradeReservations(),
    ]);

    // ─── Round 2: ledger entries scoped to COMPLETED MILEAGE trades ─────────
    //
    // Only executed when at least one COMPLETED MILEAGE trade exists, saving a
    // potentially expensive query in systems that have no MILEAGE trades.
    const completedMileageTradeIds = pairs
      .filter(
        p => p.trade.state === TradeState.COMPLETED
          && p.payment?.paymentMethod === PaymentMethod.MILEAGE,
      )
      .map(p => p.trade.tradeId);

    const ledgerEntries: ReadonlyArray<LedgerSettlementRecord> =
      completedMileageTradeIds.length > 0
        ? await this._query.findSettlementLedgerEntriesByTradeIds(completedMileageTradeIds)
        : [];

    // ─── Run all checks (pure, synchronous) ─────────────────────────────────
    const tradeStateMap = new Map<string, TradeState>(
      pairs.map(p => [p.trade.tradeId, p.trade.state]),
    );

    // _checkTradePaymentStateMismatch returns a [mismatch, missing] tuple —
    // spread both directly; no separate call needed.
    const checks: ConsistencyCheckSummary[] = [
      ...this._checkTradePaymentStateMismatch(pairs),
      this._checkDanglingReservations(reservations, tradeStateMap),
      ...this._checkLedgerConsistency(pairs, reservations, ledgerEntries),
    ];

    // ─── Aggregate counts ────────────────────────────────────────────────────
    const allViolations = checks.flatMap(c => c.violations);
    const criticalCount = allViolations.filter(v => v.severity === 'CRITICAL').length;
    const warningCount  = allViolations.filter(v => v.severity === 'WARNING').length;
    const violationCount = criticalCount + warningCount;
    const totalChecked   = checks.reduce((sum, c) => sum + c.testedCount, 0);

    const overallStatus = this._deriveOverallStatus(criticalCount, warningCount);

    const report: PilotConsistencyReport = {
      generatedAt,
      overallStatus,
      totalChecked,
      violationCount,
      criticalCount,
      warningCount,
      checks,
    };

    this._logger.debug('pilot-consistency: validation completed', {
      generatedAt,
      overallStatus,
      totalChecked,
      violationCount,
      criticalCount,
      warningCount,
    });

    return report;
  }

  // ─── Check 1: Trade state vs payment status ────────────────────────────────

  /**
   * Returns TWO summaries:
   *   [0] TRADE_PAYMENT_STATE_MISMATCH — invalid (tradeState, paymentStatus) combos
   *   [1] MISSING_PAYMENT_FOR_TRADE    — required payment absent
   *
   * Both checks operate over the same `pairs` dataset; separating them into
   * distinct summaries makes incident triage cleaner.
   */
  private _checkTradePaymentStateMismatch(
    pairs: ReadonlyArray<TradePaymentPair>,
  ): [ConsistencyCheckSummary, ConsistencyCheckSummary] {
    const now = new Date().toISOString();

    const mismatchViolations: ConsistencyViolation[] = [];
    let mismatchTested = 0;

    const missingViolations: ConsistencyViolation[] = [];
    let missingTested = 0;

    for (const { trade, payment } of pairs) {
      // Skip SUSPENDED trades when configured (default).
      if (this._skipSuspended && trade.state === TradeState.SUSPENDED) continue;

      // ── Check: MISSING_PAYMENT_FOR_TRADE ─────────────────────────────────
      if (STATES_REQUIRING_PAYMENT.has(trade.state)) {
        missingTested++;
        if (!payment) {
          missingViolations.push(
            this._violation(
              'MISSING_PAYMENT_FOR_TRADE',
              'CRITICAL',
              `Trade ${trade.tradeId} is in state ${trade.state} but has no linked PaymentRequest`,
              { tradeId: trade.tradeId },
              { tradeState: trade.state },
              now,
            ),
          );
          // No payment to check — skip mismatch check for this trade.
          continue;
        }
      }

      // ── Check: TRADE_PAYMENT_STATE_MISMATCH ───────────────────────────────
      if (!payment) {
        // No payment: only interesting for PENDING (unusual but not a mismatch).
        // For CANCELLED / CANCELLED_EXPIRED → expected, skip.
        continue;
      }

      // CANCELLED and CANCELLED_EXPIRED: any payment status is acceptable.
      if (
        trade.state === TradeState.CANCELLED ||
        trade.state === TradeState.CANCELLED_EXPIRED
      ) {
        continue;
      }

      mismatchTested++;

      const validStatuses = VALID_PAYMENT_STATUSES.get(trade.state);

      if (trade.state === TradeState.PENDING) {
        // PENDING trade with a payment is unexpected but not always critical.
        // PENDING payment status → WARNING; any other status → CRITICAL.
        const severity: ConsistencySeverity =
          payment.status === PaymentStatus.PENDING ? 'WARNING' : 'CRITICAL';

        mismatchViolations.push(
          this._violation(
            'TRADE_PAYMENT_STATE_MISMATCH',
            severity,
            `Trade ${trade.tradeId} is PENDING but a PaymentRequest exists`
              + ` with status ${payment.status} — payment created before trade was advanced`,
            { tradeId: trade.tradeId, paymentId: payment.paymentId },
            {
              tradeState:    trade.state,
              paymentStatus: payment.status,
              paymentMethod: payment.paymentMethod,
            },
            now,
          ),
        );
        continue;
      }

      // For all other states with a defined mapping, check the payment status.
      if (validStatuses && !validStatuses.has(payment.status)) {
        mismatchViolations.push(
          this._violation(
            'TRADE_PAYMENT_STATE_MISMATCH',
            'CRITICAL',
            `Trade ${trade.tradeId} is in state ${trade.state}`
              + ` but PaymentRequest ${payment.paymentId} has status ${payment.status}`
              + ` (expected: ${[...validStatuses].join(' | ')})`,
            { tradeId: trade.tradeId, paymentId: payment.paymentId },
            {
              tradeState:     trade.state,
              paymentStatus:  payment.status,
              paymentMethod:  payment.paymentMethod,
              expectedStatuses: [...validStatuses],
            },
            now,
          ),
        );
      }
    }

    return [
      this._summary('TRADE_PAYMENT_STATE_MISMATCH', mismatchTested, mismatchViolations),
      this._summary('MISSING_PAYMENT_FOR_TRADE',    missingTested,  missingViolations),
    ];
  }

  // ─── Check 3: Dangling reservations ───────────────────────────────────────

  /**
   * Detect ACTIVE wallet reservations whose associated trade is terminal.
   *
   * An ACTIVE reservation on a terminal trade is always a bug:
   *   - COMPLETED trade → reservation should be SETTLED.
   *   - CANCELLED / CANCELLED_EXPIRED → reservation should be RELEASED or EXPIRED.
   *
   * ACTIVE reservations on non-terminal trades (IN_ESCROW, WAITING_SELLER,
   * SUSPENDED, etc.) are expected and are not flagged.
   *
   * Unknown tradeIds (reservation references a trade not in `tradeStateMap`)
   * are also flagged as CRITICAL — an orphaned reservation with no matching
   * trade is equally anomalous.
   */
  private _checkDanglingReservations(
    reservations: ReadonlyArray<ReservationRecord>,
    tradeStateMap: ReadonlyMap<string, TradeState>,
  ): ConsistencyCheckSummary {
    const now = new Date().toISOString();
    const violations: ConsistencyViolation[] = [];
    let tested = 0;

    for (const res of reservations) {
      if (res.status !== ReservationStatus.ACTIVE) continue;

      // Only ACTIVE reservations are checked — terminal reservations are fine.
      tested++;

      const tradeState = tradeStateMap.get(res.tradeId);

      if (tradeState === undefined) {
        // ACTIVE reservation references an unknown tradeId — orphaned.
        violations.push(
          this._violation(
            'DANGLING_RESERVATION',
            'CRITICAL',
            `WalletReservation ${res.reservationId} is ACTIVE but its tradeId`
              + ` ${res.tradeId} does not correspond to any known trade`,
            {
              tradeId:       res.tradeId,
              walletId:      res.walletId,
              reservationId: res.reservationId,
            },
            {
              reservationStatus: res.status,
              amount:            res.amount,
              currency:          res.currency,
              reservedAt:        res.reservedAt.toISOString(),
            },
            now,
          ),
        );
        continue;
      }

      if (TERMINAL_TRADE_STATES.has(tradeState)) {
        violations.push(
          this._violation(
            'DANGLING_RESERVATION',
            'CRITICAL',
            `WalletReservation ${res.reservationId} is ACTIVE but trade`
              + ` ${res.tradeId} is in terminal state ${tradeState}`
              + ` — reservation should have been settled or released`,
            {
              tradeId:       res.tradeId,
              walletId:      res.walletId,
              reservationId: res.reservationId,
            },
            {
              tradeState:        tradeState,
              reservationStatus: res.status,
              amount:            res.amount,
              currency:          res.currency,
              reservedAt:        res.reservedAt.toISOString(),
            },
            now,
          ),
        );
      }
    }

    return this._summary('DANGLING_RESERVATION', tested, violations);
  }

  // ─── Checks 4 & 5: Ledger and reservation settlement consistency ───────────

  /**
   * Returns TWO summaries scoped to COMPLETED MILEAGE trades:
   *
   *   [0] MISSING_SETTLEMENT_LEDGER_ENTRY
   *       A COMPLETED MILEAGE trade has no RESERVATION_SETTLED ledger entry.
   *       This means the wallet accounting record was never written even though
   *       the trade reached COMPLETED — the seller was effectively never paid
   *       from the buyer's wallet ledger perspective.
   *
   *   [1] RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE
   *       A COMPLETED MILEAGE trade has a reservation record but its status is
   *       not SETTLED (it is RELEASED or EXPIRED). Funds were returned to the
   *       buyer despite the trade showing COMPLETED.
   *
   * Both checks are skipped entirely for EXTERNAL_PG trades (no wallet
   * reservation is created for those) and for non-COMPLETED trades.
   */
  private _checkLedgerConsistency(
    pairs:        ReadonlyArray<TradePaymentPair>,
    reservations: ReadonlyArray<ReservationRecord>,
    ledgerEntries: ReadonlyArray<LedgerSettlementRecord>,
  ): [ConsistencyCheckSummary, ConsistencyCheckSummary] {
    const now = new Date().toISOString();

    // Build lookup structures for efficient per-trade queries.
    const settlementEntryTradeIds = new Set(
      ledgerEntries
        .filter(e => e.type === LedgerEntryType.RESERVATION_SETTLED)
        .map(e => e.tradeId),
    );

    // Group reservations by tradeId for O(1) lookup.
    const reservationsByTradeId = new Map<string, ReservationRecord[]>();
    for (const res of reservations) {
      const list = reservationsByTradeId.get(res.tradeId) ?? [];
      list.push(res);
      reservationsByTradeId.set(res.tradeId, list);
    }

    const ledgerViolations:      ConsistencyViolation[] = [];
    const settlementViolations:  ConsistencyViolation[] = [];
    let ledgerTested     = 0;
    let settlementTested = 0;

    for (const { trade, payment } of pairs) {
      if (
        trade.state !== TradeState.COMPLETED ||
        payment?.paymentMethod !== PaymentMethod.MILEAGE
      ) {
        continue;
      }

      // ── Check 4: missing RESERVATION_SETTLED ledger entry ─────────────────
      ledgerTested++;
      if (!settlementEntryTradeIds.has(trade.tradeId)) {
        ledgerViolations.push(
          this._violation(
            'MISSING_SETTLEMENT_LEDGER_ENTRY',
            'CRITICAL',
            `Trade ${trade.tradeId} is COMPLETED via MILEAGE but has no`
              + ` RESERVATION_SETTLED ledger entry — wallet debit was not recorded`,
            { tradeId: trade.tradeId, paymentId: payment.paymentId },
            {
              tradeState:          trade.state,
              paymentMethod:       payment.paymentMethod,
              expectedLedgerType:  LedgerEntryType.RESERVATION_SETTLED,
            },
            now,
          ),
        );
      }

      // ── Check 5: reservation exists but is not SETTLED ────────────────────
      const tradeReservations = reservationsByTradeId.get(trade.tradeId) ?? [];

      for (const res of tradeReservations) {
        settlementTested++;

        if (res.status !== ReservationStatus.SETTLED) {
          const terminalNote =
            res.status === ReservationStatus.RELEASED
              ? 'funds were returned to buyer (RELEASED)'
              : res.status === ReservationStatus.EXPIRED
                ? 'funds returned via TTL expiry (EXPIRED)'
                : 'reservation is still ACTIVE (dangling)';

          settlementViolations.push(
            this._violation(
              'RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE',
              'CRITICAL',
              `Trade ${trade.tradeId} is COMPLETED via MILEAGE but reservation`
                + ` ${res.reservationId} has status ${res.status} — ${terminalNote}`,
              {
                tradeId:       trade.tradeId,
                walletId:      res.walletId,
                reservationId: res.reservationId,
                paymentId:     payment.paymentId,
              },
              {
                tradeState:        trade.state,
                reservationStatus: res.status,
                amount:            res.amount,
                currency:          res.currency,
                reservedAt:        res.reservedAt.toISOString(),
              },
              now,
            ),
          );
        }
      }
    }

    return [
      this._summary('MISSING_SETTLEMENT_LEDGER_ENTRY',               ledgerTested,     ledgerViolations),
      this._summary('RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE',    settlementTested, settlementViolations),
    ];
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  /**
   * Determine the overall diagnostic status from the rolled-up counts.
   *
   * CRITICAL beats DEGRADED beats HEALTHY — a single critical violation
   * raises the entire report to CRITICAL regardless of warning count.
   */
  private _deriveOverallStatus(
    criticalCount: number,
    warningCount:  number,
  ): DiagnosticStatus {
    if (criticalCount > 0) return 'CRITICAL';
    if (warningCount  > 0) return 'DEGRADED';
    return 'HEALTHY';
  }

  /** Construct a ConsistencyCheckSummary from raw inputs. */
  private _summary(
    checkId:    ConsistencyCheckId,
    tested:     number,
    violations: ConsistencyViolation[],
  ): ConsistencyCheckSummary {
    return {
      checkId,
      description:    CHECK_DESCRIPTIONS[checkId],
      testedCount:    tested,
      violationCount: violations.length,
      violations,
    };
  }

  /**
   * Construct a ConsistencyViolation.
   *
   * The `ids` parameter carries the optional identifier fields
   * (tradeId, paymentId, walletId, reservationId) — only the fields that are
   * relevant to the specific check type need to be provided.
   */
  private _violation(
    checkId:  ConsistencyCheckId,
    severity: ConsistencySeverity,
    message:  string,
    ids: {
      tradeId?:       string;
      paymentId?:     string;
      walletId?:      string;
      reservationId?: string;
    },
    details:    Record<string, unknown>,
    detectedAt: string,
  ): ConsistencyViolation {
    return {
      checkId,
      severity,
      message,
      tradeId:       ids.tradeId,
      paymentId:     ids.paymentId,
      walletId:      ids.walletId,
      reservationId: ids.reservationId,
      details,
      detectedAt,
    };
  }
}
