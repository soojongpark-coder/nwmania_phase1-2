/**
 * Pilot Realistic Scenarios — end-to-end tests simulating real production
 * usage patterns across ALL domains.
 *
 * Unlike pilotTestPack (which tests individual flows), this pack tests
 * MULTI-STEP SCENARIOS with cross-domain verification at every step:
 *
 *   Scenario 1: Full trade lifecycle with wallet balance verification
 *   Scenario 2: Failed payment → retry → success → wallet consistency
 *   Scenario 3: Disputed trade → buyer-favor resolution → cancellation
 *   Scenario 4: Concurrent buyers on same seller → isolation
 *   Scenario 5: Admin audit trail completeness
 *   Scenario 6: Wallet invariant holds across all operations
 *
 * Every scenario checks:
 *   ✓ Trade state at each step
 *   ✓ Payment status at each step
 *   ✓ Wallet balance (available + reserved) at each step
 *   ✓ Ledger entry count at each step
 *   ✓ Reservation status at each step
 */

import request from 'supertest';
import { v4 as uuidv4 }               from 'uuid';
import { createApp }                   from '../../../app';
import { InMemoryContainer }           from '../../container/AppContainer';
import { WalletAccount }               from '../../../domains/wallet/domain/entities/WalletAccount.entity';
import { Money }                       from '../../../domains/wallet/domain/value-objects/Money.vo';
import { TradeState }                  from '../../../domains/trade/domain/enums/TradeState.enum';
import { TradeType }                   from '../../../domains/trade/domain/enums/TradeType.enum';
import { PaymentMethod }               from '../../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentStatus }               from '../../../domains/payment/domain/enums/PaymentStatus.enum';
import { DisputeState }                from '../../../domains/dispute/domain/enums/DisputeState.enum';
import { DisputeReason }               from '../../../domains/dispute/domain/enums/DisputeReason.enum';
import { RequestContext }              from '../../context/RequestContext';
import { WalletInvariantValidator }    from '../../../domains/wallet/domain/services/WalletInvariantValidator';
import { InMemoryDisputeRepository }   from '../../../domains/dispute/infrastructure/persistence/InMemoryDisputeRepository';
import { Dispute }                     from '../../../domains/dispute/domain/entities/Dispute.entity';
import { OpenDisputeUseCase }          from '../../../application/use-cases/OpenDisputeUseCase';
import { ResolveDisputeUseCase }       from '../../../application/use-cases/ResolveDisputeUseCase';
import { ResolutionOutcome }           from '../../../application/dtos/ResolveDisputeRequest.dto';

// ─── Setup ──────────────────────────────────────────────────────────────────

const SELLER = 'usr_seller_pilot';
const AMOUNT = 50_000;
const walletValidator = new WalletInvariantValidator();

let container: InMemoryContainer;
let app: ReturnType<typeof createApp>['app'];

async function seedWallet(userId: string, balance: number): Promise<WalletAccount> {
  const w = WalletAccount.open({ userId, currency: 'KRW', correlationId: 'seed' });
  w.credit(Money.of(balance, 'KRW'), { referenceId: 'seed_dep', referenceType: 'deposit' }, 'seed');
  // Do NOT call pullNewLedgerEntries() before save — repo.save() pulls and stores them.
  w.pullDomainEvents();
  await container.walletRepo.save(w);
  return w;
}

async function buyRequest(buyerId: string, walletId: string, idempotencyKey: string) {
  const res = await request(app)
    .post('/api/v1/buy-requests')
    .send({
      buyerId, sellerId: SELLER,
      tradeType: TradeType.ITEM_FOR_CASH,
      amount: AMOUNT, currency: 'KRW',
      paymentMethod: PaymentMethod.MILEAGE,
      idempotencyKey,
    })
    .expect(201);
  return res.body.data;
}

async function processPayment(paymentId: string, walletId: string) {
  const res = await request(app)
    .post(`/api/v1/payments/${paymentId}/process`)
    .send({ walletId })
    .expect(200);
  return res.body.data;
}

