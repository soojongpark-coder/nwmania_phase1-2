import { AdminDisputeActionService }     from './AdminDisputeActionService';
import { ResolveDisputeUseCase }         from '../../use-cases/ResolveDisputeUseCase';
import { ResolutionOutcome }             from '../../dtos/ResolveDisputeRequest.dto';
import { InMemoryDisputeRepository }     from '../../../domains/dispute/infrastructure/persistence/InMemoryDisputeRepository';
import { InMemoryTradeRepository }       from '../../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { Dispute }                       from '../../../domains/dispute/domain/entities/Dispute.entity';
import { Trade }                         from '../../../domains/trade/domain/entities/Trade.entity';
import { DisputeState }                  from '../../../domains/dispute/domain/enums/DisputeState.enum';
import { DisputeReason }                 from '../../../domains/dispute/domain/enums/DisputeReason.enum';
import { TradeType }                     from '../../../domains/trade/domain/enums/TradeType.enum';
import { TradeState }                    from '../../../domains/trade/domain/enums/TradeState.enum';
import { RequestContext }                from '../../../infrastructure/context/RequestContext';

// ─── Context helper ─────────────────────────────────────────────────────────

function withContext<T>(fn: () => Promise<T>): Promise<T> {
  return RequestContext.run(
    {
      requestId: 'req-admin', correlationId: 'corr-admin',
      method: 'POST', path: '/admin/disputes',
      startedAt: BigInt(Date.now()),
    },
    fn,
  );
}

// ─── Seed helpers ───────────────────────────────────────────────────────────

const CORR = 'seed';

async function seedDisputedTrade(tradeRepo: InMemoryTradeRepository): Promise<Trade> {
  const trade = Trade.create({
    buyerId: 'buyer', sellerId: 'seller',
    type: TradeType.ITEM_FOR_CASH, correlationId: CORR,
  });
  trade.initiatePayment(CORR);
  trade.markPaymentFailed(CORR);
  trade.retryPayment(CORR);
  trade.enterEscrow(CORR);
  trade.raiseDispute('buyer', 'Issue', CORR);
  trade.pullDomainEvents();
  await tradeRepo.save(trade);
  return trade;
}

async function seedDispute(
  disputeRepo: InMemoryDisputeRepository,
  tradeId:     string,
  state:       'RAISED' | 'UNDER_REVIEW' = 'RAISED',
): Promise<Dispute> {
  const dispute = Dispute.raise({
    tradeId, raisedByUserId: 'buyer', againstUserId: 'seller',
    reason: DisputeReason.ITEM_NOT_DELIVERED, description: 'Missing item',
    correlationId: CORR,
  });
  if (state === 'UNDER_REVIEW') {
    dispute.startReview('admin_1', CORR);
  }
  dispute.pullDomainEvents();
  await disputeRepo.save(dispute);
  return dispute;
}

// ─── Setup ──────────────────────────────────────────────────────────────────

let disputeRepo: InMemoryDisputeRepository;
let tradeRepo:   InMemoryTradeRepository;
let resolveUC:   ResolveDisputeUseCase;
let service:     AdminDisputeActionService;

