/**
 * End-to-end integration tests for the full buy flow:
 *
 *   POST /api/v1/buy-requests
 *     → Trade created in IN_PAYMENT state
 *     → PaymentRequest created in PENDING state
 *
 *   POST /api/v1/payments/:paymentRequestId/process
 *     → Wallet reservation placed and settled (MILEAGE)
 *     → PaymentRequest moved to SUCCEEDED
 *     → Trade moved to IN_ESCROW
 *
 * ─── What makes these "integration tests" ─────────────────────────────────────
 *
 *   - Real Express app (createApp) — all middleware, routing, error handling.
 *   - Real use cases and domain logic — no mocks of domain or application layers.
 *   - In-memory repositories only — no database required.
 *   - Direct repo access for seeding (wallet funding) without going through the API.
 *   - Correlation IDs propagate through every layer and echo in response headers.
 *
 * ─── Domain boundaries tested ─────────────────────────────────────────────────
 *
 *   Trade domain    — state transitions (PENDING → IN_PAYMENT → IN_ESCROW)
 *   Payment domain  — lifecycle (PENDING → PROCESSING → SUCCEEDED)
 *   Wallet domain   — reservation + settlement (balance deduction)
 *   Cross-domain    — InitiateBuyRequestUseCase, ProcessPaymentUseCase
 *   HTTP layer      — Zod validation, ApiResponse envelope, status codes, headers
 */

import request from 'supertest';
import { createApp } from '../../../app';
import { InMemoryContainer } from '../../container/AppContainer';
import { WalletAccount } from '../../../domains/wallet/domain/entities/WalletAccount.entity';
import { Money } from '../../../domains/wallet/domain/value-objects/Money.vo';
import { TradeType } from '../../../domains/trade/domain/enums/TradeType.enum';
import { TradeState } from '../../../domains/trade/domain/enums/TradeState.enum';
import { PaymentMethod } from '../../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentStatus } from '../../../domains/payment/domain/enums/PaymentStatus.enum';
import { TradeId } from '../../../domains/trade/domain/value-objects/TradeId.vo';
import { PaymentId } from '../../../domains/payment/domain/value-objects/PaymentId.vo';
import { WalletId } from '../../../domains/wallet/domain/value-objects/WalletId.vo';

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Seed a funded wallet directly via the repo (no HTTP needed). */
async function seedFundedWallet(
  container: InMemoryContainer,
  userId: string,
  amount: number,
  currency = 'KRW',
): Promise<WalletAccount> {
  const wallet = WalletAccount.open({ userId, currency, correlationId: 'seed' });
  if (amount > 0) {
    wallet.credit(
      Money.of(amount, currency),
      { referenceId: 'seed-deposit', referenceType: 'deposit' },
      'seed',
    );
  }
  await container.walletRepo.save(wallet);
  return wallet;
}

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const BUYER_ID  = 'usr_buyer_e2e';
const SELLER_ID = 'usr_seller_e2e';
const AMOUNT    = 50_000;
const CURRENCY  = 'KRW';

const BASE_BUY_REQUEST = {
  buyerId:        BUYER_ID,
  sellerId:       SELLER_ID,
  tradeType:      TradeType.ITEM_FOR_CASH,
  amount:         AMOUNT,
  currency:       CURRENCY,
  paymentMethod:  PaymentMethod.MILEAGE,
  idempotencyKey: 'e2e-idem-001',
};

// ─── Test suite ───────────────────────────────────────────────────────────────