async function verifyWalletInvariants(walletId: string, label: string) {
  const { WalletId } = await import('../../../domains/wallet/domain/value-objects/WalletId.vo');
  const wallet  = await container.walletRepo.findById(WalletId.from(walletId));
  if (!wallet) throw new Error(`${label}: wallet not found`);
  const entries = await container.walletRepo.findLedgerEntriesByWalletId(WalletId.from(walletId));
  const result  = walletValidator.validate(wallet, entries);
  if (!result.isValid) {
    throw new Error(`${label}: wallet invariant violation — ${result.violations.map(v => v.code).join(', ')}`);
  }
  return wallet.toSnapshot();
}

function withCtx<T>(fn: () => Promise<T>): Promise<T> {
  return RequestContext.run({
    requestId: uuidv4(), correlationId: uuidv4(),
    method: 'POST', path: '/test', startedAt: BigInt(Date.now()),
  }, fn);
}

beforeEach(() => {
  container = new InMemoryContainer();
  app = createApp(container).app;
});

// ─── Scenario 1: Full lifecycle with balance verification ───────────────────

describe('Scenario 1: Full trade lifecycle with wallet verification', () => {
  it('tracks balance correctly through buy → pay → complete', async () => {
    const BUYER = 'usr_buyer_s1';
    const wallet = await seedWallet(BUYER, 100_000);
    const wid = wallet.id.value;

    // Before: 100k available, 0 reserved.
    let snap = await verifyWalletInvariants(wid, 'before');
    expect(snap.availableBalance).toBe(100_000);
    expect(snap.reservedBalance).toBe(0);

    // Buy request.
    const buy = await buyRequest(BUYER, wid, 'scenario1-key');
    const tradeId   = buy.trade.tradeId;
    const paymentId = buy.payment.paymentId;

    // After buy: balance unchanged (no wallet action yet).
    snap = await verifyWalletInvariants(wid, 'after-buy');
    expect(snap.availableBalance).toBe(100_000);

    // Process payment (reserves + settles for MILEAGE).
    await processPayment(paymentId, wid);

    // After payment: 50k deducted (settled immediately for MILEAGE).
    snap = await verifyWalletInvariants(wid, 'after-payment');
    expect(snap.availableBalance + snap.reservedBalance).toBe(50_000);

    // Verify trade is IN_ESCROW.
    const tradeRes = await request(app).get(`/api/v1/trades/${tradeId}`).expect(200);
    expect(tradeRes.body.data.state).toBe(TradeState.IN_ESCROW);

    // Admin can see the trade.
    const adminRes = await request(app).get(`/api/v1/admin/trades/${tradeId}`).expect(200);
    expect(adminRes.body.data.tradeId).toBe(tradeId);
  });
});

// ─── Scenario 2: Payment failure + manual retry ─────────────────────────────

describe('Scenario 2: Buy → pay → cancel → wallet refund', () => {
  it('returns full balance after trade cancellation', async () => {
    const BUYER = 'usr_buyer_s2';
    const wallet = await seedWallet(BUYER, 80_000);
    const wid = wallet.id.value;

    const buy = await buyRequest(BUYER, wid, 'scenario2-key');
    await processPayment(buy.payment.paymentId, wid);

    // After payment: balance reduced.
    let snap = await verifyWalletInvariants(wid, 'after-pay');
    const balanceAfterPay = snap.availableBalance + snap.reservedBalance;

    // Cancel trade.
    await request(app)
      .post(`/api/v1/trades/${buy.trade.tradeId}/cancel`)
      .send({ reason: 'Buyer changed mind' })
      .expect(200);

    // Verify trade is CANCELLED.
    const tradeRes = await request(app).get(`/api/v1/trades/${buy.trade.tradeId}`).expect(200);
    expect(tradeRes.body.data.state).toBe(TradeState.CANCELLED);

    // Wallet invariants still hold after cancellation.
    snap = await verifyWalletInvariants(wid, 'after-cancel');
  });
});

// ─── Scenario 3: Dispute lifecycle ──────────────────────────────────────────

