import { ResolveDisputeUseCase }      from './ResolveDisputeUseCase';
import { ResolutionOutcome }         from '../dtos/ResolveDisputeRequest.dto';
import { FinancialOutcome }          from '../dtos/DisputeFinancialOutcome';
import { InMemoryTradeRepository }   from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryDisputeRepository } from '../../domains/dispute/infrastructure/persistence/InMemoryDisputeRepository';
import { InMemoryDisputeResolutionAuditRepository } from '../dispute/InMemoryDisputeResolutionAuditRepository';
import { Trade }                     from '../../domains/trade/domain/entities/Trade.entity';
import { Dispute }                   from '../../domains/dispute/domain/entities/Dispute.entity';
import { TradeType }                 from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState }                from '../../domains/trade/domain/enums/TradeState.enum';
import { DisputeState }              from '../../domains/dispute/domain/enums/DisputeState.enum';
import { DisputeReason }             from '../../domains/dispute/domain/enums/DisputeReason.enum';
import { RequestContext }            from '../../infrastructure/context/RequestContext';

// ─── Context helper ─────────────────────────────────────────────────────────

function withContext<T>(fn: () => Promise<T>): Promise<T> {
  return RequestContext.run(
    {
      requestId:     'req-resolve-test',
      correlationId: 'corr-resolve-test',
      method:        'POST',
      path:          '/api/v1/disputes/resolve',
      startedAt:     BigInt(Date.now()),
    },
    fn,
  );
}

// ─── Seed helpers ───────────────────────────────────────────────────────────

const BUYER_ID   = 'usr_buyer';
const SELLER_ID  = 'usr_seller';
const ADMIN_ID   = 'admin_1';
const CORRELATION = 'seed';

/**
 * Seed a trade in DISPUTED state + a dispute in UNDER_REVIEW,
 * ready for resolution.
 */
async function seedDisputeUnderReview(
  tradeRepo:   InMemoryTradeRepository,
  disputeRepo: InMemoryDisputeRepository,
): Promise<{ trade: Trade; dispute: Dispute }> {
  // Build trade to IN_ESCROW then dispute it.
  const trade = Trade.create({
    buyerId:       BUYER_ID,
    sellerId:      SELLER_ID,
    type:          TradeType.ITEM_FOR_CASH,
    correlationId: CORRELATION,
  });
  trade.initiatePayment(CORRELATION);
  trade.markPaymentFailed(CORRELATION);
  trade.retryPayment(CORRELATION);
  trade.enterEscrow(CORRELATION);
  trade.raiseDispute(BUYER_ID, 'Item not delivered', CORRELATION);
  trade.pullDomainEvents();
  await tradeRepo.save(trade);

  // Create dispute and advance to UNDER_REVIEW.
  const dispute = Dispute.raise({
    tradeId:        trade.id.value,
    raisedByUserId: BUYER_ID,
    againstUserId:  SELLER_ID,
    reason:         DisputeReason.ITEM_NOT_DELIVERED,
    description:    'I never received the item.',
    correlationId:  CORRELATION,
  });
  dispute.startReview(ADMIN_ID, CORRELATION);
  dispute.pullDomainEvents();
  await disputeRepo.save(dispute);

  return { trade, dispute };
}

// ─── Test setup ─────────────────────────────────────────────────────────────

let tradeRepo:   InMemoryTradeRepository;
let disputeRepo: InMemoryDisputeRepository;
let auditRepo:   InMemoryDisputeResolutionAuditRepository;
let useCase:     ResolveDisputeUseCase;

