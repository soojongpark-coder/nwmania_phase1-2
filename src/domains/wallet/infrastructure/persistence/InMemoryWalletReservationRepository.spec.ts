/**
 * InMemoryWalletReservationRepository — unit tests.
 *
 * Verifies:
 *   1. save() — insert new, update existing (status change).
 *   2. findById() — happy path and miss.
 *   3. findByWalletId() — with and without status filter, ordering.
 *   4. findByReference() — by referenceId + referenceType.
 *   5. findExpiredActive() — only ACTIVE reservations past expiresAt.
 *   6. countActiveByWalletId().
 *   7. Deep-clone isolation — mutating a loaded entity doesn't affect the store.
 *   8. Test helpers: seed(), size, clear().
 */
import { InMemoryWalletReservationRepository } from './InMemoryWalletReservationRepository';
import { WalletReservation } from '../../domain/entities/WalletReservation.entity';
import { WalletId } from '../../domain/value-objects/WalletId.vo';
import { Money } from '../../domain/value-objects/Money.vo';
import { ReservationStatus } from '../../domain/enums/ReservationStatus.enum';
import { v4 as uuidv4 } from 'uuid';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const KRW = (n: number) => Money.of(n, 'KRW');

const WALLET_ID  = WalletId.from('550e8400-e29b-41d4-8888-446655440001');
const WALLET_ID2 = WalletId.from('550e8400-e29b-41d4-8888-446655440002');

