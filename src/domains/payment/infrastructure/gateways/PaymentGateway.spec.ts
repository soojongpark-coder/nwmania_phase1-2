/**
 * Payment gateway unit tests.
 *
 * Covers:
 *   1. PaymentGatewayResolver — register, resolve, multi-provider, error cases.
 *   2. MileagePaymentGateway  — charge success/failure, void, metadata validation,
 *                               channel guard.
 *   3. ExternalPaymentGateway — charge stub behaviour, void not-implemented guard,
 *                               channel guard.
 */

import { v4 as uuidv4 } from 'uuid';
import { PaymentMethod } from '../../domain/enums/PaymentMethod.enum';
import {
  IPaymentGateway,
  ChargeRequest,
  VoidRequest,
  ChargeResult,
  VoidResult,
} from '../../application/gateway/IPaymentGateway';
import {
  IWalletPaymentPort,
  SettleReservationRequest,
  SettleReservationResult,
  ReleaseReservationRequest,
  ReleaseReservationResult,
} from '../../application/ports/IWalletPaymentPort';
import {
  PaymentGatewayResolver,
  GatewayNotRegisteredException,
} from '../../application/services/PaymentGatewayResolver';
import {
  MileagePaymentGateway,
  GatewayChannelMismatchException,
  GatewayMetadataException,
} from './MileagePaymentGateway';
import {
  ExternalPaymentGateway,
  GatewayNotImplementedException,
} from './ExternalPaymentGateway';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeChargeRequest(overrides: Partial<ChargeRequest> = {}): ChargeRequest {
  return {
    transactionId:    uuidv4(),
    paymentRequestId: uuidv4(),
    payerId:          'usr_buyer_001',
    amount:           50_000,
    currency:         'KRW',
    channel:          PaymentMethod.MILEAGE,
    correlationId:    uuidv4(),
    ...overrides,
  };
}

function makeMileageChargeRequest(walletId = uuidv4(), reservationId = uuidv4()): ChargeRequest {
  return makeChargeRequest({
    channel:  PaymentMethod.MILEAGE,
    metadata: { walletId, reservationId },
  });
}

function makeVoidRequest(overrides: Partial<VoidRequest> = {}): VoidRequest {
  return {
    transactionId:    uuidv4(),
    paymentRequestId: uuidv4(),
    pgReference:      null,
    correlationId:    uuidv4(),
    ...overrides,
  };
}

// ─── Stub wallet port ────────────────────────────────────────────────────────

/**
 * Minimal in-memory stub for IWalletPaymentPort.
 * Tests configure settle/release behaviour via the constructor.
 */
class StubWalletPaymentPort implements IWalletPaymentPort {
  private _settleResult: SettleReservationResult;
  private _releaseResult: ReleaseReservationResult;

  readonly settleCallCount: number = 0;
  readonly releaseCallCount: number = 0;

  private _settleCalls: SettleReservationRequest[] = [];
  private _releaseCalls: ReleaseReservationRequest[] = [];

  constructor(
    settleResult: SettleReservationResult   = { status: 'SETTLED' },
    releaseResult: ReleaseReservationResult = { status: 'RELEASED' },
  ) {
    this._settleResult  = settleResult;
    this._releaseResult = releaseResult;
  }

  async settleReservation(request: SettleReservationRequest): Promise<SettleReservationResult> {
    this._settleCalls.push(request);
    return this._settleResult;
  }

  async releaseReservation(request: ReleaseReservationRequest): Promise<ReleaseReservationResult> {
    this._releaseCalls.push(request);
    return this._releaseResult;
  }

  get settleCalls(): ReadonlyArray<SettleReservationRequest>  { return this._settleCalls; }
  get releaseCalls(): ReadonlyArray<ReleaseReservationRequest> { return this._releaseCalls; }

  /** Replace settle result for subsequent calls. */
  setSettleResult(result: SettleReservationResult): void   { this._settleResult = result; }
  setReleaseResult(result: ReleaseReservationResult): void { this._releaseResult = result; }
}

// ─── Stub gateway for resolver tests ────────────────────────────────────────

class StubGateway implements IPaymentGateway {
  constructor(
    public readonly channel: PaymentMethod,
    public readonly providerKey?: string,
  ) {}

  async charge(_r: ChargeRequest): Promise<ChargeResult> {
    return { status: 'SUCCEEDED', pgReference: null };
  }

