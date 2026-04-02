/**
 * AdminTradeReadService — unit tests.
 *
 * ─── Test doubles ─────────────────────────────────────────────────────────────
 *
 *   ITradeRepository             → InMemoryTradeRepository
 *   ITradeStateHistoryRepository → InMemoryTradeStateHistoryRepository
 *   IPaymentRequestRepository    → jest-mocked (avoids constructing PaymentRequest)
 *   ILogger                      → jest-mocked child logger
 *
 * ─── Coverage catalogue ───────────────────────────────────────────────────────
 *
 *   getTradeById          — happy path, not-found, DTO field correctness, logging
 *   getTradeStateHistory  — happy path (with / without entries), not-found, ordering
 *   getTradeTimestamps    — happy path (with / without expiresAt), not-found
 *   getLinkedPaymentId    — payment present, payment absent, not-found
 */

import { jest } from '@jest/globals';
import { AdminTradeReadService }              from './AdminTradeReadService';
import { InMemoryTradeRepository }            from '../../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryTradeStateHistoryRepository } from '../../../domains/trade/infrastructure/persistence/InMemoryTradeStateHistoryRepository';
import { IPaymentRequestRepository }          from '../../../domains/payment/domain/repository/IPaymentRequestRepository';
import { ILogger }                            from '../../../infrastructure/logging/Logger';
import { Trade }                              from '../../../domains/trade/domain/entities/Trade.entity';
import { TradeState }                         from '../../../domains/trade/domain/enums/TradeState.enum';
import { TradeType }                          from '../../../domains/trade/domain/enums/TradeType.enum';
import { TradeStateHistoryEntry }             from '../../../domains/trade/domain/repository/TradeStateHistoryEntry';
import { NotFoundException }                  from '../../../shared/domain/exceptions/ApplicationException';

// ─── Constants ────────────────────────────────────────────────────────────────

const UNKNOWN_TRADE_ID = '00000000-0000-4000-8000-000000000000';
const CORR             = 'corr-test';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Create a new Trade aggregate with sensible defaults. */
function makeTrade(overrides: Partial<{
  buyerId:   string;
  sellerId:  string;
  type:      TradeType;
  expiresAt: Date;
}> = {}): Trade {
  return Trade.create({
    buyerId:       overrides.buyerId   ?? 'usr_buyer',
    sellerId:      overrides.sellerId  ?? 'usr_seller',
    type:          overrides.type      ?? TradeType.ITEM_FOR_CASH,
    correlationId: CORR,
    expiresAt:     overrides.expiresAt,
  });
}

/**
 * Build a minimal history entry without requiring a real PaymentRequest or
 * a full domain event pipeline.
 */
function makeHistoryEntry(overrides: Partial<TradeStateHistoryEntry> & {
  tradeId: string;
}): TradeStateHistoryEntry {
  return {
    id:             overrides.id             ?? `entry-${Math.random()}`,
    tradeId:        overrides.tradeId,
    fromState:      overrides.fromState      ?? null,
    toState:        overrides.toState        ?? TradeState.PENDING,
    transitionedAt: overrides.transitionedAt ?? new Date(),
    correlationId:  overrides.correlationId  ?? CORR,
    triggeredBy:    overrides.triggeredBy    ?? 'system',
    reason:         overrides.reason,
  };
}

/**
 * Minimal stub for a PaymentRequest that satisfies the service's read path.
 * Only `id.value` and `status` are needed by AdminTradeReadService.
 */
function makePaymentStub(paymentId: string, status: string) {
  return {
    id:     { value: paymentId },
    status: status as unknown as never,
  };
}

/**
 * Create a jest-mocked IPaymentRequestRepository.
 *
 * @param payment  When provided, `findByTradeId` resolves with this value.
 *                 When omitted, `findByTradeId` resolves with `undefined`.
 */
function makePaymentRepo(
  payment?: ReturnType<typeof makePaymentStub>,
): any {
  return {
    findById:            jest.fn<any>().mockResolvedValue(undefined),
    findByTradeId:       jest.fn<any>().mockResolvedValue(payment ?? undefined),
    findByPayerId:       jest.fn<any>().mockResolvedValue([]),
    findByStatus:        jest.fn<any>().mockResolvedValue([]),
    findByIdempotencyKey: jest.fn<any>().mockResolvedValue(undefined),
    existsById:          jest.fn<any>().mockResolvedValue(false),
    existsByTradeId:     jest.fn<any>().mockResolvedValue(false),
    save:                jest.fn<any>().mockResolvedValue(undefined),
  };
}