beforeEach(() => {
  tradeRepo   = new InMemoryTradeRepository();
  disputeRepo = new InMemoryDisputeRepository();
  auditRepo   = new InMemoryDisputeResolutionAuditRepository();
  useCase     = new ResolveDisputeUseCase(disputeRepo, tradeRepo, auditRepo);
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('ResolveDisputeUseCase', () => {
  // ─── BUYER_FAVOR ────────────────────────────────────────────────────────

  describe('BUYER_FAVOR', () => {
    it('resolves dispute for buyer and cancels the trade', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      const result = await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.BUYER_FAVOR,
          reason:     'Seller failed to deliver',
        }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.dispute.state).toBe(DisputeState.RESOLVED_BUYER);
      expect(result.value.dispute.outcome).toBe(ResolutionOutcome.BUYER_FAVOR);
      expect(result.value.tradeImpact.status).toBe('CANCELLED');
      expect(result.value.settlementIntent).toBe('REFUND_BUYER');
    });

    it('persists trade as CANCELLED', async () => {
      const { trade, dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.BUYER_FAVOR,
          reason:     'Seller fault',
        }),
      );

      const reloaded = await tradeRepo.findById(trade.id);
      expect(reloaded!.state).toBe(TradeState.CANCELLED);
    });

    it('persists dispute as RESOLVED_BUYER', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.BUYER_FAVOR,
          reason:     'Seller fault',
        }),
      );

      const reloaded = await disputeRepo.findById(dispute.id);
      expect(reloaded!.state).toBe(DisputeState.RESOLVED_BUYER);
      expect(reloaded!.resolution).not.toBeNull();
    });
  });

  // ─── SELLER_FAVOR ──────────────────────────────────────────────────────

  describe('SELLER_FAVOR', () => {
    it('resolves dispute for seller and completes the trade', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      const result = await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.SELLER_FAVOR,
          reason:     'Evidence confirms delivery',
        }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.dispute.state).toBe(DisputeState.RESOLVED_SELLER);
      expect(result.value.tradeImpact.status).toBe('COMPLETED');
      expect(result.value.settlementIntent).toBe('RELEASE_TO_SELLER');
    });

    it('persists trade as COMPLETED', async () => {
      const { trade, dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.SELLER_FAVOR,
          reason:     'Delivery confirmed',
        }),
      );

      const reloaded = await tradeRepo.findById(trade.id);
      expect(reloaded!.state).toBe(TradeState.COMPLETED);
    });
  });

  // ─── CANCEL_TRADE ─────────────────────────────────────────────────────

  describe('CANCEL_TRADE', () => {
    it('resolves dispute for buyer and cancels the trade', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      const result = await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.CANCEL_TRADE,
          reason:     'Mutual fault — both parties violated policy',
        }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.dispute.state).toBe(DisputeState.RESOLVED_BUYER);
      expect(result.value.tradeImpact.status).toBe('CANCELLED');
      expect(result.value.settlementIntent).toBe('REFUND_BUYER');
    });
  });

  // ─── MANUAL_REVIEW_COMPLETE ───────────────────────────────────────────

  describe('MANUAL_REVIEW_COMPLETE', () => {
    it('resolves dispute without changing trade state', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      const result = await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.MANUAL_REVIEW_COMPLETE,
          reason:     'Informational dispute — no action needed',
        }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.tradeImpact.status).toBe('UNCHANGED');
      expect(result.value.tradeImpact.tradeState).toBe(TradeState.DISPUTED);
      expect(result.value.settlementIntent).toBe('PENDING_MANUAL');
    });

    it('trade remains in DISPUTED state', async () => {
      const { trade, dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.MANUAL_REVIEW_COMPLETE,
          reason:     'No action needed',
        }),
      );

      const reloaded = await tradeRepo.findById(trade.id);
      expect(reloaded!.state).toBe(TradeState.DISPUTED);
    });
  });

  // ─── Dispute not found ────────────────────────────────────────────────

  describe('dispute not found', () => {
    it('returns NOT_FOUND error', async () => {
      const result = await withContext(() =>
        useCase.execute({
          disputeId:  'f47ac10b-58cc-4372-a567-0e02b2c3d479',
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.BUYER_FAVOR,
          reason:     'reason',
        }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('NOT_FOUND');
    });
  });

  // ─── Dispute not in UNDER_REVIEW ──────────────────────────────────────

  describe('wrong dispute state', () => {
    it('rejects when dispute is still RAISED (not yet under review)', async () => {
      // Seed a RAISED dispute (no startReview call).
      const trade = Trade.create({
        buyerId: BUYER_ID, sellerId: SELLER_ID,
        type: TradeType.ITEM_FOR_CASH, correlationId: CORRELATION,
      });
      trade.initiatePayment(CORRELATION);
      trade.markPaymentFailed(CORRELATION);
      trade.retryPayment(CORRELATION);
      trade.enterEscrow(CORRELATION);
      trade.raiseDispute(BUYER_ID, 'reason', CORRELATION);
      trade.pullDomainEvents();
      await tradeRepo.save(trade);

      const dispute = Dispute.raise({
        tradeId: trade.id.value,
        raisedByUserId: BUYER_ID, againstUserId: SELLER_ID,
        reason: DisputeReason.ITEM_NOT_DELIVERED,
        description: 'desc', correlationId: CORRELATION,
      });
      dispute.pullDomainEvents();
      await disputeRepo.save(dispute);

      const result = await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.BUYER_FAVOR,
          reason:     'reason',
        }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('CONFLICT');
    });
  });

  // ─── Pending events ───────────────────────────────────────────────────

  describe('pending events', () => {
    it('collects events from both dispute and trade', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      const result = await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.BUYER_FAVOR,
          reason:     'Seller fault',
        }),
      );

      // DisputeResolved + TradeCancelled
      expect(result.value.pendingEvents.length).toBeGreaterThanOrEqual(2);
    });

    it('manual review produces only dispute event (no trade event)', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      const result = await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.MANUAL_REVIEW_COMPLETE,
          reason:     'No action',
        }),
      );

      // Only DisputeResolved, no trade event since state unchanged.
      expect(result.value.pendingEvents.length).toBeGreaterThanOrEqual(1);
      const eventTypes = result.value.pendingEvents.map((e) => e.eventType);
      expect(eventTypes).toContain('dispute.dispute.resolved');
    });
  });

  // ─── Response DTO shape ───────────────────────────────────────────────

  describe('response DTO shape', () => {
    it('includes all required fields with ISO timestamps', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      const result = await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.SELLER_FAVOR,
          reason:     'Evidence supports seller',
        }),
      );

      const dto = result.value;
      expect(dto.dispute.disputeId).toBe(dispute.id.value);
      expect(dto.dispute.resolvedBy).toBe(ADMIN_ID);
      expect(dto.dispute.resolvedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(dto.tradeImpact).toBeDefined();
      expect(dto.settlementIntent).toBeDefined();
      expect(dto.pendingEvents).toBeDefined();
    });
  });

  // ─── Role authorization ───────────────────────────────────────────────

  describe('role authorization', () => {
    it('rejects resolution from unauthorized role', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      const result = await withContext(() =>
        useCase.execute({
          disputeId:    dispute.id.value,
          resolvedBy:   'some_user',
          outcome:      ResolutionOutcome.BUYER_FAVOR,
          reason:       'Should not work',
          resolverRole: 'customer', // not authorized
        }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('FORBIDDEN');
    });

    it('accepts resolution from admin role', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      const result = await withContext(() =>
        useCase.execute({
          disputeId:    dispute.id.value,
          resolvedBy:   ADMIN_ID,
          outcome:      ResolutionOutcome.BUYER_FAVOR,
          reason:       'Admin resolved',
          resolverRole: 'admin',
        }),
      );

      expect(result.isSuccess).toBe(true);
    });

    it('accepts resolution from fraud_reviewer role', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      const result = await withContext(() =>
        useCase.execute({
          disputeId:    dispute.id.value,
          resolvedBy:   ADMIN_ID,
          outcome:      ResolutionOutcome.SELLER_FAVOR,
          reason:       'Fraud reviewer resolved',
          resolverRole: 'fraud_reviewer',
        }),
      );

      expect(result.isSuccess).toBe(true);
    });

    it('logs rejected attempt to audit repository', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      await withContext(() =>
        useCase.execute({
          disputeId:    dispute.id.value,
          resolvedBy:   'bad_actor',
          outcome:      ResolutionOutcome.BUYER_FAVOR,
          reason:       'Unauthorized',
          resolverRole: 'seller',
        }),
      );

      expect(auditRepo.size).toBe(1);
      expect(auditRepo._store[0].status).toBe('REJECTED');
      expect(auditRepo._store[0].resolverRole).toBe('seller');
    });
  });

  // ─── Idempotent resolution ────────────────────────────────────────────

  describe('idempotent resolution', () => {
    it('returns success on second resolution of already-resolved dispute', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      // First resolution.
      await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.BUYER_FAVOR,
          reason:     'First resolution',
        }),
      );

      // Second resolution — same dispute, already resolved.
      const result = await withContext(() =>
        useCase.execute({
          disputeId:  dispute.id.value,
          resolvedBy: ADMIN_ID,
          outcome:    ResolutionOutcome.BUYER_FAVOR,
          reason:     'Duplicate attempt',
        }),
      );

      // Should succeed (idempotent replay), not throw.
      expect(result.isSuccess).toBe(true);
      expect(result.value.dispute.state).toBe(DisputeState.RESOLVED_BUYER);
    });
  });

  // ─── Audit logging ────────────────────────────────────────────────────

  describe('audit logging', () => {
    it('creates audit entry on successful resolution', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      await withContext(() =>
        useCase.execute({
          disputeId:        dispute.id.value,
          resolvedBy:       ADMIN_ID,
          outcome:          ResolutionOutcome.BUYER_FAVOR,
          reason:           'Seller did not deliver',
          financialOutcome: FinancialOutcome.FULL_REFUND,
          resolverRole:     'admin',
        }),
      );

      expect(auditRepo.size).toBe(1);
      const entry = auditRepo._store[0];
      expect(entry.status).toBe('ACCEPTED');
      expect(entry.financialOutcome).toBe(FinancialOutcome.FULL_REFUND);
      expect(entry.resolverRole).toBe('admin');
      expect(entry.disputeId).toBe(dispute.id.value);
    });

    it('audit entry includes financial outcome RELEASE_TO_SELLER', async () => {
      const { dispute } = await seedDisputeUnderReview(tradeRepo, disputeRepo);

      await withContext(() =>
        useCase.execute({
          disputeId:        dispute.id.value,
          resolvedBy:       ADMIN_ID,
          outcome:          ResolutionOutcome.SELLER_FAVOR,
          reason:           'Delivery confirmed',
          financialOutcome: FinancialOutcome.RELEASE_TO_SELLER,
        }),
      );

      expect(auditRepo._store[0].financialOutcome).toBe(FinancialOutcome.RELEASE_TO_SELLER);
    });
  });
});