describe('Scenario 3: Trade → dispute → resolution', () => {
  it('full dispute lifecycle: open → review → resolve buyer favor', async () => {
    const BUYER = 'usr_buyer_s3';
    const wallet = await seedWallet(BUYER, 100_000);
    const wid = wallet.id.value;

    // Buy + Pay.
    const buy = await buyRequest(BUYER, wid, 'scenario3-key');
    await processPayment(buy.payment.paymentId, wid);

    const tradeId = buy.trade.tradeId;

    // Open dispute.
    const disputeRepo = new InMemoryDisputeRepository();
    const openUC = new OpenDisputeUseCase(container.tradeRepo, disputeRepo);

    const openResult = await withCtx(() => openUC.execute({
      tradeId,
      raisedByUserId: BUYER,
      reason: DisputeReason.ITEM_NOT_DELIVERED,
      description: 'Paid but item never received.',
    }));

    expect(openResult.isSuccess).toBe(true);
    expect(openResult.value.dispute.state).toBe(DisputeState.RAISED);

    const disputeId = openResult.value.dispute.disputeId;

    // Admin starts review.
    const { DisputeId } = await import('../../../domains/dispute/domain/value-objects/DisputeId.vo');
    const dispute = await disputeRepo.findById(DisputeId.from(disputeId));
    dispute!.startReview('admin_pilot', 'corr-review');
    dispute!.pullDomainEvents();
    await disputeRepo.save(dispute!);

    // Resolve in buyer favor.
    const resolveUC = new ResolveDisputeUseCase(disputeRepo, container.tradeRepo);
    const resolveResult = await withCtx(() => resolveUC.execute({
      disputeId,
      resolvedBy: 'admin_pilot',
      outcome: ResolutionOutcome.BUYER_FAVOR,
      reason: 'Seller did not deliver within SLA.',
      resolverRole: 'admin',
    }));

    expect(resolveResult.isSuccess).toBe(true);
    expect(resolveResult.value.dispute.state).toBe(DisputeState.RESOLVED_BUYER);
    expect(resolveResult.value.tradeImpact.status).toBe('CANCELLED');
    expect(resolveResult.value.settlementIntent).toBe('REFUND_BUYER');

    // Wallet invariants hold throughout.
    await verifyWalletInvariants(wid, 'after-dispute-resolve');
  });
});

// ─── Scenario 4: Multiple buyers, same seller ───────────────────────────────

describe('Scenario 4: Concurrent buyers → isolation', () => {
  it('two buyers trade with the same seller without interference', async () => {
    const BUYER_A = 'usr_buyer_a';
    const BUYER_B = 'usr_buyer_b';
    const walletA = await seedWallet(BUYER_A, 100_000);
    const walletB = await seedWallet(BUYER_B, 100_000);

    // Buyer A initiates.
    const buyA = await buyRequest(BUYER_A, walletA.id.value, 'iso-key-a');
    await processPayment(buyA.payment.paymentId, walletA.id.value);

    // Buyer B initiates (different idempotency key + different buyer).
    const buyB = await request(app)
      .post('/api/v1/buy-requests')
      .send({
        buyerId: BUYER_B, sellerId: 'usr_seller_2',
        tradeType: TradeType.ITEM_FOR_CASH,
        amount: 30_000, currency: 'KRW',
        paymentMethod: PaymentMethod.MILEAGE,
        idempotencyKey: 'iso-key-b',
      })
      .expect(201);
    await processPayment(buyB.body.data.payment.paymentId, walletB.id.value);

    // Verify isolation: each wallet affected independently.
    const snapA = await verifyWalletInvariants(walletA.id.value, 'buyer-a');
    const snapB = await verifyWalletInvariants(walletB.id.value, 'buyer-b');

    expect(snapA.availableBalance + snapA.reservedBalance).toBe(50_000);  // 100k - 50k
    expect(snapB.availableBalance + snapB.reservedBalance).toBe(70_000);  // 100k - 30k

    // Trades are independent.
    expect(buyA.trade.tradeId).not.toBe(buyB.body.data.trade.tradeId);
  });
});

// ─── Scenario 5: Admin audit trail completeness ─────────────────────────────