/**
 * Create a jest-mocked ILogger whose `child()` returns itself.
 * This lets the service call `_logger.child(...)` and then call methods on the
 * returned child — all calls are captured by the same mock.
 */
function makeLogger(): jest.Mocked<ILogger> {
  const log: jest.Mocked<ILogger> = {
    trace: jest.fn(),
    debug: jest.fn(),
    info:  jest.fn(),
    warn:  jest.fn(),
    error: jest.fn(),
    fatal: jest.fn(),
    child: jest.fn(),
  };
  // child() returns the same mock so we can assert on debug/info/warn calls.
  log.child.mockReturnValue(log);
  return log;
}

// ─── Module-level variables ───────────────────────────────────────────────────

let tradeRepo:   InMemoryTradeRepository;
let historyRepo: InMemoryTradeStateHistoryRepository;
let paymentRepo: jest.Mocked<IPaymentRequestRepository>;
let logger:      jest.Mocked<ILogger>;
let service:     AdminTradeReadService;

function buildService(paymentStub?: ReturnType<typeof makePaymentStub>): AdminTradeReadService {
  paymentRepo = makePaymentRepo(paymentStub);
  return new AdminTradeReadService(tradeRepo, historyRepo, paymentRepo, logger);
}

beforeEach(() => {
  tradeRepo   = new InMemoryTradeRepository();
  historyRepo = new InMemoryTradeStateHistoryRepository();
  logger      = makeLogger();
  service     = buildService();
});

// ═════════════════════════════════════════════════════════════════════════════
// getTradeById
// ═════════════════════════════════════════════════════════════════════════════