function makeReservation(overrides: {
  id?: string;
  walletId?: WalletId;
  amount?: number;
  referenceId?: string;
  referenceType?: string;
  expiresAt?: Date;
} = {}): WalletReservation {
  return WalletReservation.create({
    id:            overrides.id           ?? uuidv4(),
    walletId:      (overrides.walletId    ?? WALLET_ID).value,
    amount:        KRW(overrides.amount   ?? 10_000),
    referenceId:   overrides.referenceId  ?? 'trd_1',
    referenceType: overrides.referenceType ?? 'trade',
    expiresAt:     overrides.expiresAt,
  });
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo: InMemoryWalletReservationRepository;

beforeEach(() => {
  repo = new InMemoryWalletReservationRepository();
});

// ─── save() ───────────────────────────────────────────────────────────────────

describe('save()', () => {
  it('should insert a new reservation', async () => {
    const r = makeReservation();
    await repo.save(r);
    expect(repo.size).toBe(1);
  });

  it('should overwrite (update) an existing reservation with the same ID', async () => {
    const r = makeReservation();
    await repo.save(r);

    r.release();
    await repo.save(r);

    const loaded = await repo.findById(r.id);
    expect(loaded!.status).toBe(ReservationStatus.RELEASED);
    expect(repo.size).toBe(1); // not a second entry
  });
});

// ─── findById() ───────────────────────────────────────────────────────────────

describe('findById()', () => {
  it('should find a reservation by ID', async () => {
    const r = makeReservation();
    await repo.save(r);

    const found = await repo.findById(r.id);
    expect(found).toBeDefined();
    expect(found!.id).toBe(r.id);
    expect(found!.status).toBe(ReservationStatus.ACTIVE);
  });

  it('should return undefined for an unknown ID', async () => {
    const result = await repo.findById(uuidv4());
    expect(result).toBeUndefined();
  });
});

// ─── findByWalletId() ─────────────────────────────────────────────────────────

describe('findByWalletId()', () => {
  it('should return all reservations for the wallet when no status filter', async () => {
    const active   = makeReservation({ walletId: WALLET_ID });
    const released = makeReservation({ walletId: WALLET_ID });
    released.release();
    await repo.save(active);
    await repo.save(released);

    const all = await repo.findByWalletId(WALLET_ID);
    expect(all).toHaveLength(2);
  });

  it('should filter by status when provided', async () => {
    const active   = makeReservation({ walletId: WALLET_ID });
    const released = makeReservation({ walletId: WALLET_ID });
    released.release();
    await repo.save(active);
    await repo.save(released);

    const activeOnly = await repo.findByWalletId(WALLET_ID, ReservationStatus.ACTIVE);
    expect(activeOnly).toHaveLength(1);
    expect(activeOnly[0].status).toBe(ReservationStatus.ACTIVE);
  });

  it('should not return reservations for a different wallet', async () => {
    await repo.save(makeReservation({ walletId: WALLET_ID }));
    await repo.save(makeReservation({ walletId: WALLET_ID2 }));

    const result = await repo.findByWalletId(WALLET_ID);
    expect(result).toHaveLength(1);
    expect(result[0].walletId).toBe(WALLET_ID.value);
  });

  it('should return empty array when wallet has no reservations', async () => {
    const result = await repo.findByWalletId(WALLET_ID);
    expect(result).toHaveLength(0);
  });
});

// ─── findByReference() ────────────────────────────────────────────────────────

describe('findByReference()', () => {
  it('should find a reservation by referenceId and referenceType', async () => {
    await repo.save(makeReservation({ referenceId: 'trd_abc', referenceType: 'trade' }));
    await repo.save(makeReservation({ referenceId: 'ord_xyz', referenceType: 'order' }));

    const results = await repo.findByReference('trd_abc', 'trade');
    expect(results).toHaveLength(1);
    expect(results[0].referenceId).toBe('trd_abc');
  });

  it('should not match referenceId with wrong referenceType', async () => {
    await repo.save(makeReservation({ referenceId: 'ref_1', referenceType: 'trade' }));
    const result = await repo.findByReference('ref_1', 'order');
    expect(result).toHaveLength(0);
  });

  it('should return multiple reservations for the same reference (e.g. partial holds)', async () => {
    await repo.save(makeReservation({ referenceId: 'trd_1', referenceType: 'trade', walletId: WALLET_ID }));
    await repo.save(makeReservation({ referenceId: 'trd_1', referenceType: 'trade', walletId: WALLET_ID2 }));

    const results = await repo.findByReference('trd_1', 'trade');
    expect(results).toHaveLength(2);
  });

  it('should return empty array when no match exists', async () => {
    const result = await repo.findByReference('nonexistent', 'trade');
    expect(result).toHaveLength(0);
  });

  it('should return both active and terminal reservations for the reference', async () => {
    const active   = makeReservation({ referenceId: 'trd_1', referenceType: 'trade' });
    const settled  = makeReservation({ referenceId: 'trd_1', referenceType: 'trade' });
    settled.settle();
    await repo.save(active);
    await repo.save(settled);

    const results = await repo.findByReference('trd_1', 'trade');
    expect(results).toHaveLength(2);
  });
});

// ─── findExpiredActive() ──────────────────────────────────────────────────────

describe('findExpiredActive()', () => {
  it('should return ACTIVE reservations whose expiresAt is in the past', async () => {
    const past = new Date(Date.now() - 60_000); // 1 minute ago
    const r = makeReservation({ expiresAt: past });
    await repo.save(r);

    const results = await repo.findExpiredActive(new Date());
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe(r.id);
  });

  it('should NOT return reservations with future expiresAt', async () => {
    const future = new Date(Date.now() + 60_000);
    await repo.save(makeReservation({ expiresAt: future }));

    const results = await repo.findExpiredActive(new Date());
    expect(results).toHaveLength(0);
  });

  it('should NOT return reservations without expiresAt', async () => {
    await repo.save(makeReservation({ expiresAt: undefined }));

    const results = await repo.findExpiredActive(new Date());
    expect(results).toHaveLength(0);
  });

  it('should NOT return already-settled reservations past their expiresAt', async () => {
    const past = new Date(Date.now() - 60_000);
    const r = makeReservation({ expiresAt: past });
    r.settle();
    await repo.save(r);

    const results = await repo.findExpiredActive(new Date());
    expect(results).toHaveLength(0);
  });

  it('should return results ordered oldest reservedAt first (job processing order)', async () => {
    const past = new Date(Date.now() - 60_000);
    const r1 = makeReservation({ expiresAt: past });
    await repo.save(r1);
    await new Promise((res) => setTimeout(res, 2));
    const r2 = makeReservation({ expiresAt: past });
    await repo.save(r2);

    const results = await repo.findExpiredActive(new Date());
    expect(results[0].id).toBe(r1.id);
    expect(results[1].id).toBe(r2.id);
  });
});

// ─── countActiveByWalletId() ──────────────────────────────────────────────────

describe('countActiveByWalletId()', () => {
  it('should count ACTIVE reservations for the wallet', async () => {
    await repo.save(makeReservation({ walletId: WALLET_ID }));
    await repo.save(makeReservation({ walletId: WALLET_ID }));
    expect(await repo.countActiveByWalletId(WALLET_ID)).toBe(2);
  });

  it('should not count terminal reservations', async () => {
    const r = makeReservation({ walletId: WALLET_ID });
    r.release();
    await repo.save(r);
    expect(await repo.countActiveByWalletId(WALLET_ID)).toBe(0);
  });

  it('should return 0 for a wallet with no reservations', async () => {
    expect(await repo.countActiveByWalletId(WALLET_ID)).toBe(0);
  });
});

// ─── Deep-clone isolation ─────────────────────────────────────────────────────

describe('deep-clone isolation', () => {
  it('mutating a loaded reservation should not affect the stored snapshot', async () => {
    const r = makeReservation();
    await repo.save(r);

    const loaded = await repo.findById(r.id);
    loaded!.settle(); // mutate in memory, no save

    const reloaded = await repo.findById(r.id);
    expect(reloaded!.status).toBe(ReservationStatus.ACTIVE);
  });
});

// ─── Test helpers ─────────────────────────────────────────────────────────────

describe('test helpers', () => {
  it('seed() should store a reservation for inspection', () => {
    const r = makeReservation();
    repo.seed(r);
    expect(repo.size).toBe(1);
  });

  it('size should reflect the total number of reservations', async () => {
    await repo.save(makeReservation());
    await repo.save(makeReservation());
    expect(repo.size).toBe(2);
  });

  it('clear() should remove all reservations', async () => {
    await repo.save(makeReservation());
    repo.clear();
    expect(repo.size).toBe(0);
  });
});