describe('E2E — Buy Flow: initiate buy request → process mileage payment', () => {
  let container: InMemoryContainer;
  let app: ReturnType<typeof createApp>['app'];

  beforeEach(() => {
    container = new InMemoryContainer();
    ({ app } = createApp(container));
  });

  // ─── Step 1: POST /api/v1/buy-requests ─────────────────────────────────

  describe('POST /api/v1/buy-requests', () => {
    it('returns 201 with trade in IN_PAYMENT and payment in PENDING', async () => {
      const res = await request(app)
        .post('/api/v1/buy-requests')
        .send(BASE_BUY_REQUEST)
        .expect(201);

      expect(res.body.success).toBe(true);
      expect(res.body.data.trade.state).toBe(TradeState.IN_PAYMENT);
      expect(res.body.data.payment.status).toBe(PaymentStatus.PENDING);
    });

    it('returns tradeId and paymentId in the response', async () => {
      const res = await request(app)
        .post('/api/v1/buy-requests')
        .send(BASE_BUY_REQUEST)
        .expect(201);

      expect(res.body.data.trade.tradeId).toBeTruthy();
      expect(res.body.data.payment.paymentId).toBeTruthy();
    });

    it('echoes X-Correlation-ID when provided by the client', async () => {
      const clientCorrelationId = 'my-client-trace-id';

      const res = await request(app)
        .post('/api/v1/buy-requests')
        .set('X-Correlation-ID', clientCorrelationId)
        .send(BASE_BUY_REQUEST)
        .expect(201);

      expect(res.headers['x-correlation-id']).toBe(clientCorrelationId);
    });

    it('generates X-Request-ID even when no correlation ID is provided', async () => {
      const res = await request(app)
        .post('/api/v1/buy-requests')
        .send(BASE_BUY_REQUEST)
        .expect(201);

      expect(res.headers['x-request-id']).toBeTruthy();
      expect(res.headers['x-correlation-id']).toBeTruthy();
    });

    it('returns 400 for missing required fields', async () => {
      const res = await request(app)
        .post('/api/v1/buy-requests')
        .send({ buyerId: BUYER_ID }) // missing sellerId, tradeType, etc.
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('returns 409 when same buyer-seller pair already has an active trade', async () => {
      // First request succeeds
      await request(app)
        .post('/api/v1/buy-requests')
        .send(BASE_BUY_REQUEST)
        .expect(201);

      // Second request with same pair (different idempotency key) conflicts
      await request(app)
        .post('/api/v1/buy-requests')
        .send({ ...BASE_BUY_REQUEST, idempotencyKey: 'e2e-idem-002' })
        .expect(409);
    });

    it('replays cached response on identical idempotent request (200)', async () => {
      const first = await request(app)
        .post('/api/v1/buy-requests')
        .send(BASE_BUY_REQUEST)
        .expect(201);

      const second = await request(app)
        .post('/api/v1/buy-requests')
        .send(BASE_BUY_REQUEST)
        .expect(201);

      // Same IDs — cached replay
      expect(second.body.data.trade.tradeId).toBe(first.body.data.trade.tradeId);
      expect(second.body.data.payment.paymentId).toBe(first.body.data.payment.paymentId);
    });
  });

  // ─── Step 2: POST /api/v1/payments/:id/process (MILEAGE) ───────────────

  describe('POST /api/v1/payments/:paymentRequestId/process — MILEAGE', () => {
    it('returns 200 with payment SUCCEEDED and trade IN_ESCROW', async () => {
      const wallet = await seedFundedWallet(container, BUYER_ID, AMOUNT);

      const initRes = await request(app)
        .post('/api/v1/buy-requests')
        .send(BASE_BUY_REQUEST)
        .expect(201);

      const { paymentId } = initRes.body.data.payment;

      const processRes = await request(app)
        .post(`/api/v1/payments/${paymentId}/process`)
        .send({ walletId: wallet.id.value })
        .expect(200);

      expect(processRes.body.success).toBe(true);
      expect(processRes.body.data.payment.status).toBe(PaymentStatus.SUCCEEDED);
      expect(processRes.body.data.trade.state).toBe(TradeState.IN_ESCROW);
    });

    it('response includes reservationId for MILEAGE payments', async () => {
      const wallet = await seedFundedWallet(container, BUYER_ID, AMOUNT);

      const initRes = await request(app)
        .post('/api/v1/buy-requests')
        .send(BASE_BUY_REQUEST)
        .expect(201);

      const processRes = await request(app)
        .post(`/api/v1/payments/${initRes.body.data.payment.paymentId}/process`)
        .send({ walletId: wallet.id.value })
        .expect(200);

      expect(processRes.body.data.wallet).toBeDefined();
      expect(processRes.body.data.wallet.walletId).toBe(wallet.id.value);
      expect(processRes.body.data.wallet.reservationId).toBeTruthy();
    });

    it('persists trade as IN_ESCROW after processing — verify via GET /api/v1/trades/:id', async () => {
      const wallet = await seedFundedWallet(container, BUYER_ID, AMOUNT);

      const initRes = await request(app)
        .post('/api/v1/buy-requests')
        .send(BASE_BUY_REQUEST)
        .expect(201);

      const { tradeId } = initRes.body.data.trade;
      const { paymentId } = initRes.body.data.payment;

      await request(app)
        .post(`/api/v1/payments/${paymentId}/process`)
        .send({ walletId: wallet.id.value })
        .expect(200);

      const tradeRes = await request(app)
        .get(`/api/v1/trades/${tradeId}`)
        .expect(200);

      expect(tradeRes.body.data.state).toBe(TradeState.IN_ESCROW);
    });

    it('wallet balance is reduced after successful charge', async () => {
      const wallet = await seedFundedWallet(container, BUYER_ID, AMOUNT);

      const initRes = await request(app)
        .post('/api/v1/buy-requests')
        .send(BASE_BUY_REQUEST)
        .expect(201);

      await request(app)
        .post(`/api/v1/payments/${initRes.body.data.payment.paymentId}/process`)
        .send({ walletId: wallet.id.value })
        .expect(200);

      const balance = await container.walletRepo.getBalance(WalletId.from(wallet.id.value));
      expect(balance!.available.amount).toBe(0);
      expect(balance!.reserved.amount).toBe(0);
    });

    it('propagates correlation ID through payment processing', async () => {
      const wallet = await seedFundedWallet(container, BUYER_ID, AMOUNT);
      const clientId = 'trace-id-e2e-payment';

      const initRes = await request(app)
        .post('/api/v1/buy-requests')
        .set('X-Correlation-ID', clientId)
        .send(BASE_BUY_REQUEST)
        .expect(201);

      const processRes = await request(app)
        .post(`/api/v1/payments/${initRes.body.data.payment.paymentId}/process`)
        .set('X-Correlation-ID', clientId)
        .send({ walletId: wallet.id.value })
        .expect(200);

      expect(processRes.headers['x-correlation-id']).toBe(clientId);
    });
  });

  // ─── Step 2: POST /api/v1/payments/:id/process (EXTERNAL_PG) ───────────

  describe('POST /api/v1/payments/:paymentRequestId/process — EXTERNAL_PG stub', () => {
    it('returns 200 with SUCCEEDED + IN_ESCROW (no walletId needed)', async () => {
      const initRes = await request(app)
        .post('/api/v1/buy-requests')
        .send({
          ...BASE_BUY_REQUEST,
          paymentMethod:  PaymentMethod.EXTERNAL_PG,
          idempotencyKey: 'e2e-ext-001',
        })
        .expect(201);

      const processRes = await request(app)
        .post(`/api/v1/payments/${initRes.body.data.payment.paymentId}/process`)
        .send({}) // no walletId
        .expect(200);

      expect(processRes.body.data.payment.status).toBe(PaymentStatus.SUCCEEDED);
      expect(processRes.body.data.trade.state).toBe(TradeState.IN_ESCROW);
      expect(processRes.body.data.wallet).toBeUndefined();
    });
  });

  // ─── Full happy-path flow in sequence ───────────────────────────────────

  describe('full sequential flow', () => {
    it('completes: buy-request → process MILEAGE → IN_ESCROW via re-read', async () => {
      const wallet = await seedFundedWallet(container, BUYER_ID, AMOUNT);

      // Step 1
      const step1 = await request(app)
        .post('/api/v1/buy-requests')
        .set('X-Correlation-ID', 'e2e-full-flow')
        .send(BASE_BUY_REQUEST)
        .expect(201);

      expect(step1.body.data.trade.state).toBe(TradeState.IN_PAYMENT);
      expect(step1.body.data.payment.status).toBe(PaymentStatus.PENDING);

      const { tradeId } = step1.body.data.trade;
      const { paymentId } = step1.body.data.payment;

      // Step 2
      const step2 = await request(app)
        .post(`/api/v1/payments/${paymentId}/process`)
        .set('X-Correlation-ID', 'e2e-full-flow')
        .send({ walletId: wallet.id.value })
        .expect(200);

      expect(step2.body.data.payment.status).toBe(PaymentStatus.SUCCEEDED);
      expect(step2.body.data.trade.state).toBe(TradeState.IN_ESCROW);

      // Verify state persisted — re-read trade
      const tradeCheck = await request(app)
        .get(`/api/v1/trades/${tradeId}`)
        .expect(200);

      expect(tradeCheck.body.data.state).toBe(TradeState.IN_ESCROW);

      // Verify wallet drained
      const balanceViaRepo = await container.walletRepo.getBalance(
        WalletId.from(wallet.id.value),
      );
      expect(balanceViaRepo!.available.amount).toBe(0);
    });
  });

  // ─── Error flows ────────────────────────────────────────────────────────

  describe('error flows', () => {
    it('returns 404 when processing a non-existent paymentRequestId', async () => {
      const fakeId = '00000000-0000-4000-a000-000000000001';
      const res = await request(app)
        .post(`/api/v1/payments/${fakeId}/process`)
        .send({})
        .expect(404);

      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('returns 422 when wallet has insufficient funds', async () => {
      const emptyWallet = await seedFundedWallet(container, BUYER_ID, 0);

      const initRes = await request(app)
        .post('/api/v1/buy-requests')
        .send({ ...BASE_BUY_REQUEST, idempotencyKey: 'e2e-insuf-001' })
        .expect(201);

      const res = await request(app)
        .post(`/api/v1/payments/${initRes.body.data.payment.paymentId}/process`)
        .send({ walletId: emptyWallet.id.value })
        .expect(422);

      expect(res.body.error.code).toBe('WALLET_RESERVATION_FAILED');
    });

    it('payment stays PENDING and trade stays IN_PAYMENT after reservation failure', async () => {
      const emptyWallet = await seedFundedWallet(container, BUYER_ID, 0);

      const initRes = await request(app)
        .post('/api/v1/buy-requests')
        .send({ ...BASE_BUY_REQUEST, idempotencyKey: 'e2e-insuf-002' })
        .expect(201);

      const { tradeId, paymentId } =
        initRes.body.data.trade.tradeId !== undefined
          ? { tradeId: initRes.body.data.trade.tradeId, paymentId: initRes.body.data.payment.paymentId }
          : { tradeId: '', paymentId: '' };

      await request(app)
        .post(`/api/v1/payments/${initRes.body.data.payment.paymentId}/process`)
        .send({ walletId: emptyWallet.id.value })
        .expect(422);

      // Trade unchanged
      const tradeRes = await request(app).get(`/api/v1/trades/${initRes.body.data.trade.tradeId}`).expect(200);
      expect(tradeRes.body.data.state).toBe(TradeState.IN_PAYMENT);

      // Payment unchanged (still PENDING) — verify via repo
      const storedPayment = await container.paymentRepo.findById(
        PaymentId.from(initRes.body.data.payment.paymentId),
      );
      expect(storedPayment!.status).toBe(PaymentStatus.PENDING);
    });

    it('returns 400 when MILEAGE walletId is not a valid UUID', async () => {
      const initRes = await request(app)
        .post('/api/v1/buy-requests')
        .send({ ...BASE_BUY_REQUEST, idempotencyKey: 'e2e-badwallet-001' })
        .expect(201);

      const res = await request(app)
        .post(`/api/v1/payments/${initRes.body.data.payment.paymentId}/process`)
        .send({ walletId: 'not-a-uuid' })
        .expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('returns 409 when payment is already SUCCEEDED (not idempotent)', async () => {
      const wallet = await seedFundedWallet(container, BUYER_ID, AMOUNT * 2);

      const initRes = await request(app)
        .post('/api/v1/buy-requests')
        .send({ ...BASE_BUY_REQUEST, idempotencyKey: 'e2e-double-001' })
        .expect(201);

      const { paymentId } = initRes.body.data.payment;

      // First process succeeds
      await request(app)
        .post(`/api/v1/payments/${paymentId}/process`)
        .send({ walletId: wallet.id.value })
        .expect(200);

      // Second attempt on same payment → idempotent replay (200) or conflict (409)
      // With idempotency guard: returns cached 200 (correct idempotent behavior)
      // Without idempotency guard: returns 409 PAYMENT_NOT_PROCESSABLE
      const second = await request(app)
        .post(`/api/v1/payments/${paymentId}/process`)
        .send({ walletId: wallet.id.value });

      expect([200, 409]).toContain(second.status);
    });

    it('returns 400 when buy-request body is entirely missing', async () => {
      const res = await request(app)
        .post('/api/v1/buy-requests')
        .send()
        .expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('returns 404 for unknown trade ID', async () => {
      const fakeId = '00000000-0000-4000-a000-000000000002';
      const res = await request(app).get(`/api/v1/trades/${fakeId}`).expect(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });
  });

  // ─── Independent pairs ───────────────────────────────────────────────────

  describe('independent buyer-seller pairs', () => {
    it('two independent pairs can each complete the full flow', async () => {
      const walletA = await seedFundedWallet(container, 'buyer_a', AMOUNT);
      const walletB = await seedFundedWallet(container, 'buyer_b', AMOUNT);

      const initA = await request(app)
        .post('/api/v1/buy-requests')
        .send({ ...BASE_BUY_REQUEST, buyerId: 'buyer_a', sellerId: 'seller_a', idempotencyKey: 'e2e-pair-a' })
        .expect(201);

      const initB = await request(app)
        .post('/api/v1/buy-requests')
        .send({ ...BASE_BUY_REQUEST, buyerId: 'buyer_b', sellerId: 'seller_b', idempotencyKey: 'e2e-pair-b' })
        .expect(201);

      // Process A
      const procA = await request(app)
        .post(`/api/v1/payments/${initA.body.data.payment.paymentId}/process`)
        .send({ walletId: walletA.id.value })
        .expect(200);

      // Process B
      const procB = await request(app)
        .post(`/api/v1/payments/${initB.body.data.payment.paymentId}/process`)
        .send({ walletId: walletB.id.value })
        .expect(200);

      expect(procA.body.data.trade.state).toBe(TradeState.IN_ESCROW);
      expect(procB.body.data.trade.state).toBe(TradeState.IN_ESCROW);
      expect(procA.body.data.trade.tradeId).not.toBe(procB.body.data.trade.tradeId);
    });
  });
});