describe('getTradeById', () => {
  // ─── Happy path ─────────────────────────────────────────────────────────────

  describe('happy path', () => {
    it('returns a success result for an existing trade', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getTradeById(trade.id.value);

      expect(result.isSuccess).toBe(true);
    });

    it('returns the correct tradeId', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getTradeById(trade.id.value);

      expect(result.value.tradeId).toBe(trade.id.value);
    });

    it('returns the correct buyerId and sellerId', async () => {
      const trade = makeTrade({ buyerId: 'usr_A', sellerId: 'usr_B' });
      await tradeRepo.save(trade);

      const result = await service.getTradeById(trade.id.value);

      expect(result.value.buyerId).toBe('usr_A');
      expect(result.value.sellerId).toBe('usr_B');
    });

    it('returns the correct tradeType', async () => {
      const trade = makeTrade({ type: TradeType.ITEM_FOR_ITEM });
      await tradeRepo.save(trade);

      const result = await service.getTradeById(trade.id.value);

      expect(result.value.tradeType).toBe(TradeType.ITEM_FOR_ITEM);
    });

    it('returns PENDING state and isTerminal=false for a fresh trade', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getTradeById(trade.id.value);

      expect(result.value.state).toBe(TradeState.PENDING);
      expect(result.value.isTerminal).toBe(false);
    });

    it('returns isTerminal=true for a COMPLETED trade', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const t1 = await tradeRepo.findById(trade.id);
      t1!.initiatePayment(CORR);
      await tradeRepo.save(t1!);

      const t2 = await tradeRepo.findById(trade.id);
      t2!.enterEscrow(CORR);
      await tradeRepo.save(t2!);

      const t3 = await tradeRepo.findById(trade.id);
      t3!.confirmDelivery(CORR);
      await tradeRepo.save(t3!);

      const result = await service.getTradeById(trade.id.value);

      expect(result.value.state).toBe(TradeState.COMPLETED);
      expect(result.value.isTerminal).toBe(true);
    });

    it('returns isTerminal=true for a CANCELLED trade', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const loaded = await tradeRepo.findById(trade.id);
      loaded!.cancel('test', CORR);
      await tradeRepo.save(loaded!);

      const result = await service.getTradeById(trade.id.value);

      expect(result.value.state).toBe(TradeState.CANCELLED);
      expect(result.value.isTerminal).toBe(true);
    });

    it('returns createdAt and updatedAt as valid ISO 8601 strings', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getTradeById(trade.id.value);

      expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      expect(result.value.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      expect(() => new Date(result.value.createdAt)).not.toThrow();
      expect(() => new Date(result.value.updatedAt)).not.toThrow();
    });

    it('returns expiresAt as an ISO string when configured', async () => {
      const expiry = new Date('2030-12-31T23:59:59.000Z');
      const trade  = makeTrade({ expiresAt: expiry });
      await tradeRepo.save(trade);

      const result = await service.getTradeById(trade.id.value);

      expect(result.value.expiresAt).toBe(expiry.toISOString());
    });

    it('returns expiresAt as null when not configured', async () => {
      const trade = makeTrade(); // no expiresAt
      await tradeRepo.save(trade);

      const result = await service.getTradeById(trade.id.value);

      expect(result.value.expiresAt).toBeNull();
    });

    it('returns suspendedFromState as null for a non-suspended trade', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getTradeById(trade.id.value);

      expect(result.value.suspendedFromState).toBeNull();
    });
  });

  // ─── Not found ──────────────────────────────────────────────────────────────

  describe('not found', () => {
    it('returns a failure result for an unknown trade id', async () => {
      const result = await service.getTradeById(UNKNOWN_TRADE_ID);

      expect(result.isFailure).toBe(true);
    });

    it('returns NotFoundException for an unknown trade id', async () => {
      const result = await service.getTradeById(UNKNOWN_TRADE_ID);

      expect(result.error).toBeInstanceOf(NotFoundException);
    });

    it('returns error with httpStatus 404', async () => {
      const result = await service.getTradeById(UNKNOWN_TRADE_ID);

      expect((result.error as NotFoundException).httpStatus).toBe(404);
    });

    it('includes the tradeId in the error message', async () => {
      const result = await service.getTradeById(UNKNOWN_TRADE_ID);

      expect(result.error.message).toContain(UNKNOWN_TRADE_ID);
    });
  });

  // ─── Logging ────────────────────────────────────────────────────────────────

  describe('logging', () => {
    it('creates a child logger with service and method context', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await service.getTradeById(trade.id.value);

      expect(logger.child).toHaveBeenCalledWith(
        expect.objectContaining({
          service: 'AdminTradeReadService',
          method:  'getTradeById',
          tradeId: trade.id.value,
        }),
      );
    });

    it('logs debug on entry', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await service.getTradeById(trade.id.value);

      expect(logger.debug).toHaveBeenCalledTimes(1);
    });

    it('logs info on success', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await service.getTradeById(trade.id.value);

      expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it('logs warn when trade is not found', async () => {
      await service.getTradeById(UNKNOWN_TRADE_ID);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// getTradeStateHistory
// ═════════════════════════════════════════════════════════════════════════════

describe('getTradeStateHistory', () => {
  // ─── Happy path — entries present ───────────────────────────────────────────

  describe('happy path — with history entries', () => {
    it('returns a success result', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await historyRepo.append(
        makeHistoryEntry({ tradeId: trade.id.value, toState: TradeState.PENDING }),
      );

      const result = await service.getTradeStateHistory(trade.id.value);

      expect(result.isSuccess).toBe(true);
    });

    it('returns the correct tradeId in the DTO', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await historyRepo.append(
        makeHistoryEntry({ tradeId: trade.id.value }),
      );

      const result = await service.getTradeStateHistory(trade.id.value);

      expect(result.value.tradeId).toBe(trade.id.value);
    });

    it('returns entryCount equal to the number of appended entries', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const now = Date.now();
      await historyRepo.append(
        makeHistoryEntry({
          id:             'h1',
          tradeId:        trade.id.value,
          toState:        TradeState.PENDING,
          transitionedAt: new Date(now),
        }),
      );
      await historyRepo.append(
        makeHistoryEntry({
          id:             'h2',
          tradeId:        trade.id.value,
          fromState:      TradeState.PENDING,
          toState:        TradeState.IN_PAYMENT,
          transitionedAt: new Date(now + 1000),
        }),
      );

      const result = await service.getTradeStateHistory(trade.id.value);

      expect(result.value.entryCount).toBe(2);
      expect(result.value.entries).toHaveLength(2);
    });

    it('maps entry fields correctly (entryId, fromState, toState, transitionedAt)', async () => {
      const trade          = makeTrade();
      const transitionedAt = new Date('2025-06-01T12:00:00.000Z');
      await tradeRepo.save(trade);

      await historyRepo.append({
        id:             'entry-abc',
        tradeId:        trade.id.value,
        fromState:      null,
        toState:        TradeState.PENDING,
        transitionedAt,
        correlationId:  'corr-123',
        triggeredBy:    'system',
        reason:         undefined,
      });

      const result = await service.getTradeStateHistory(trade.id.value);
      const entry  = result.value.entries[0];

      expect(entry.entryId).toBe('entry-abc');
      expect(entry.fromState).toBeNull();
      expect(entry.toState).toBe(TradeState.PENDING);
      expect(entry.transitionedAt).toBe(transitionedAt.toISOString());
      expect(entry.correlationId).toBe('corr-123');
      expect(entry.triggeredBy).toBe('system');
      expect(entry.reason).toBeUndefined();
    });

    it('returns entries ordered oldest-first', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const t0 = Date.now();
      // Append in reverse chronological order to verify sorting.
      await historyRepo.append(
        makeHistoryEntry({
          id:             'newest',
          tradeId:        trade.id.value,
          toState:        TradeState.IN_PAYMENT,
          transitionedAt: new Date(t0 + 2000),
        }),
      );
      await historyRepo.append(
        makeHistoryEntry({
          id:             'oldest',
          tradeId:        trade.id.value,
          toState:        TradeState.PENDING,
          transitionedAt: new Date(t0),
        }),
      );

      const result = await service.getTradeStateHistory(trade.id.value);

      expect(result.value.entries[0].entryId).toBe('oldest');
      expect(result.value.entries[1].entryId).toBe('newest');
    });

    it('only returns history entries belonging to the requested trade', async () => {
      const tradeA = makeTrade();
      const tradeB = makeTrade({ buyerId: 'usr_other' });
      await tradeRepo.save(tradeA);
      await tradeRepo.save(tradeB);

      await historyRepo.append(
        makeHistoryEntry({ id: 'a1', tradeId: tradeA.id.value }),
      );
      await historyRepo.append(
        makeHistoryEntry({ id: 'b1', tradeId: tradeB.id.value }),
      );
      await historyRepo.append(
        makeHistoryEntry({ id: 'a2', tradeId: tradeA.id.value }),
      );

      const result = await service.getTradeStateHistory(tradeA.id.value);

      expect(result.value.entryCount).toBe(2);
      expect(result.value.entries.every((e) => !['b1'].includes(e.entryId))).toBe(true);
    });

    it('maps reason field when present', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await historyRepo.append(
        makeHistoryEntry({
          tradeId: trade.id.value,
          toState: TradeState.CANCELLED,
          reason:  'buyer requested',
        }),
      );

      const result = await service.getTradeStateHistory(trade.id.value);

      expect(result.value.entries[0].reason).toBe('buyer requested');
    });
  });

  // ─── Happy path — no history ─────────────────────────────────────────────────

  describe('happy path — empty history', () => {
    it('returns a success result even when no history entries exist', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getTradeStateHistory(trade.id.value);

      expect(result.isSuccess).toBe(true);
    });

    it('returns entryCount 0 and an empty entries array when no history exists', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getTradeStateHistory(trade.id.value);

      expect(result.value.entryCount).toBe(0);
      expect(result.value.entries).toHaveLength(0);
    });

    it('entryCount always equals entries.length', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);
      await historyRepo.append(makeHistoryEntry({ id: 'e1', tradeId: trade.id.value }));
      await historyRepo.append(makeHistoryEntry({ id: 'e2', tradeId: trade.id.value }));
      await historyRepo.append(makeHistoryEntry({ id: 'e3', tradeId: trade.id.value }));

      const result = await service.getTradeStateHistory(trade.id.value);

      expect(result.value.entryCount).toBe(result.value.entries.length);
    });
  });

  // ─── Not found ──────────────────────────────────────────────────────────────

  describe('not found', () => {
    it('returns a failure result for an unknown trade id', async () => {
      const result = await service.getTradeStateHistory(UNKNOWN_TRADE_ID);

      expect(result.isFailure).toBe(true);
    });

    it('returns NotFoundException for an unknown trade id', async () => {
      const result = await service.getTradeStateHistory(UNKNOWN_TRADE_ID);

      expect(result.error).toBeInstanceOf(NotFoundException);
    });

    it('includes the tradeId in the error message', async () => {
      const result = await service.getTradeStateHistory(UNKNOWN_TRADE_ID);

      expect(result.error.message).toContain(UNKNOWN_TRADE_ID);
    });
  });

  // ─── Logging ────────────────────────────────────────────────────────────────

  describe('logging', () => {
    it('creates a child logger with the correct method binding', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await service.getTradeStateHistory(trade.id.value);

      expect(logger.child).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'getTradeStateHistory' }),
      );
    });

    it('logs warn when trade is not found', async () => {
      await service.getTradeStateHistory(UNKNOWN_TRADE_ID);

      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it('logs info on success', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await service.getTradeStateHistory(trade.id.value);

      expect(logger.info).toHaveBeenCalledTimes(1);
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// getTradeTimestamps
// ═════════════════════════════════════════════════════════════════════════════

describe('getTradeTimestamps', () => {
  // ─── Happy path ─────────────────────────────────────────────────────────────

  describe('happy path', () => {
    it('returns a success result for an existing trade', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getTradeTimestamps(trade.id.value);

      expect(result.isSuccess).toBe(true);
    });

    it('returns the correct tradeId', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getTradeTimestamps(trade.id.value);

      expect(result.value.tradeId).toBe(trade.id.value);
    });

    it('returns createdAt as a valid ISO 8601 string', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getTradeTimestamps(trade.id.value);

      expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(() => new Date(result.value.createdAt)).not.toThrow();
    });

    it('returns updatedAt as a valid ISO 8601 string', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getTradeTimestamps(trade.id.value);

      expect(result.value.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(() => new Date(result.value.updatedAt)).not.toThrow();
    });

    it('returns expiresAt as an ISO string when expiry is configured', async () => {
      const expiry = new Date('2030-06-15T10:00:00.000Z');
      const trade  = makeTrade({ expiresAt: expiry });
      await tradeRepo.save(trade);

      const result = await service.getTradeTimestamps(trade.id.value);

      expect(result.value.expiresAt).toBe(expiry.toISOString());
    });

    it('returns expiresAt as null when expiry is not configured', async () => {
      const trade = makeTrade(); // no expiresAt
      await tradeRepo.save(trade);

      const result = await service.getTradeTimestamps(trade.id.value);

      expect(result.value.expiresAt).toBeNull();
    });

    it('returns only timestamp-related fields (no state or party fields)', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getTradeTimestamps(trade.id.value);
      const dto    = result.value as unknown as Record<string, unknown>;

      // Timestamps present
      expect(dto['tradeId']).toBeDefined();
      expect(dto['createdAt']).toBeDefined();
      expect(dto['updatedAt']).toBeDefined();
      expect(dto['expiresAt']).toBeDefined(); // null is defined

      // Full-trade fields absent
      expect(dto['state']).toBeUndefined();
      expect(dto['buyerId']).toBeUndefined();
      expect(dto['sellerId']).toBeUndefined();
      expect(dto['tradeType']).toBeUndefined();
      expect(dto['isTerminal']).toBeUndefined();
    });
  });

  // ─── Not found ──────────────────────────────────────────────────────────────

  describe('not found', () => {
    it('returns a failure result for an unknown trade id', async () => {
      const result = await service.getTradeTimestamps(UNKNOWN_TRADE_ID);

      expect(result.isFailure).toBe(true);
    });

    it('returns NotFoundException for an unknown trade id', async () => {
      const result = await service.getTradeTimestamps(UNKNOWN_TRADE_ID);

      expect(result.error).toBeInstanceOf(NotFoundException);
    });

    it('returns error with httpStatus 404', async () => {
      const result = await service.getTradeTimestamps(UNKNOWN_TRADE_ID);

      expect((result.error as NotFoundException).httpStatus).toBe(404);
    });

    it('includes the tradeId in the error message', async () => {
      const result = await service.getTradeTimestamps(UNKNOWN_TRADE_ID);

      expect(result.error.message).toContain(UNKNOWN_TRADE_ID);
    });
  });

  // ─── Logging ────────────────────────────────────────────────────────────────

  describe('logging', () => {
    it('creates a child logger with the correct method binding', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await service.getTradeTimestamps(trade.id.value);

      expect(logger.child).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'getTradeTimestamps' }),
      );
    });

    it('logs warn when trade is not found', async () => {
      await service.getTradeTimestamps(UNKNOWN_TRADE_ID);

      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it('logs info on success', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await service.getTradeTimestamps(trade.id.value);

      expect(logger.info).toHaveBeenCalledTimes(1);
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// getLinkedPaymentId
// ═════════════════════════════════════════════════════════════════════════════

describe('getLinkedPaymentId', () => {
  // ─── Payment present ────────────────────────────────────────────────────────

  describe('when a PaymentRequest exists for the trade', () => {
    const PAYMENT_ID     = 'aa000000-bb00-4000-8000-cc0000000001';
    const PAYMENT_STATUS = 'PENDING';

    beforeEach(() => {
      service = buildService(makePaymentStub(PAYMENT_ID, PAYMENT_STATUS));
    });

    it('returns a success result', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getLinkedPaymentId(trade.id.value);

      expect(result.isSuccess).toBe(true);
    });

    it('returns hasPayment=true', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getLinkedPaymentId(trade.id.value);

      expect(result.value.hasPayment).toBe(true);
    });

    it('returns the correct paymentId', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getLinkedPaymentId(trade.id.value);

      expect(result.value.paymentId).toBe(PAYMENT_ID);
    });

    it('returns the payment status as a string', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getLinkedPaymentId(trade.id.value);

      expect(result.value.paymentStatus).toBe(PAYMENT_STATUS);
    });

    it('returns the correct tradeId in the DTO', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getLinkedPaymentId(trade.id.value);

      expect(result.value.tradeId).toBe(trade.id.value);
    });

    it('reflects a SUCCEEDED payment status', async () => {
      service = buildService(makePaymentStub(PAYMENT_ID, 'SUCCEEDED'));

      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getLinkedPaymentId(trade.id.value);

      expect(result.value.paymentStatus).toBe('SUCCEEDED');
    });

    it('reflects a FAILED payment status', async () => {
      service = buildService(makePaymentStub(PAYMENT_ID, 'FAILED'));

      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getLinkedPaymentId(trade.id.value);

      expect(result.value.paymentStatus).toBe('FAILED');
    });

    it('queries the payment repo with the trade id string', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await service.getLinkedPaymentId(trade.id.value);

      expect(paymentRepo.findByTradeId).toHaveBeenCalledWith(trade.id.value);
    });
  });

  // ─── No payment ─────────────────────────────────────────────────────────────

  describe('when no PaymentRequest exists for the trade', () => {
    it('returns a success result', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getLinkedPaymentId(trade.id.value);

      expect(result.isSuccess).toBe(true);
    });

    it('returns hasPayment=false', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getLinkedPaymentId(trade.id.value);

      expect(result.value.hasPayment).toBe(false);
    });

    it('returns paymentId=null', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getLinkedPaymentId(trade.id.value);

      expect(result.value.paymentId).toBeNull();
    });

    it('returns paymentStatus=null', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getLinkedPaymentId(trade.id.value);

      expect(result.value.paymentStatus).toBeNull();
    });

    it('returns the correct tradeId in the DTO', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      const result = await service.getLinkedPaymentId(trade.id.value);

      expect(result.value.tradeId).toBe(trade.id.value);
    });
  });

  // ─── Not found ──────────────────────────────────────────────────────────────

  describe('not found', () => {
    it('returns a failure result for an unknown trade id', async () => {
      const result = await service.getLinkedPaymentId(UNKNOWN_TRADE_ID);

      expect(result.isFailure).toBe(true);
    });

    it('returns NotFoundException for an unknown trade id', async () => {
      const result = await service.getLinkedPaymentId(UNKNOWN_TRADE_ID);

      expect(result.error).toBeInstanceOf(NotFoundException);
    });

    it('includes the tradeId in the error message', async () => {
      const result = await service.getLinkedPaymentId(UNKNOWN_TRADE_ID);

      expect(result.error.message).toContain(UNKNOWN_TRADE_ID);
    });

    it('does not query the payment repo when trade does not exist', async () => {
      await service.getLinkedPaymentId(UNKNOWN_TRADE_ID);

      expect(paymentRepo.findByTradeId).not.toHaveBeenCalled();
    });
  });

  // ─── Logging ────────────────────────────────────────────────────────────────

  describe('logging', () => {
    it('creates a child logger with the correct method binding', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await service.getLinkedPaymentId(trade.id.value);

      expect(logger.child).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'getLinkedPaymentId' }),
      );
    });

    it('logs warn when trade is not found', async () => {
      await service.getLinkedPaymentId(UNKNOWN_TRADE_ID);

      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it('logs info on success (payment present)', async () => {
      service = buildService(makePaymentStub('pay-001', 'PENDING'));
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await service.getLinkedPaymentId(trade.id.value);

      expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it('logs info on success (no payment)', async () => {
      const trade = makeTrade();
      await tradeRepo.save(trade);

      await service.getLinkedPaymentId(trade.id.value);

      expect(logger.info).toHaveBeenCalledTimes(1);
    });
  });
});
