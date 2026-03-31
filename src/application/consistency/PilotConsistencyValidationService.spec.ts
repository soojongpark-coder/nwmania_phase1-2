/**
 * PilotConsistencyValidationService tests.
 *
 * All five consistency checks are exercised via a StubConsistencyQueryPort
 * that returns configurable in-memory datasets. No I/O occurs; no real
 * repositories are used.
 *
 * Test organisation mirrors the five checks:
 *   1. TRADE_PAYMENT_STATE_MISMATCH
 *   2. MISSING_PAYMENT_FOR_TRADE
 *   3. DANGLING_RESERVATION
 *   4. MISSING_SETTLEMENT_LEDGER_ENTRY
 *   5. RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE
 *   6. validate() — composite report shape, counts, and overallStatus
 */
import { PilotConsistencyValidationService } from './PilotConsistencyValidationService';
import {
  IPilotConsistencyQueryPort,
  TradePaymentPair,
  ReservationRecord,
  LedgerSettlementRecord,
  TradeRecord,
  PaymentRecord,
} from './ports/IPilotConsistencyQueryPort';
import { TradeState }        from '../../domains/trade/domain/enums/TradeState.enum';
import { PaymentStatus }     from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { PaymentMethod }     from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { ReservationStatus } from '../../domains/wallet/domain/enums/ReservationStatus.enum';
import { LedgerEntryType }   from '../../domains/wallet/domain/enums/LedgerEntryType.enum';

// ─── Stub query port ──────────────────────────────────────────────────────────

/**
 * Configurable in-memory stub for IPilotConsistencyQueryPort.
 *
 * Each array is public so individual tests can push data before calling
 * validate(). Arrays are reset between tests via beforeEach.
 */
class StubConsistencyQueryPort implements IPilotConsistencyQueryPort {
  pairs:        TradePaymentPair[]          = [];
  reservations: ReservationRecord[]         = [];
  ledgerEntries: LedgerSettlementRecord[]   = [];

  async findAllTradesWithPayments(): Promise<ReadonlyArray<TradePaymentPair>> {
    return this.pairs;
  }

  async findAllTradeReservations(): Promise<ReadonlyArray<ReservationRecord>> {
    return this.reservations;
  }

  async findSettlementLedgerEntriesByTradeIds(
    tradeIds: ReadonlyArray<string>,
  ): Promise<ReadonlyArray<LedgerSettlementRecord>> {
    return this.ledgerEntries.filter(e => tradeIds.includes(e.tradeId));
  }
}

// ─── Builder helpers ──────────────────────────────────────────────────────────

let idSeq = 0;
const uid = (prefix: string) => `${prefix}-${++idSeq}`;
const now = new Date('2026-01-01T00:00:00.000Z');