  async void(_r: VoidRequest): Promise<VoidResult> {
    return { status: 'VOIDED' };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. PaymentGatewayResolver
// ─────────────────────────────────────────────────────────────────────────────

describe('PaymentGatewayResolver', () => {
  let resolver: PaymentGatewayResolver;

  beforeEach(() => {
    resolver = new PaymentGatewayResolver();
  });

  // ─── register() ─────────────────────────────────────────────────────────

  describe('register()', () => {
    it('should register a channel-only gateway', () => {
      const gw = new StubGateway(PaymentMethod.MILEAGE);
      expect(() => resolver.register(gw)).not.toThrow();
    });

    it('should register a provider-keyed gateway', () => {
      const gw = new StubGateway(PaymentMethod.EXTERNAL_PG, 'toss');
      expect(() => resolver.register(gw, 'toss')).not.toThrow();
    });

    it('should use the gateway providerKey when no explicit providerKey is passed', () => {
      const gw = new StubGateway(PaymentMethod.EXTERNAL_PG, 'kakaopay');
      resolver.register(gw); // no explicit providerKey

      const resolved = resolver.resolve(PaymentMethod.EXTERNAL_PG, 'kakaopay');
      expect(resolved).toBe(gw);
    });

    it('should throw when the same channel is registered twice (Tier 1)', () => {
      resolver.register(new StubGateway(PaymentMethod.MILEAGE));
      expect(() => resolver.register(new StubGateway(PaymentMethod.MILEAGE))).toThrow(Error);
    });

    it('should throw when the same channel+providerKey is registered twice (Tier 2)', () => {
      resolver.register(new StubGateway(PaymentMethod.EXTERNAL_PG), 'toss');
      expect(() => resolver.register(new StubGateway(PaymentMethod.EXTERNAL_PG), 'toss')).toThrow(Error);
    });

    it('should allow the same channel to have both Tier 1 and Tier 2 registrations', () => {
      resolver.register(new StubGateway(PaymentMethod.EXTERNAL_PG));         // Tier 1 default
      resolver.register(new StubGateway(PaymentMethod.EXTERNAL_PG), 'toss'); // Tier 2 specific
      expect(resolver.allGateways()).toHaveLength(2);
    });
  });

  // ─── resolve() ──────────────────────────────────────────────────────────

  describe('resolve()', () => {
    it('should resolve a channel-only gateway', () => {
      const gw = new StubGateway(PaymentMethod.MILEAGE);
      resolver.register(gw);

      expect(resolver.resolve(PaymentMethod.MILEAGE)).toBe(gw);
    });

    it('should resolve a provider-keyed gateway when providerKey matches', () => {
      const defaultGw = new StubGateway(PaymentMethod.EXTERNAL_PG);
      const tossGw    = new StubGateway(PaymentMethod.EXTERNAL_PG);
      resolver.register(defaultGw);
      resolver.register(tossGw, 'toss');

      expect(resolver.resolve(PaymentMethod.EXTERNAL_PG, 'toss')).toBe(tossGw);
    });

    it('should fall through to Tier 1 when providerKey is given but not found', () => {
      const defaultGw = new StubGateway(PaymentMethod.EXTERNAL_PG);
      resolver.register(defaultGw);

      // 'kakaopay' not registered — falls through to the channel-only default.
      expect(resolver.resolve(PaymentMethod.EXTERNAL_PG, 'kakaopay')).toBe(defaultGw);
    });

    it('should resolve without providerKey even when provider-keyed gateways exist', () => {
      const defaultGw = new StubGateway(PaymentMethod.EXTERNAL_PG);
      resolver.register(defaultGw);
      resolver.register(new StubGateway(PaymentMethod.EXTERNAL_PG), 'toss');

      expect(resolver.resolve(PaymentMethod.EXTERNAL_PG)).toBe(defaultGw);
    });

    it('should throw GatewayNotRegisteredException for an unregistered channel', () => {
      expect(() => resolver.resolve(PaymentMethod.MILEAGE))
        .toThrow(GatewayNotRegisteredException);
    });

    it('GatewayNotRegisteredException message includes the channel name', () => {
      try {
        resolver.resolve(PaymentMethod.MILEAGE);
        fail('Expected throw');
      } catch (err) {
        expect((err as Error).message).toContain('MILEAGE');
      }
    });

    it('should throw GatewayNotRegisteredException when channel exists in Tier 2 only and no Tier 1', () => {
      // Only provider-keyed registration, no channel-only fallback.
      resolver.register(new StubGateway(PaymentMethod.EXTERNAL_PG), 'toss');

      // Resolve without providerKey — Tier 2 not checked, Tier 1 empty → throw.
      expect(() => resolver.resolve(PaymentMethod.EXTERNAL_PG))
        .toThrow(GatewayNotRegisteredException);
    });
  });

  // ─── isRegistered() ─────────────────────────────────────────────────────

  describe('isRegistered()', () => {
    it('should return true for a registered channel', () => {
      resolver.register(new StubGateway(PaymentMethod.MILEAGE));
      expect(resolver.isRegistered(PaymentMethod.MILEAGE)).toBe(true);
    });

    it('should return false for an unregistered channel', () => {
      expect(resolver.isRegistered(PaymentMethod.MILEAGE)).toBe(false);
    });

    it('should return true for a registered channel+providerKey', () => {
      resolver.register(new StubGateway(PaymentMethod.EXTERNAL_PG), 'toss');
      expect(resolver.isRegistered(PaymentMethod.EXTERNAL_PG, 'toss')).toBe(true);
    });

    it('should return false when providerKey not registered even if channel-only exists', () => {
      resolver.register(new StubGateway(PaymentMethod.EXTERNAL_PG));
      expect(resolver.isRegistered(PaymentMethod.EXTERNAL_PG, 'toss')).toBe(false);
    });
  });

  // ─── allGateways() ──────────────────────────────────────────────────────

  describe('allGateways()', () => {
    it('should return all registered gateways', () => {
      resolver.register(new StubGateway(PaymentMethod.MILEAGE));
      resolver.register(new StubGateway(PaymentMethod.EXTERNAL_PG));
      resolver.register(new StubGateway(PaymentMethod.EXTERNAL_PG), 'toss');

      expect(resolver.allGateways()).toHaveLength(3);
    });

    it('should return empty array when nothing is registered', () => {
      expect(resolver.allGateways()).toHaveLength(0);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. MileagePaymentGateway
// ─────────────────────────────────────────────────────────────────────────────

describe('MileagePaymentGateway', () => {
  let walletPort: StubWalletPaymentPort;
  let gateway: MileagePaymentGateway;

  beforeEach(() => {
    walletPort = new StubWalletPaymentPort();
    gateway    = new MileagePaymentGateway(walletPort);
  });

  it('channel should be MILEAGE', () => {
    expect(gateway.channel).toBe(PaymentMethod.MILEAGE);
  });

  it('providerKey should be undefined', () => {
    expect(gateway.providerKey).toBeUndefined();
  });

  // ─── charge() — success path ─────────────────────────────────────────────

  describe('charge() — success path', () => {
    it('should return SUCCEEDED when settle resolves successfully', async () => {
      const request = makeMileageChargeRequest();
      const result  = await gateway.charge(request);

      expect(result.status).toBe('SUCCEEDED');
    });

    it('should return pgReference as null (mileage has no external reference)', async () => {
      const result = await gateway.charge(makeMileageChargeRequest());

      if (result.status !== 'SUCCEEDED') fail('Expected SUCCEEDED');
      expect(result.pgReference).toBeNull();
    });

    it('should call settleReservation with the walletId from metadata', async () => {
      const walletId      = uuidv4();
      const reservationId = uuidv4();
      await gateway.charge(makeMileageChargeRequest(walletId, reservationId));

      expect(walletPort.settleCalls).toHaveLength(1);
      expect(walletPort.settleCalls[0].walletId).toBe(walletId);
    });

    it('should call settleReservation with the reservationId from metadata', async () => {
      const walletId      = uuidv4();
      const reservationId = uuidv4();
      await gateway.charge(makeMileageChargeRequest(walletId, reservationId));

      expect(walletPort.settleCalls[0].reservationId).toBe(reservationId);
    });

    it('should forward the correlationId to settleReservation', async () => {
      const correlationId = uuidv4();
      await gateway.charge(makeMileageChargeRequest(uuidv4(), uuidv4()));
      // correlationId from the request should be forwarded.
      const request = makeChargeRequest({
        channel:      PaymentMethod.MILEAGE,
        correlationId,
        metadata:     { walletId: uuidv4(), reservationId: uuidv4() },
      });
      walletPort.settleCalls; // reset count check
      await gateway.charge(request);

      const lastCall = walletPort.settleCalls[walletPort.settleCalls.length - 1];
      expect(lastCall.correlationId).toBe(correlationId);
    });

    it('should not call releaseReservation on success', async () => {
      await gateway.charge(makeMileageChargeRequest());
      expect(walletPort.releaseCalls).toHaveLength(0);
    });
  });

  // ─── charge() — failure path ─────────────────────────────────────────────

  describe('charge() — failure path', () => {
    beforeEach(() => {
      walletPort.setSettleResult({ status: 'FAILED', reason: 'insufficient mileage' });
    });

    it('should return FAILED when settle fails', async () => {
      const result = await gateway.charge(makeMileageChargeRequest());
      expect(result.status).toBe('FAILED');
    });

    it('should propagate the wallet failure reason', async () => {
      const result = await gateway.charge(makeMileageChargeRequest());
      if (result.status !== 'FAILED') fail('Expected FAILED');
      expect(result.reason).toBe('insufficient mileage');
    });

    it('should not call releaseReservation on settle failure (caller responsibility)', async () => {
      await gateway.charge(makeMileageChargeRequest());
      expect(walletPort.releaseCalls).toHaveLength(0);
    });
  });

  // ─── charge() — channel guard ────────────────────────────────────────────

  describe('charge() — channel guard', () => {
    it('should throw GatewayChannelMismatchException for non-MILEAGE channel', async () => {
      const request = makeMileageChargeRequest();
      const wrongChannel = { ...request, channel: PaymentMethod.EXTERNAL_PG };

      await expect(gateway.charge(wrongChannel)).rejects.toThrow(GatewayChannelMismatchException);
    });
  });

  // ─── charge() — metadata validation ────────────────────────────────────

  describe('charge() — metadata validation', () => {
    it('should throw GatewayMetadataException when metadata is missing', async () => {
      const request = makeChargeRequest({ channel: PaymentMethod.MILEAGE }); // no metadata
      await expect(gateway.charge(request)).rejects.toThrow(GatewayMetadataException);
    });

    it('should throw GatewayMetadataException when walletId is missing', async () => {
      const request = makeChargeRequest({
        channel:  PaymentMethod.MILEAGE,
        metadata: { reservationId: uuidv4() }, // missing walletId
      });
      await expect(gateway.charge(request)).rejects.toThrow(GatewayMetadataException);
    });

    it('should throw GatewayMetadataException when reservationId is missing', async () => {
      const request = makeChargeRequest({
        channel:  PaymentMethod.MILEAGE,
        metadata: { walletId: uuidv4() }, // missing reservationId
      });
      await expect(gateway.charge(request)).rejects.toThrow(GatewayMetadataException);
    });
  });

  // ─── void() ─────────────────────────────────────────────────────────────

  describe('void()', () => {
    it('should return VOIDED when release succeeds', async () => {
      const request = makeVoidRequest({
        metadata: { walletId: uuidv4(), reservationId: uuidv4() },
      });
      const result = await gateway.void(request);
      expect(result.status).toBe('VOIDED');
    });

    it('should call releaseReservation with walletId and reservationId from metadata', async () => {
      const walletId      = uuidv4();
      const reservationId = uuidv4();
      await gateway.void(makeVoidRequest({ metadata: { walletId, reservationId } }));

      expect(walletPort.releaseCalls).toHaveLength(1);
      expect(walletPort.releaseCalls[0].walletId).toBe(walletId);
      expect(walletPort.releaseCalls[0].reservationId).toBe(reservationId);
    });

    it('should return FAILED when release fails', async () => {
      walletPort.setReleaseResult({ status: 'FAILED', reason: 'reservation already released' });
      const result = await gateway.void(makeVoidRequest({
        metadata: { walletId: uuidv4(), reservationId: uuidv4() },
      }));

      expect(result.status).toBe('FAILED');
      if (result.status === 'FAILED') {
        expect(result.reason).toBe('reservation already released');
      }
    });

    it('should throw GatewayMetadataException when void metadata is missing', async () => {
      await expect(gateway.void(makeVoidRequest())).rejects.toThrow(GatewayMetadataException);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. ExternalPaymentGateway
// ─────────────────────────────────────────────────────────────────────────────

describe('ExternalPaymentGateway', () => {
  let gateway: ExternalPaymentGateway;

  beforeEach(() => {
    gateway = new ExternalPaymentGateway();
  });

  it('channel should be EXTERNAL_PG', () => {
    expect(gateway.channel).toBe(PaymentMethod.EXTERNAL_PG);
  });

  it('providerKey should be undefined (default handler)', () => {
    expect(gateway.providerKey).toBeUndefined();
  });

  // ─── charge() ────────────────────────────────────────────────────────────

  describe('charge()', () => {
    it('should return SUCCEEDED (Phase 1 stub always succeeds)', async () => {
      const request = makeChargeRequest({ channel: PaymentMethod.EXTERNAL_PG });
      const result  = await gateway.charge(request);
      expect(result.status).toBe('SUCCEEDED');
    });

    it('should return a non-null pgReference', async () => {
      const result = await gateway.charge(makeChargeRequest({ channel: PaymentMethod.EXTERNAL_PG }));
      if (result.status !== 'SUCCEEDED') fail('Expected SUCCEEDED');
      expect(result.pgReference).not.toBeNull();
      expect(typeof result.pgReference).toBe('string');
    });

    it('should return a unique pgReference on each call', async () => {
      const r1 = await gateway.charge(makeChargeRequest({ channel: PaymentMethod.EXTERNAL_PG }));
      const r2 = await gateway.charge(makeChargeRequest({ channel: PaymentMethod.EXTERNAL_PG }));
      if (r1.status !== 'SUCCEEDED' || r2.status !== 'SUCCEEDED') fail('Expected SUCCEEDED');
      expect(r1.pgReference).not.toBe(r2.pgReference);
    });

    it('should accept and ignore ExternalPgChargeMetadata', async () => {
      const request = makeChargeRequest({
        channel:  PaymentMethod.EXTERNAL_PG,
        metadata: { pgOrderId: 'order-001', buyerName: 'Test Buyer' },
      });
      const result = await gateway.charge(request);
      expect(result.status).toBe('SUCCEEDED');
    });

    it('should throw GatewayChannelMismatchException for non-EXTERNAL_PG channel', async () => {
      const request = makeChargeRequest({ channel: PaymentMethod.MILEAGE });
      await expect(gateway.charge(request)).rejects.toThrow(GatewayChannelMismatchException);
    });
  });

  // ─── void() ──────────────────────────────────────────────────────────────

  describe('void()', () => {
    it('should throw GatewayNotImplementedException (Phase 1 not implemented)', async () => {
      const request = makeVoidRequest({ pgReference: 'pg-ref-001' });
      await expect(gateway.void(request)).rejects.toThrow(GatewayNotImplementedException);
    });

    it('GatewayNotImplementedException message should mention EXTERNAL_PG and void', async () => {
      try {
        await gateway.void(makeVoidRequest());
        fail('Expected throw');
      } catch (err) {
        expect((err as Error).message).toContain('EXTERNAL_PG');
        expect((err as Error).message.toLowerCase()).toContain('void');
      }
    });
  });

  // ─── Integration: resolver + gateway ──────────────────────────────────────

  describe('integration: resolver + ExternalPaymentGateway', () => {
    it('resolver should dispatch to ExternalPaymentGateway for EXTERNAL_PG channel', async () => {
      const resolver = new PaymentGatewayResolver();
      resolver.register(gateway);

      const resolved = resolver.resolve(PaymentMethod.EXTERNAL_PG);
      const result   = await resolved.charge(makeChargeRequest({ channel: PaymentMethod.EXTERNAL_PG }));

      expect(result.status).toBe('SUCCEEDED');
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. Full resolver + gateways integration
// ─────────────────────────────────────────────────────────────────────────────

describe('Full resolver + both gateways', () => {
  it('should route MILEAGE to MileagePaymentGateway', async () => {
    const walletPort = new StubWalletPaymentPort();
    const resolver   = new PaymentGatewayResolver();

    resolver.register(new MileagePaymentGateway(walletPort));
    resolver.register(new ExternalPaymentGateway());

    const gateway = resolver.resolve(PaymentMethod.MILEAGE);
    const result  = await gateway.charge(makeMileageChargeRequest());

    expect(result.status).toBe('SUCCEEDED');
    if (result.status === 'SUCCEEDED') expect(result.pgReference).toBeNull(); // MILEAGE has no external reference
    expect(walletPort.settleCalls).toHaveLength(1);
  });

  it('should route EXTERNAL_PG to ExternalPaymentGateway', async () => {
    const resolver = new PaymentGatewayResolver();
    resolver.register(new MileagePaymentGateway(new StubWalletPaymentPort()));
    resolver.register(new ExternalPaymentGateway());

    const gateway = resolver.resolve(PaymentMethod.EXTERNAL_PG);
    const result  = await gateway.charge(makeChargeRequest({ channel: PaymentMethod.EXTERNAL_PG }));

    expect(result.status).toBe('SUCCEEDED');
    if (result.status === 'SUCCEEDED') {
      expect(result.pgReference).toMatch(/^stub-pg-ref-/);
    }
  });

  it('should dispatch to correct provider-keyed gateway when providerKey is given', async () => {
    const resolver     = new PaymentGatewayResolver();
    const defaultGw    = new ExternalPaymentGateway();
    const tossGw       = new StubGateway(PaymentMethod.EXTERNAL_PG, 'toss');
    resolver.register(defaultGw);
    resolver.register(tossGw, 'toss');

    expect(resolver.resolve(PaymentMethod.EXTERNAL_PG)).toBe(defaultGw);
    expect(resolver.resolve(PaymentMethod.EXTERNAL_PG, 'toss')).toBe(tossGw);
  });
});