beforeEach(() => {
  disputeRepo = new InMemoryDisputeRepository();
  tradeRepo   = new InMemoryTradeRepository();
  resolveUC   = new ResolveDisputeUseCase(disputeRepo, tradeRepo);
  service     = new AdminDisputeActionService(disputeRepo, resolveUC);
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('AdminDisputeActionService', () => {
  // ─── assignForReview ──────────────────────────────────────────────────

  describe('assignForReview()', () => {
    it('transitions RAISED → UNDER_REVIEW and assigns reviewer', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'RAISED');

      const result = await withContext(() =>
        service.assignForReview({ disputeId: dispute.id.value, reviewerId: 'admin_2' }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.state).toBe(DisputeState.UNDER_REVIEW);
      expect(result.value.action).toBe('ASSIGN_FOR_REVIEW');
    });

    it('persists the state change', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'RAISED');

      await withContext(() =>
        service.assignForReview({ disputeId: dispute.id.value, reviewerId: 'admin_2' }),
      );

      const reloaded = await disputeRepo.findById(dispute.id);
      expect(reloaded!.state).toBe(DisputeState.UNDER_REVIEW);
      expect(reloaded!.assignedTo).toBe('admin_2');
    });

    it('returns NOT_FOUND for missing dispute', async () => {
      const result = await withContext(() =>
        service.assignForReview({
          disputeId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
          reviewerId: 'admin_1',
        }),
      );
      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('NOT_FOUND');
    });

    it('returns domain error when already UNDER_REVIEW', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'UNDER_REVIEW');

      const result = await withContext(() =>
        service.assignForReview({ disputeId: dispute.id.value, reviewerId: 'admin_2' }),
      );

      expect(result.isFailure).toBe(true);
    });
  });

  // ─── startReview (alias) ──────────────────────────────────────────────

  describe('startReview()', () => {
    it('delegates to assignForReview', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'RAISED');

      const result = await withContext(() =>
        service.startReview({ disputeId: dispute.id.value, reviewerId: 'admin_3' }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.state).toBe(DisputeState.UNDER_REVIEW);
    });
  });

  // ─── resolveDispute ───────────────────────────────────────────────────

  describe('resolveDispute()', () => {
    it('resolves a dispute via the ResolveDisputeUseCase', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'UNDER_REVIEW');

      const result = await withContext(() =>
        service.resolveDispute({
          disputeId:  dispute.id.value,
          resolvedBy: 'admin_1',
          outcome:    ResolutionOutcome.BUYER_FAVOR,
          reason:     'Seller did not deliver',
        }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.dispute.state).toBe(DisputeState.RESOLVED_BUYER);
      expect(result.value.tradeImpact.status).toBe('CANCELLED');
      expect(result.value.settlementIntent).toBe('REFUND_BUYER');
    });

    it('resolves in seller favor and completes trade', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'UNDER_REVIEW');

      const result = await withContext(() =>
        service.resolveDispute({
          disputeId:  dispute.id.value,
          resolvedBy: 'admin_1',
          outcome:    ResolutionOutcome.SELLER_FAVOR,
          reason:     'Evidence confirms delivery',
        }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.dispute.state).toBe(DisputeState.RESOLVED_SELLER);
      expect(result.value.tradeImpact.status).toBe('COMPLETED');
    });

    it('returns error when dispute is not UNDER_REVIEW', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'RAISED');

      const result = await withContext(() =>
        service.resolveDispute({
          disputeId:  dispute.id.value,
          resolvedBy: 'admin_1',
          outcome:    ResolutionOutcome.BUYER_FAVOR,
          reason:     'reason',
        }),
      );

      expect(result.isFailure).toBe(true);
    });
  });

  // ─── attachMemo ───────────────────────────────────────────────────────

  describe('attachMemo()', () => {
    it('adds a timeline note without changing state', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'UNDER_REVIEW');

      const result = await service.attachMemo({
        disputeId: dispute.id.value,
        adminId:   'admin_1',
        content:   'Contacted seller via email.',
      });

      expect(result.isSuccess).toBe(true);
      expect(result.value.state).toBe(DisputeState.UNDER_REVIEW);
      expect(result.value.action).toBe('MEMO_ATTACHED');
    });

    it('persists the timeline note', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'UNDER_REVIEW');

      await service.attachMemo({
        disputeId: dispute.id.value,
        adminId:   'admin_1',
        content:   'Internal note about evidence.',
      });

      const reloaded = await disputeRepo.findById(dispute.id);
      const notes = reloaded!.timeline.filter((e) => e.action === 'NOTE_ADDED');
      expect(notes).toHaveLength(1);
      expect(notes[0].note).toBe('Internal note about evidence.');
      expect(notes[0].actorId).toBe('admin_1');
    });

    it('rejects empty memo content', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'UNDER_REVIEW');

      const result = await service.attachMemo({
        disputeId: dispute.id.value,
        adminId:   'admin_1',
        content:   '',
      });

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('VALIDATION_ERROR');
    });

    it('rejects memo exceeding max length', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'UNDER_REVIEW');

      const result = await service.attachMemo({
        disputeId: dispute.id.value,
        adminId:   'admin_1',
        content:   'x'.repeat(2001),
      });

      expect(result.isFailure).toBe(true);
    });

    it('rejects memo on terminal dispute', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'RAISED');

      // Cancel the dispute to make it terminal.
      const loaded = await disputeRepo.findById(dispute.id);
      loaded!.cancel(CORR);
      loaded!.pullDomainEvents();
      await disputeRepo.save(loaded!);

      const result = await service.attachMemo({
        disputeId: dispute.id.value,
        adminId:   'admin_1',
        content:   'Too late.',
      });

      expect(result.isFailure).toBe(true);
    });

    it('returns NOT_FOUND for missing dispute', async () => {
      const result = await service.attachMemo({
        disputeId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
        adminId:   'admin_1',
        content:   'Note',
      });
      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('NOT_FOUND');
    });
  });

  // ─── Domain rule enforcement ──────────────────────────────────────────

  describe('domain rule enforcement', () => {
    it('does not bypass transition rules — cannot assign already-resolved dispute', async () => {
      const trade   = await seedDisputedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'UNDER_REVIEW');

      // Resolve first.
      await withContext(() =>
        service.resolveDispute({
          disputeId: dispute.id.value, resolvedBy: 'admin_1',
          outcome: ResolutionOutcome.BUYER_FAVOR, reason: 'done',
        }),
      );

      // Try to assign again.
      const result = await withContext(() =>
        service.assignForReview({ disputeId: dispute.id.value, reviewerId: 'admin_2' }),
      );

      expect(result.isFailure).toBe(true);
    });
  });
});