function makeTrade(state: TradeState, overrides: Partial<TradeRecord> = {}): TradeRecord {
  return {
    tradeId:   uid('trade'),
    buyerId:   uid('buyer'),
    sellerId:  uid('seller'),
    state,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makePayment(
  tradeId: string,
  status:  PaymentStatus,
  method:  PaymentMethod = PaymentMethod.MILEAGE,
  overrides: Partial<PaymentRecord> = {},
): PaymentRecord {
  return {
    paymentId:     uid('pay'),
    tradeId,
    paymentMethod: method,
    status,
    amount:        10_000,
    currency:      'KRW',
    updatedAt:     now,
    ...overrides,
  };
}

function makePair(
  tradeState: TradeState,
  paymentStatus?: PaymentStatus,
  method: PaymentMethod = PaymentMethod.MILEAGE,
): TradePaymentPair {
  const trade = makeTrade(tradeState);
  return {
    trade,
    payment: paymentStatus !== undefined
      ? makePayment(trade.tradeId, paymentStatus, method)
      : undefined,
  };
}

function makeReservation(
  tradeId: string,
  status:  ReservationStatus,
  walletId?: string,
): ReservationRecord {
  return {
    reservationId: uid('res'),
    walletId:      walletId ?? uid('wallet'),
    tradeId,
    status,
    amount:        10_000,
    currency:      'KRW',
    reservedAt:    now,
    settledAt:  status === ReservationStatus.SETTLED  ? now : undefined,
    releasedAt: status === ReservationStatus.RELEASED ? now : undefined,
    expiredAt:  status === ReservationStatus.EXPIRED  ? now : undefined,
  };
}

function makeLedgerSettlement(tradeId: string, walletId?: string): LedgerSettlementRecord {
  return {
    entryId:    uid('ledger'),
    walletId:   walletId ?? uid('wallet'),
    tradeId,
    type:       LedgerEntryType.RESERVATION_SETTLED,
    amount:     10_000,
    currency:   'KRW',
    recordedAt: now,
  };
}

// ─── Test suite ───────────────────────────────────────────────────────────────

describe('PilotConsistencyValidationService', () => {
  let stub:    StubConsistencyQueryPort;
  let service: PilotConsistencyValidationService;

  beforeEach(() => {
    idSeq = 0;
    stub    = new StubConsistencyQueryPort();
    service = new PilotConsistencyValidationService(stub);
  });

  // ── Convenience: run and extract a specific check ────────────────────────────

  async function runAndGet(checkId: string) {
    const report = await service.validate();
    const check  = report.checks.find(c => c.checkId === checkId);
    if (!check) throw new Error(`Check ${checkId} not found in report`);
    return check;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 1. TRADE_PAYMENT_STATE_MISMATCH
  // ─────────────────────────────────────────────────────────────────────────────

  describe('TRADE_PAYMENT_STATE_MISMATCH', () => {

    // ── Valid combinations ───────────────────────────────────────────────────

    it('no violation: IN_PAYMENT + PENDING', async () => {
      stub.pairs.push(makePair(TradeState.IN_PAYMENT, PaymentStatus.PENDING));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: IN_PAYMENT + PROCESSING', async () => {
      stub.pairs.push(makePair(TradeState.IN_PAYMENT, PaymentStatus.PROCESSING));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: PAYMENT_FAILED + FAILED', async () => {
      stub.pairs.push(makePair(TradeState.PAYMENT_FAILED, PaymentStatus.FAILED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: IN_ESCROW + SUCCEEDED', async () => {
      stub.pairs.push(makePair(TradeState.IN_ESCROW, PaymentStatus.SUCCEEDED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: WAITING_SELLER + SUCCEEDED', async () => {
      stub.pairs.push(makePair(TradeState.WAITING_SELLER, PaymentStatus.SUCCEEDED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: COMPLETED + SUCCEEDED', async () => {
      stub.pairs.push(makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.EXTERNAL_PG));
      stub.ledgerEntries.push(makeLedgerSettlement(stub.pairs[0].trade.tradeId));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: DISPUTED + SUCCEEDED', async () => {
      stub.pairs.push(makePair(TradeState.DISPUTED, PaymentStatus.SUCCEEDED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: CANCELLED + any payment status (SUCCEEDED — cancelled after escrow)', async () => {
      stub.pairs.push(makePair(TradeState.CANCELLED, PaymentStatus.SUCCEEDED));
      stub.pairs.push(makePair(TradeState.CANCELLED, PaymentStatus.FAILED));
      stub.pairs.push(makePair(TradeState.CANCELLED, PaymentStatus.CANCELLED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: CANCELLED_EXPIRED + any payment status', async () => {
      stub.pairs.push(makePair(TradeState.CANCELLED_EXPIRED, PaymentStatus.PENDING));
      stub.pairs.push(makePair(TradeState.CANCELLED_EXPIRED, PaymentStatus.CANCELLED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: CANCELLED trade with no payment', async () => {
      stub.pairs.push(makePair(TradeState.CANCELLED, undefined));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(0);
    });

    // ── CRITICAL violations ──────────────────────────────────────────────────

    it('CRITICAL: IN_PAYMENT + SUCCEEDED (should have moved to IN_ESCROW)', async () => {
      stub.pairs.push(makePair(TradeState.IN_PAYMENT, PaymentStatus.SUCCEEDED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(1);
      expect(check.violations[0].severity).toBe('CRITICAL');
      expect(check.violations[0].details).toMatchObject({
        tradeState: TradeState.IN_PAYMENT,
        paymentStatus: PaymentStatus.SUCCEEDED,
      });
    });

    it('CRITICAL: IN_PAYMENT + FAILED (should have moved to PAYMENT_FAILED)', async () => {
      stub.pairs.push(makePair(TradeState.IN_PAYMENT, PaymentStatus.FAILED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: IN_PAYMENT + CANCELLED', async () => {
      stub.pairs.push(makePair(TradeState.IN_PAYMENT, PaymentStatus.CANCELLED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: PAYMENT_FAILED + PENDING', async () => {
      stub.pairs.push(makePair(TradeState.PAYMENT_FAILED, PaymentStatus.PENDING));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: PAYMENT_FAILED + SUCCEEDED', async () => {
      stub.pairs.push(makePair(TradeState.PAYMENT_FAILED, PaymentStatus.SUCCEEDED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: PAYMENT_FAILED + PROCESSING', async () => {
      stub.pairs.push(makePair(TradeState.PAYMENT_FAILED, PaymentStatus.PROCESSING));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: IN_ESCROW + PENDING (funds not held)', async () => {
      stub.pairs.push(makePair(TradeState.IN_ESCROW, PaymentStatus.PENDING));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: IN_ESCROW + FAILED', async () => {
      stub.pairs.push(makePair(TradeState.IN_ESCROW, PaymentStatus.FAILED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: IN_ESCROW + CANCELLED', async () => {
      stub.pairs.push(makePair(TradeState.IN_ESCROW, PaymentStatus.CANCELLED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: COMPLETED + PENDING', async () => {
      stub.pairs.push(makePair(TradeState.COMPLETED, PaymentStatus.PENDING, PaymentMethod.EXTERNAL_PG));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: COMPLETED + FAILED', async () => {
      stub.pairs.push(makePair(TradeState.COMPLETED, PaymentStatus.FAILED, PaymentMethod.EXTERNAL_PG));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: DISPUTED + PENDING', async () => {
      stub.pairs.push(makePair(TradeState.DISPUTED, PaymentStatus.PENDING));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    // ── PENDING trade with unexpected payment ────────────────────────────────

    it('WARNING: PENDING trade with PENDING payment (unexpected but non-critical)', async () => {
      stub.pairs.push(makePair(TradeState.PENDING, PaymentStatus.PENDING));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(1);
      expect(check.violations[0].severity).toBe('WARNING');
    });

    it('CRITICAL: PENDING trade with SUCCEEDED payment', async () => {
      stub.pairs.push(makePair(TradeState.PENDING, PaymentStatus.SUCCEEDED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: PENDING trade with PROCESSING payment', async () => {
      stub.pairs.push(makePair(TradeState.PENDING, PaymentStatus.PROCESSING));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('no violation: PENDING trade with no payment', async () => {
      stub.pairs.push(makePair(TradeState.PENDING, undefined));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(0);
    });

    // ── SUSPENDED trades are skipped by default ──────────────────────────────

    it('SUSPENDED trade is skipped when skipSuspendedTrades = true (default)', async () => {
      stub.pairs.push(makePair(TradeState.SUSPENDED, PaymentStatus.PENDING));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(0);
      expect(check.testedCount).toBe(0);
    });

    it('SUSPENDED trade is checked when skipSuspendedTrades = false', async () => {
      service = new PilotConsistencyValidationService(stub, undefined, { skipSuspendedTrades: false });
      // SUSPENDED + CANCELLED is not in the valid statuses map → CRITICAL
      stub.pairs.push(makePair(TradeState.SUSPENDED, PaymentStatus.CANCELLED));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      // SUSPENDED has no entry in VALID_PAYMENT_STATUSES → validStatuses is undefined → no mismatch check
      // The PENDING trade path is: validStatuses undefined → nothing fired for SUSPENDED
      // Actually SUSPENDED is not in VALID_PAYMENT_STATUSES map, and it's not PENDING/CANCELLED/CANCELLED_EXPIRED
      // → mismatchTested++ but validStatuses is undefined → no violation
      expect(check.testedCount).toBe(1);
      expect(check.violationCount).toBe(0);
    });

    // ── Violation fields ─────────────────────────────────────────────────────

    it('violation carries tradeId and paymentId', async () => {
      const pair = makePair(TradeState.IN_ESCROW, PaymentStatus.PENDING);
      stub.pairs.push(pair);
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violations[0].tradeId).toBe(pair.trade.tradeId);
      expect(check.violations[0].paymentId).toBe(pair.payment!.paymentId);
    });

    it('violation details include expectedStatuses', async () => {
      stub.pairs.push(makePair(TradeState.IN_ESCROW, PaymentStatus.PENDING));
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(Array.isArray(check.violations[0].details.expectedStatuses)).toBe(true);
      expect(check.violations[0].details.expectedStatuses).toContain(PaymentStatus.SUCCEEDED);
    });

    it('multiple mismatches reported independently', async () => {
      stub.pairs.push(
        makePair(TradeState.IN_ESCROW,  PaymentStatus.PENDING),
        makePair(TradeState.COMPLETED,  PaymentStatus.FAILED, PaymentMethod.EXTERNAL_PG),
        makePair(TradeState.IN_ESCROW,  PaymentStatus.SUCCEEDED), // valid
      );
      const check = await runAndGet('TRADE_PAYMENT_STATE_MISMATCH');
      expect(check.violationCount).toBe(2);
      expect(check.testedCount).toBe(3);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 2. MISSING_PAYMENT_FOR_TRADE
  // ─────────────────────────────────────────────────────────────────────────────

  describe('MISSING_PAYMENT_FOR_TRADE', () => {

    const STATES_REQUIRING_PAYMENT = [
      TradeState.IN_PAYMENT,
      TradeState.PAYMENT_FAILED,
      TradeState.IN_ESCROW,
      TradeState.WAITING_SELLER,
      TradeState.COMPLETED,
      TradeState.DISPUTED,
    ];

    it.each(STATES_REQUIRING_PAYMENT)(
      'CRITICAL: %s trade with no payment',
      async (state) => {
        stub.pairs.push({ trade: makeTrade(state), payment: undefined });
        const check = await runAndGet('MISSING_PAYMENT_FOR_TRADE');
        expect(check.violationCount).toBe(1);
        expect(check.violations[0].severity).toBe('CRITICAL');
        expect(check.violations[0].details.tradeState).toBe(state);
      },
    );

    it('no violation: PENDING trade with no payment', async () => {
      stub.pairs.push({ trade: makeTrade(TradeState.PENDING), payment: undefined });
      const check = await runAndGet('MISSING_PAYMENT_FOR_TRADE');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: CANCELLED trade with no payment', async () => {
      stub.pairs.push({ trade: makeTrade(TradeState.CANCELLED), payment: undefined });
      const check = await runAndGet('MISSING_PAYMENT_FOR_TRADE');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: CANCELLED_EXPIRED trade with no payment', async () => {
      stub.pairs.push({ trade: makeTrade(TradeState.CANCELLED_EXPIRED), payment: undefined });
      const check = await runAndGet('MISSING_PAYMENT_FOR_TRADE');
      expect(check.violationCount).toBe(0);
    });

    it('no violation when required payment is present', async () => {
      stub.pairs.push(makePair(TradeState.IN_PAYMENT, PaymentStatus.PENDING));
      const check = await runAndGet('MISSING_PAYMENT_FOR_TRADE');
      expect(check.violationCount).toBe(0);
    });

    it('missing payment violation carries the tradeId in both root and details', async () => {
      const trade = makeTrade(TradeState.IN_ESCROW);
      stub.pairs.push({ trade, payment: undefined });
      const check = await runAndGet('MISSING_PAYMENT_FOR_TRADE');
      expect(check.violations[0].tradeId).toBe(trade.tradeId);
      expect(check.violations[0].details.tradeState).toBe(TradeState.IN_ESCROW);
    });

    it('counts multiple missing-payment trades independently', async () => {
      stub.pairs.push(
        { trade: makeTrade(TradeState.IN_PAYMENT),     payment: undefined },
        { trade: makeTrade(TradeState.IN_ESCROW),      payment: undefined },
        makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.EXTERNAL_PG),
      );
      const check = await runAndGet('MISSING_PAYMENT_FOR_TRADE');
      expect(check.violationCount).toBe(2);
      expect(check.testedCount).toBe(3);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 3. DANGLING_RESERVATION
  // ─────────────────────────────────────────────────────────────────────────────

  describe('DANGLING_RESERVATION', () => {

    it('no violations when no reservations exist', async () => {
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.violationCount).toBe(0);
      expect(check.testedCount).toBe(0);
    });

    it('no violation: ACTIVE reservation on IN_ESCROW trade (expected)', async () => {
      const pair = makePair(TradeState.IN_ESCROW, PaymentStatus.SUCCEEDED);
      stub.pairs.push(pair);
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.ACTIVE));
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: ACTIVE reservation on WAITING_SELLER trade', async () => {
      const pair = makePair(TradeState.WAITING_SELLER, PaymentStatus.SUCCEEDED);
      stub.pairs.push(pair);
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.ACTIVE));
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: ACTIVE reservation on SUSPENDED trade', async () => {
      const pair = makePair(TradeState.SUSPENDED, PaymentStatus.SUCCEEDED);
      stub.pairs.push(pair);
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.ACTIVE));
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: SETTLED reservation on COMPLETED trade', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.EXTERNAL_PG);
      stub.pairs.push(pair);
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.SETTLED));
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: RELEASED reservation on CANCELLED trade', async () => {
      const pair = makePair(TradeState.CANCELLED, PaymentStatus.CANCELLED);
      stub.pairs.push(pair);
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.RELEASED));
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.violationCount).toBe(0);
    });

    it('no violation: EXPIRED reservation on CANCELLED_EXPIRED trade', async () => {
      const pair = makePair(TradeState.CANCELLED_EXPIRED, PaymentStatus.CANCELLED);
      stub.pairs.push(pair);
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.EXPIRED));
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.violationCount).toBe(0);
    });

    it('CRITICAL: ACTIVE reservation on COMPLETED trade', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.EXTERNAL_PG);
      stub.pairs.push(pair);
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.ACTIVE));
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.violationCount).toBe(1);
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: ACTIVE reservation on CANCELLED trade', async () => {
      const pair = makePair(TradeState.CANCELLED, PaymentStatus.CANCELLED);
      stub.pairs.push(pair);
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.ACTIVE));
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.violationCount).toBe(1);
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: ACTIVE reservation on CANCELLED_EXPIRED trade', async () => {
      const pair = makePair(TradeState.CANCELLED_EXPIRED, PaymentStatus.PENDING);
      stub.pairs.push(pair);
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.ACTIVE));
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.violationCount).toBe(1);
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('CRITICAL: ACTIVE reservation for unknown tradeId (orphaned reservation)', async () => {
      // No matching trade in stub.pairs → tradeStateMap won't contain this tradeId.
      stub.reservations.push(makeReservation('ghost-trade-id', ReservationStatus.ACTIVE));
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.violationCount).toBe(1);
      expect(check.violations[0].severity).toBe('CRITICAL');
      expect(check.violations[0].tradeId).toBe('ghost-trade-id');
    });

    it('violation carries reservationId, walletId, and tradeId', async () => {
      const pair = makePair(TradeState.CANCELLED, PaymentStatus.CANCELLED);
      stub.pairs.push(pair);
      const walletId = uid('wallet');
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.ACTIVE, walletId));
      const check = await runAndGet('DANGLING_RESERVATION');
      const v = check.violations[0];
      expect(v.tradeId).toBe(pair.trade.tradeId);
      expect(v.walletId).toBe(walletId);
      expect(v.reservationId).toBeTruthy();
    });

    it('terminal non-ACTIVE reservations are not counted in testedCount', async () => {
      const pair = makePair(TradeState.CANCELLED, PaymentStatus.CANCELLED);
      stub.pairs.push(pair);
      // Only SETTLED reservations → none are ACTIVE → testedCount = 0
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.SETTLED));
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.RELEASED));
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.testedCount).toBe(0);
      expect(check.violationCount).toBe(0);
    });

    it('counts multiple dangling reservations independently', async () => {
      const t1 = makeTrade(TradeState.CANCELLED);
      const t2 = makeTrade(TradeState.COMPLETED);
      stub.pairs.push({ trade: t1 }, { trade: t2 });
      stub.reservations.push(
        makeReservation(t1.tradeId, ReservationStatus.ACTIVE),
        makeReservation(t2.tradeId, ReservationStatus.ACTIVE),
        makeReservation(t1.tradeId, ReservationStatus.RELEASED), // not ACTIVE — ignored
      );
      const check = await runAndGet('DANGLING_RESERVATION');
      expect(check.violationCount).toBe(2);
      expect(check.testedCount).toBe(2);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 4. MISSING_SETTLEMENT_LEDGER_ENTRY
  // ─────────────────────────────────────────────────────────────────────────────

  describe('MISSING_SETTLEMENT_LEDGER_ENTRY', () => {

    it('no violations when no COMPLETED MILEAGE trades exist', async () => {
      stub.pairs.push(
        makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.EXTERNAL_PG),
        makePair(TradeState.IN_ESCROW, PaymentStatus.SUCCEEDED),
      );
      const check = await runAndGet('MISSING_SETTLEMENT_LEDGER_ENTRY');
      expect(check.violationCount).toBe(0);
      expect(check.testedCount).toBe(0);
    });

    it('no violation: COMPLETED MILEAGE trade with a RESERVATION_SETTLED entry', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE);
      stub.pairs.push(pair);
      stub.ledgerEntries.push(makeLedgerSettlement(pair.trade.tradeId));
      // Must also add a SETTLED reservation to avoid RESERVATION_NOT_SETTLED violation
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.SETTLED));
      const check = await runAndGet('MISSING_SETTLEMENT_LEDGER_ENTRY');
      expect(check.violationCount).toBe(0);
    });

    it('CRITICAL: COMPLETED MILEAGE trade with no ledger entry', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE);
      stub.pairs.push(pair);
      // No ledger entry for this trade
      const check = await runAndGet('MISSING_SETTLEMENT_LEDGER_ENTRY');
      expect(check.violationCount).toBe(1);
      expect(check.violations[0].severity).toBe('CRITICAL');
      expect(check.violations[0].tradeId).toBe(pair.trade.tradeId);
      expect(check.violations[0].paymentId).toBe(pair.payment!.paymentId);
    });

    it('CRITICAL: only the COMPLETED MILEAGE trade is flagged, not EXTERNAL_PG trade on same run', async () => {
      const mileagePair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE);
      const extPgPair   = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.EXTERNAL_PG);
      stub.pairs.push(mileagePair, extPgPair);
      // Ledger entry exists for EXTERNAL_PG trade but not for MILEAGE trade
      stub.ledgerEntries.push(makeLedgerSettlement(extPgPair.trade.tradeId));
      const check = await runAndGet('MISSING_SETTLEMENT_LEDGER_ENTRY');
      expect(check.violationCount).toBe(1);
      expect(check.violations[0].tradeId).toBe(mileagePair.trade.tradeId);
      expect(check.testedCount).toBe(1); // only MILEAGE trade is tested
    });

    it('ledger entry for wrong trade does not satisfy the check', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE);
      stub.pairs.push(pair);
      // Ledger entry belongs to a different trade
      stub.ledgerEntries.push(makeLedgerSettlement('other-trade-id'));
      const check = await runAndGet('MISSING_SETTLEMENT_LEDGER_ENTRY');
      expect(check.violationCount).toBe(1);
    });

    it('violation details include expectedLedgerType', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE);
      stub.pairs.push(pair);
      const check = await runAndGet('MISSING_SETTLEMENT_LEDGER_ENTRY');
      expect(check.violations[0].details.expectedLedgerType).toBe(LedgerEntryType.RESERVATION_SETTLED);
      expect(check.violations[0].details.paymentMethod).toBe(PaymentMethod.MILEAGE);
    });

    it('testedCount equals number of COMPLETED MILEAGE trades', async () => {
      stub.pairs.push(
        makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE),
        makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE),
        makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.EXTERNAL_PG),
      );
      const check = await runAndGet('MISSING_SETTLEMENT_LEDGER_ENTRY');
      expect(check.testedCount).toBe(2);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 5. RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE
  // ─────────────────────────────────────────────────────────────────────────────

  describe('RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE', () => {

    it('no violations when no COMPLETED MILEAGE trades have reservations', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE);
      stub.pairs.push(pair);
      stub.ledgerEntries.push(makeLedgerSettlement(pair.trade.tradeId));
      // No reservation record exists → testedCount = 0
      const check = await runAndGet('RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE');
      expect(check.violationCount).toBe(0);
      expect(check.testedCount).toBe(0);
    });

    it('no violation: COMPLETED MILEAGE trade with SETTLED reservation', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE);
      stub.pairs.push(pair);
      stub.ledgerEntries.push(makeLedgerSettlement(pair.trade.tradeId));
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.SETTLED));
      const check = await runAndGet('RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE');
      expect(check.violationCount).toBe(0);
      expect(check.testedCount).toBe(1);
    });

    it('CRITICAL: COMPLETED MILEAGE trade with RELEASED reservation (funds returned)', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE);
      stub.pairs.push(pair);
      stub.ledgerEntries.push(makeLedgerSettlement(pair.trade.tradeId));
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.RELEASED));
      const check = await runAndGet('RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE');
      expect(check.violationCount).toBe(1);
      expect(check.violations[0].severity).toBe('CRITICAL');
      expect(check.violations[0].details.reservationStatus).toBe(ReservationStatus.RELEASED);
    });

    it('CRITICAL: COMPLETED MILEAGE trade with EXPIRED reservation', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE);
      stub.pairs.push(pair);
      stub.ledgerEntries.push(makeLedgerSettlement(pair.trade.tradeId));
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.EXPIRED));
      const check = await runAndGet('RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE');
      expect(check.violations[0].severity).toBe('CRITICAL');
      expect(check.violations[0].details.reservationStatus).toBe(ReservationStatus.EXPIRED);
    });

    it('CRITICAL: COMPLETED MILEAGE trade with ACTIVE reservation (also dangling)', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE);
      stub.pairs.push(pair);
      stub.ledgerEntries.push(makeLedgerSettlement(pair.trade.tradeId));
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.ACTIVE));
      const check = await runAndGet('RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE');
      expect(check.violations[0].severity).toBe('CRITICAL');
    });

    it('violation carries reservationId, walletId, tradeId, paymentId', async () => {
      const pair    = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE);
      const walletId = uid('wallet');
      stub.pairs.push(pair);
      stub.ledgerEntries.push(makeLedgerSettlement(pair.trade.tradeId, walletId));
      const res = makeReservation(pair.trade.tradeId, ReservationStatus.RELEASED, walletId);
      stub.reservations.push(res);
      const check = await runAndGet('RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE');
      const v = check.violations[0];
      expect(v.tradeId).toBe(pair.trade.tradeId);
      expect(v.paymentId).toBe(pair.payment!.paymentId);
      expect(v.walletId).toBe(walletId);
      expect(v.reservationId).toBe(res.reservationId);
    });

    it('EXTERNAL_PG completed trades are not tested', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.EXTERNAL_PG);
      stub.pairs.push(pair);
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.RELEASED));
      const check = await runAndGet('RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE');
      expect(check.testedCount).toBe(0);
      expect(check.violationCount).toBe(0);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 6. validate() — composite report
  // ─────────────────────────────────────────────────────────────────────────────

  describe('validate() — composite report', () => {

    it('returns HEALTHY with zero violations when all data is clean', async () => {
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.SUCCEEDED, PaymentMethod.MILEAGE);
      stub.pairs.push(pair);
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.SETTLED));
      stub.ledgerEntries.push(makeLedgerSettlement(pair.trade.tradeId));
      const report = await service.validate();
      expect(report.overallStatus).toBe('HEALTHY');
      expect(report.violationCount).toBe(0);
      expect(report.criticalCount).toBe(0);
      expect(report.warningCount).toBe(0);
    });

    it('returns HEALTHY with no data at all', async () => {
      const report = await service.validate();
      expect(report.overallStatus).toBe('HEALTHY');
    });

    it('returns DEGRADED when only WARNING violations exist', async () => {
      // PENDING trade with PENDING payment → WARNING
      stub.pairs.push(makePair(TradeState.PENDING, PaymentStatus.PENDING));
      const report = await service.validate();
      expect(report.overallStatus).toBe('DEGRADED');
      expect(report.criticalCount).toBe(0);
      expect(report.warningCount).toBeGreaterThan(0);
    });

    it('returns CRITICAL when any CRITICAL violation exists', async () => {
      stub.pairs.push(makePair(TradeState.IN_ESCROW, PaymentStatus.PENDING));
      const report = await service.validate();
      expect(report.overallStatus).toBe('CRITICAL');
      expect(report.criticalCount).toBeGreaterThan(0);
    });

    it('CRITICAL beats DEGRADED — CRITICAL status even with warnings present', async () => {
      stub.pairs.push(
        makePair(TradeState.IN_ESCROW, PaymentStatus.PENDING),  // CRITICAL
        makePair(TradeState.PENDING,   PaymentStatus.PENDING),  // WARNING
      );
      const report = await service.validate();
      expect(report.overallStatus).toBe('CRITICAL');
      expect(report.criticalCount).toBeGreaterThan(0);
      expect(report.warningCount).toBeGreaterThan(0);
    });

    it('report contains exactly five checks in stable order', async () => {
      const report = await service.validate();
      const ids = report.checks.map(c => c.checkId);
      expect(ids).toEqual([
        'TRADE_PAYMENT_STATE_MISMATCH',
        'MISSING_PAYMENT_FOR_TRADE',
        'DANGLING_RESERVATION',
        'MISSING_SETTLEMENT_LEDGER_ENTRY',
        'RESERVATION_NOT_SETTLED_ON_COMPLETED_TRADE',
      ]);
    });

    it('generatedAt is a valid ISO 8601 string', async () => {
      const report = await service.validate();
      expect(() => new Date(report.generatedAt)).not.toThrow();
      expect(new Date(report.generatedAt).toISOString()).toBe(report.generatedAt);
    });

    it('violationCount equals criticalCount + warningCount', async () => {
      stub.pairs.push(
        makePair(TradeState.IN_ESCROW, PaymentStatus.PENDING),   // CRITICAL
        makePair(TradeState.PENDING,   PaymentStatus.PENDING),   // WARNING
      );
      const report = await service.validate();
      expect(report.violationCount).toBe(report.criticalCount + report.warningCount);
    });

    it('totalChecked is the sum of testedCounts across all checks', async () => {
      stub.pairs.push(makePair(TradeState.IN_PAYMENT, PaymentStatus.PENDING));
      stub.reservations.push(makeReservation(stub.pairs[0].trade.tradeId, ReservationStatus.ACTIVE));
      const report = await service.validate();
      const sumFromChecks = report.checks.reduce((s, c) => s + c.testedCount, 0);
      expect(report.totalChecked).toBe(sumFromChecks);
    });

    it('check descriptions are non-empty strings', async () => {
      const report = await service.validate();
      for (const check of report.checks) {
        expect(typeof check.description).toBe('string');
        expect(check.description.length).toBeGreaterThan(0);
      }
    });

    it('each violation has a valid ISO 8601 detectedAt timestamp', async () => {
      stub.pairs.push(makePair(TradeState.IN_ESCROW, PaymentStatus.PENDING));
      const report = await service.validate();
      const allViolations = report.checks.flatMap(c => c.violations);
      for (const v of allViolations) {
        expect(new Date(v.detectedAt).toISOString()).toBe(v.detectedAt);
      }
    });

    it('cross-check: dangling reservation AND state-mismatch are both reported for same trade', async () => {
      // A COMPLETED trade with PENDING payment AND an ACTIVE reservation is a
      // double violation: mismatch (COMPLETED+PENDING) + dangling (ACTIVE on terminal).
      const pair = makePair(TradeState.COMPLETED, PaymentStatus.PENDING, PaymentMethod.MILEAGE);
      stub.pairs.push(pair);
      stub.reservations.push(makeReservation(pair.trade.tradeId, ReservationStatus.ACTIVE));

      const report = await service.validate();
      const mismatchCheck  = report.checks.find(c => c.checkId === 'TRADE_PAYMENT_STATE_MISMATCH')!;
      const danglingCheck  = report.checks.find(c => c.checkId === 'DANGLING_RESERVATION')!;
      const missingLedger  = report.checks.find(c => c.checkId === 'MISSING_SETTLEMENT_LEDGER_ENTRY')!;

      expect(mismatchCheck.violationCount).toBeGreaterThan(0);
      expect(danglingCheck.violationCount).toBeGreaterThan(0);
      expect(missingLedger.violationCount).toBeGreaterThan(0);
      expect(report.criticalCount).toBeGreaterThanOrEqual(3);
    });
  });
});