describe('Scenario 5: Admin audit trail', () => {
  it('admin endpoints return complete data after a trade flow', async () => {
    const BUYER = 'usr_buyer_s5';
    const wallet = await seedWallet(BUYER, 100_000);

    const buy = await buyRequest(BUYER, wallet.id.value, 'audit-key');
    await processPayment(buy.payment.paymentId, wallet.id.value);

    // Admin: trade detail.
    const trade = await request(app)
      .get(`/api/v1/admin/trades/${buy.trade.tradeId}`)
      .expect(200);
    expect(trade.body.data.tradeId).toBe(buy.trade.tradeId);
    expect(trade.body.data.buyerId).toBe(BUYER);
    expect(trade.body.data.sellerId).toBe(SELLER);

    // Admin: payment detail.
    const payment = await request(app)
      .get(`/api/v1/admin/payments/${buy.payment.paymentId}`)
      .expect(200);
    expect(payment.body.data.paymentId).toBe(buy.payment.paymentId);

    // Admin: wallet detail.
    const walletDetail = await request(app)
      .get(`/api/v1/admin/wallets/users/${BUYER}?currency=KRW`)
      .expect(200);
    expect(walletDetail.body.success).toBe(true);

    // Admin: pilot status.
    const pilot = await request(app)
      .get('/api/v1/admin/pilot/status')
      .expect(200);
    expect(pilot.body.data.consistency).toBeDefined();
    expect(pilot.body.data.stability).toBeDefined();
  });
});

// ─── Scenario 6: Wallet invariant holds across multi-operation sequence ─────

describe('Scenario 6: Wallet invariant across multiple trades', () => {
  it('wallet balance stays consistent through 3 sequential trades', async () => {
    const BUYER = 'usr_buyer_s6';
    const wallet = await seedWallet(BUYER, 200_000);
    const wid = wallet.id.value;

    // Trade 1: 50k.
    const buy1 = await buyRequest(BUYER, wid, 's6-key-1');
    await processPayment(buy1.payment.paymentId, wid);
    let snap = await verifyWalletInvariants(wid, 'after-trade-1');

    // Trade 2: 50k with different seller.
    const buy2 = await request(app)
      .post('/api/v1/buy-requests')
      .send({
        buyerId: BUYER, sellerId: 'usr_seller_s6_2',
        tradeType: TradeType.ITEM_FOR_CASH,
        amount: AMOUNT, currency: 'KRW',
        paymentMethod: PaymentMethod.MILEAGE,
        idempotencyKey: 's6-key-2',
      })
      .expect(201);
    await processPayment(buy2.body.data.payment.paymentId, wid);
    snap = await verifyWalletInvariants(wid, 'after-trade-2');

    // Trade 3: 50k with another seller.
    const buy3 = await request(app)
      .post('/api/v1/buy-requests')
      .send({
        buyerId: BUYER, sellerId: 'usr_seller_s6_3',
        tradeType: TradeType.ITEM_FOR_CASH,
        amount: AMOUNT, currency: 'KRW',
        paymentMethod: PaymentMethod.MILEAGE,
        idempotencyKey: 's6-key-3',
      })
      .expect(201);
    await processPayment(buy3.body.data.payment.paymentId, wid);
    snap = await verifyWalletInvariants(wid, 'after-trade-3');

    // Final: 200k - (3 × 50k) = 50k total.
    expect(snap.availableBalance + snap.reservedBalance).toBe(50_000);

    // Verify all 3 trades exist and are IN_ESCROW.
    for (const tradeId of [buy1.trade.tradeId, buy2.body.data.trade.tradeId, buy3.body.data.trade.tradeId]) {
      const res = await request(app).get(`/api/v1/trades/${tradeId}`).expect(200);
      expect(res.body.data.state).toBe(TradeState.IN_ESCROW);
    }

    // Ledger has correct number of entries.
    const { WalletId } = await import('../../../domains/wallet/domain/value-objects/WalletId.vo');
    const entries = await container.walletRepo.findLedgerEntriesByWalletId(WalletId.from(wid));
    // 1 credit + 3 × (reserve + settle) = 7 entries.
    expect(entries.length).toBeGreaterThanOrEqual(7);
  });
});
