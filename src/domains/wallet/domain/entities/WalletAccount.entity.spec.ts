/**
 * WalletAccount aggregate root — unit tests.
 *
 * Pure domain tests — no repositories, no HTTP, no infrastructure.
 *
 * Covers:
 *   1. open()                — creation, initial state, domain event.
 *   2. credit()              — happy path, frozen/closed guard, event, ledger entry.
 *   3. debit()               — happy path, insufficient funds, frozen guard.
 *   4. reserve()             — happy path, insufficient funds, duplicate ID guard.
 *   5. releaseReservation()  — returns funds to available, non-active guard.
 *   6. settleReservation()   — removes funds, non-active guard.
 *   7. freeze() / unfreeze() — status transitions and guards.
 *   8. close()               — happy path, non-zero balance guard, active reservation guard.
 *   9. Ledger entries        — every balance operation creates exactly one entry.
 *  10. Domain events         — every operation raises exactly one event.
 *  11. Snapshot / reconstitute — round-trip fidelity.
 */
import { WalletAccount } from './WalletAccount.entity';
import { Money } from '../value-objects/Money.vo';
import { WalletStatus } from '../enums/WalletStatus.enum';
import { LedgerEntryType } from '../enums/LedgerEntryType.enum';
import { ReservationStatus } from '../enums/ReservationStatus.enum';
import { InsufficientFundsException } from '../exceptions/InsufficientFundsException';
import { WalletNotOperableException } from '../exceptions/WalletNotOperableException';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import {
  WalletOpened,
  WalletCredited,
  WalletDebited,
  WalletReservationCreated,
  WalletReservationReleased,
  WalletReservationSettled,
  WalletFrozen,
  WalletUnfrozen,
  WalletClosed,
} from '../events/WalletEvents';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CID = 'corr-test';

function openWallet(currency = 'KRW'): WalletAccount {
  const w = WalletAccount.open({ userId: 'usr_1', currency, correlationId: CID });
  w.pullDomainEvents();    // drain the WalletOpened event
  return w;
}

function KRW(n: number) { return Money.of(n, 'KRW'); }

// ─── WalletAccount.open ───────────────────────────────────────────────────────

describe('WalletAccount.open', () => {
  it('should start ACTIVE with zero balance', () => {
    const wallet = WalletAccount.open({ userId: 'usr_1', currency: 'KRW', correlationId: CID });
    expect(wallet.status).toBe(WalletStatus.ACTIVE);
    expect(wallet.balance.available.isZero).toBe(true);
    expect(wallet.balance.reserved.isZero).toBe(true);
  });

  it('should assign a non-empty UUID id', () => {
    const wallet = WalletAccount.open({ userId: 'usr_1', currency: 'KRW', correlationId: CID });
    expect(wallet.id.value).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('should store the userId and currency', () => {
    const wallet = WalletAccount.open({ userId: 'usr_buyer', currency: 'KRW', correlationId: CID });
    expect(wallet.userId).toBe('usr_buyer');
    expect(wallet.currency).toBe('KRW');
  });

  it('should raise a WalletOpened event', () => {
    const wallet = WalletAccount.open({ userId: 'usr_1', currency: 'KRW', correlationId: CID });
    const events = wallet.peekDomainEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(WalletOpened);
  });

  it('should throw when userId is empty', () => {
    expect(() => WalletAccount.open({ userId: '', currency: 'KRW', correlationId: CID }))
      .toThrow(DomainInvariantException);
  });
});

// ─── credit ───────────────────────────────────────────────────────────────────

describe('WalletAccount#credit', () => {
  it('should increase available balance', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    expect(wallet.balance.available.amount).toBe(50_000);
    expect(wallet.balance.reserved.isZero).toBe(true);
  });

  it('should accumulate multiple credits', () => {
    const wallet = openWallet();
    wallet.credit(KRW(10_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.credit(KRW(5_000),  { referenceId: 'dep_2', referenceType: 'deposit' }, CID);
    expect(wallet.balance.available.amount).toBe(15_000);
  });

  it('should raise a WalletCredited event', () => {
    const wallet = openWallet();
    wallet.credit(KRW(10_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    const events = wallet.peekDomainEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(WalletCredited);
    expect((events[0] as WalletCredited).amount).toBe(10_000);
  });

  it('should create a CREDIT ledger entry', () => {
    const wallet = openWallet();
    wallet.credit(KRW(10_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    const entries = wallet.peekNewLedgerEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].type).toBe(LedgerEntryType.CREDIT);
    expect(entries[0].amount.amount).toBe(10_000);
    expect(entries[0].availableBalanceAfter.amount).toBe(10_000);
  });

  it('should throw WalletNotOperableException when FROZEN', () => {
    const wallet = openWallet();
    wallet.freeze('risk hold', CID);
    wallet.pullDomainEvents();
    expect(() => wallet.credit(KRW(1_000), { referenceId: 'x', referenceType: 'x' }, CID))
      .toThrow(WalletNotOperableException);
  });

  it('should throw WalletNotOperableException when CLOSED', () => {
    const wallet = openWallet();
    wallet.close(CID);
    wallet.pullDomainEvents();
    expect(() => wallet.credit(KRW(1_000), { referenceId: 'x', referenceType: 'x' }, CID))
      .toThrow(WalletNotOperableException);
  });

  it('should throw on currency mismatch', () => {
    const wallet = openWallet('KRW');
    expect(() => wallet.credit(Money.of(100, 'USD'), { referenceId: 'x', referenceType: 'x' }, CID))
      .toThrow(DomainInvariantException);
  });

  it('should throw on zero amount', () => {
    const wallet = openWallet();
    expect(() => wallet.credit(KRW(0), { referenceId: 'x', referenceType: 'x' }, CID))
      .toThrow(DomainInvariantException);
  });
});

// ─── debit ────────────────────────────────────────────────────────────────────

describe('WalletAccount#debit', () => {
  it('should decrease available balance', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.pullDomainEvents();
    wallet.debit(KRW(20_000), { referenceId: 'wd_1', referenceType: 'withdrawal' }, CID);
    expect(wallet.balance.available.amount).toBe(30_000);
  });

  it('should raise a WalletDebited event', () => {
    const wallet = openWallet();
    wallet.credit(KRW(10_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.pullDomainEvents();
    wallet.debit(KRW(5_000), { referenceId: 'wd_1', referenceType: 'withdrawal' }, CID);
    const events = wallet.peekDomainEvents();
    expect(events[0]).toBeInstanceOf(WalletDebited);
    expect((events[0] as WalletDebited).amount).toBe(5_000);
  });

  it('should create a DEBIT ledger entry', () => {
    const wallet = openWallet();
    wallet.credit(KRW(10_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.pullNewLedgerEntries();
    wallet.debit(KRW(3_000), { referenceId: 'wd_1', referenceType: 'withdrawal' }, CID);
    const entries = wallet.peekNewLedgerEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].type).toBe(LedgerEntryType.DEBIT);
    expect(entries[0].availableBalanceAfter.amount).toBe(7_000);
  });

  it('should throw InsufficientFundsException when available < amount', () => {
    const wallet = openWallet();
    wallet.credit(KRW(1_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    expect(() => wallet.debit(KRW(2_000), { referenceId: 'wd_1', referenceType: 'withdrawal' }, CID))
      .toThrow(InsufficientFundsException);
  });

  it('should not allow debiting from reserved balance', () => {
    const wallet = openWallet();
    wallet.credit(KRW(10_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    // available is now 0; reserved is 10_000
    expect(() => wallet.debit(KRW(1_000), { referenceId: 'wd_1', referenceType: 'withdrawal' }, CID))
      .toThrow(InsufficientFundsException);
  });

  it('should throw WalletNotOperableException when FROZEN', () => {
    const wallet = openWallet();
    wallet.credit(KRW(10_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.freeze('risk', CID);
    expect(() => wallet.debit(KRW(1_000), { referenceId: 'wd_1', referenceType: 'withdrawal' }, CID))
      .toThrow(WalletNotOperableException);
  });
});

// ─── reserve ──────────────────────────────────────────────────────────────────

describe('WalletAccount#reserve', () => {
  it('should move funds from available to reserved', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    expect(wallet.balance.available.amount).toBe(40_000);
    expect(wallet.balance.reserved.amount).toBe(10_000);
    expect(wallet.balance.total.amount).toBe(50_000);
  });

  it('should add to activeReservations', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    expect(wallet.activeReservations).toHaveLength(1);
    expect(wallet.activeReservations[0].status).toBe(ReservationStatus.ACTIVE);
  });

  it('should raise a WalletReservationCreated event', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.pullDomainEvents();
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    const events = wallet.peekDomainEvents();
    expect(events[0]).toBeInstanceOf(WalletReservationCreated);
  });

  it('should create a RESERVATION_CREATED ledger entry', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.pullNewLedgerEntries();
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    const entries = wallet.peekNewLedgerEntries();
    expect(entries[0].type).toBe(LedgerEntryType.RESERVATION_CREATED);
  });

  it('should throw InsufficientFundsException when available < amount', () => {
    const wallet = openWallet();
    wallet.credit(KRW(1_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    expect(() =>
      wallet.reserve('res_1', KRW(5_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID),
    ).toThrow(InsufficientFundsException);
  });

  it('should throw on duplicate reservationId', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(5_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    expect(() =>
      wallet.reserve('res_1', KRW(5_000), { referenceId: 'trd_2', referenceType: 'trade' }, undefined, CID),
    ).toThrow(DomainInvariantException);
  });

  it('should throw WalletNotOperableException when FROZEN', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.freeze('risk', CID);
    expect(() =>
      wallet.reserve('res_1', KRW(5_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID),
    ).toThrow(WalletNotOperableException);
  });

  it('should allow multiple independent reservations', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    wallet.reserve('res_2', KRW(15_000), { referenceId: 'trd_2', referenceType: 'trade' }, undefined, CID);
    expect(wallet.balance.available.amount).toBe(25_000);
    expect(wallet.balance.reserved.amount).toBe(25_000);
    expect(wallet.activeReservations).toHaveLength(2);
  });
});

// ─── releaseReservation ───────────────────────────────────────────────────────

describe('WalletAccount#releaseReservation', () => {
  it('should return reserved funds to available', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    wallet.releaseReservation('res_1', CID);
    expect(wallet.balance.available.amount).toBe(50_000);
    expect(wallet.balance.reserved.isZero).toBe(true);
  });

  it('should mark the reservation as RELEASED', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    wallet.releaseReservation('res_1', CID);
    const snapshot = wallet.toSnapshot();
    const res = snapshot.reservations.find((r) => r.id === 'res_1')!;
    expect(res.status).toBe(ReservationStatus.RELEASED);
    expect(res.releasedAt).toBeDefined();
  });

  it('should not show released reservation in activeReservations', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    wallet.releaseReservation('res_1', CID);
    expect(wallet.activeReservations).toHaveLength(0);
  });

  it('should raise a WalletReservationReleased event', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    wallet.pullDomainEvents();
    wallet.releaseReservation('res_1', CID);
    const events = wallet.peekDomainEvents();
    expect(events[0]).toBeInstanceOf(WalletReservationReleased);
  });

  it('should create a RESERVATION_RELEASED ledger entry', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    wallet.pullNewLedgerEntries();
    wallet.releaseReservation('res_1', CID);
    expect(wallet.peekNewLedgerEntries()[0].type).toBe(LedgerEntryType.RESERVATION_RELEASED);
  });

  it('should throw when reservation does not exist', () => {
    const wallet = openWallet();
    expect(() => wallet.releaseReservation('nonexistent', CID)).toThrow(DomainInvariantException);
  });

  it('should throw when reservation is already released', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    wallet.releaseReservation('res_1', CID);
    expect(() => wallet.releaseReservation('res_1', CID)).toThrow(DomainInvariantException);
  });
});

// ─── settleReservation ────────────────────────────────────────────────────────

describe('WalletAccount#settleReservation', () => {
  it('should remove the reserved amount from total balance', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    wallet.settleReservation('res_1', CID);
    expect(wallet.balance.available.amount).toBe(40_000);
    expect(wallet.balance.reserved.isZero).toBe(true);
    expect(wallet.balance.total.amount).toBe(40_000);
  });

  it('should mark the reservation as SETTLED', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    wallet.settleReservation('res_1', CID);
    const res = wallet.toSnapshot().reservations.find((r) => r.id === 'res_1')!;
    expect(res.status).toBe(ReservationStatus.SETTLED);
    expect(res.settledAt).toBeDefined();
  });

  it('should raise a WalletReservationSettled event', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    wallet.pullDomainEvents();
    wallet.settleReservation('res_1', CID);
    expect(wallet.peekDomainEvents()[0]).toBeInstanceOf(WalletReservationSettled);
  });

  it('should create a RESERVATION_SETTLED ledger entry', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    wallet.pullNewLedgerEntries();
    wallet.settleReservation('res_1', CID);
    expect(wallet.peekNewLedgerEntries()[0].type).toBe(LedgerEntryType.RESERVATION_SETTLED);
  });

  it('should throw when reservation is already settled', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    wallet.settleReservation('res_1', CID);
    expect(() => wallet.settleReservation('res_1', CID)).toThrow(DomainInvariantException);
  });
});

// ─── freeze / unfreeze ────────────────────────────────────────────────────────

describe('WalletAccount#freeze and #unfreeze', () => {
  it('should transition ACTIVE → FROZEN', () => {
    const wallet = openWallet();
    wallet.freeze('risk hold', CID);
    expect(wallet.status).toBe(WalletStatus.FROZEN);
    expect(wallet.isActive).toBe(false);
  });

  it('should raise a WalletFrozen event with the reason', () => {
    const wallet = openWallet();
    wallet.freeze('suspicious activity', CID);
    const events = wallet.peekDomainEvents();
    expect(events[0]).toBeInstanceOf(WalletFrozen);
    expect((events[0] as WalletFrozen).reason).toBe('suspicious activity');
  });

  it('should throw WalletNotOperableException when already FROZEN', () => {
    const wallet = openWallet();
    wallet.freeze('first', CID);
    expect(() => wallet.freeze('second', CID)).toThrow(WalletNotOperableException);
  });

  it('should throw WalletNotOperableException when CLOSED', () => {
    const wallet = openWallet();
    wallet.close(CID);
    expect(() => wallet.freeze('reason', CID)).toThrow(WalletNotOperableException);
  });

  it('should transition FROZEN → ACTIVE on unfreeze', () => {
    const wallet = openWallet();
    wallet.freeze('risk', CID);
    wallet.pullDomainEvents();
    wallet.unfreeze(CID);
    expect(wallet.status).toBe(WalletStatus.ACTIVE);
    expect(wallet.isActive).toBe(true);
  });

  it('should raise a WalletUnfrozen event', () => {
    const wallet = openWallet();
    wallet.freeze('risk', CID);
    wallet.pullDomainEvents();
    wallet.unfreeze(CID);
    expect(wallet.peekDomainEvents()[0]).toBeInstanceOf(WalletUnfrozen);
  });

  it('should throw WalletNotOperableException when unfreeze is called on ACTIVE wallet', () => {
    const wallet = openWallet();
    expect(() => wallet.unfreeze(CID)).toThrow(WalletNotOperableException);
  });

  it('should allow operations again after unfreeze', () => {
    const wallet = openWallet();
    wallet.freeze('risk', CID);
    wallet.unfreeze(CID);
    expect(() => wallet.credit(KRW(5_000), { referenceId: 'dep', referenceType: 'deposit' }, CID))
      .not.toThrow();
  });
});

// ─── close ────────────────────────────────────────────────────────────────────

describe('WalletAccount#close', () => {
  it('should transition ACTIVE → CLOSED when balance is zero', () => {
    const wallet = openWallet();
    wallet.close(CID);
    expect(wallet.status).toBe(WalletStatus.CLOSED);
  });

  it('should raise a WalletClosed event', () => {
    const wallet = openWallet();
    wallet.close(CID);
    expect(wallet.peekDomainEvents()[0]).toBeInstanceOf(WalletClosed);
  });

  it('should allow closing a FROZEN wallet with zero balance', () => {
    const wallet = openWallet();
    wallet.freeze('reason', CID);
    wallet.pullDomainEvents();
    expect(() => wallet.close(CID)).not.toThrow();
    expect(wallet.status).toBe(WalletStatus.CLOSED);
  });

  it('should throw when balance is non-zero', () => {
    const wallet = openWallet();
    wallet.credit(KRW(1_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    expect(() => wallet.close(CID)).toThrow(DomainInvariantException);
  });

  it('should throw when there are active reservations', () => {
    const wallet = openWallet();
    wallet.credit(KRW(10_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd', referenceType: 'trade' }, undefined, CID);
    // available=0, reserved=10_000 — active reservation blocks close
    expect(() => wallet.close(CID)).toThrow(DomainInvariantException);
  });

  it('should throw WalletNotOperableException when already CLOSED', () => {
    const wallet = openWallet();
    wallet.close(CID);
    expect(() => wallet.close(CID)).toThrow(WalletNotOperableException);
  });

  it('should block all operations after closing', () => {
    const wallet = openWallet();
    wallet.close(CID);
    expect(() => wallet.credit(KRW(1_000), { referenceId: 'x', referenceType: 'x' }, CID))
      .toThrow(WalletNotOperableException);
    expect(() => wallet.debit(KRW(1_000), { referenceId: 'x', referenceType: 'x' }, CID))
      .toThrow(WalletNotOperableException);
  });
});

// ─── Ledger entry audit trail ─────────────────────────────────────────────────

describe('ledger entry audit trail', () => {
  it('should create exactly one entry per balance operation', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    wallet.debit(KRW(5_000),   { referenceId: 'wd',  referenceType: 'withdrawal' }, CID);
    wallet.reserve('res_1', KRW(10_000), { referenceId: 'trd', referenceType: 'trade' }, undefined, CID);
    wallet.releaseReservation('res_1', CID);
    expect(wallet.peekNewLedgerEntries()).toHaveLength(4);
  });

  it('pullNewLedgerEntries should drain the queue', () => {
    const wallet = openWallet();
    wallet.credit(KRW(5_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    expect(wallet.pullNewLedgerEntries()).toHaveLength(1);
    expect(wallet.peekNewLedgerEntries()).toHaveLength(0);
  });

  it('each entry should carry the balance snapshot after the operation', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    wallet.debit(KRW(5_000), { referenceId: 'wd', referenceType: 'withdrawal' }, CID);
    const entries = wallet.pullNewLedgerEntries();
    expect(entries[0].availableBalanceAfter.amount).toBe(50_000); // after credit
    expect(entries[1].availableBalanceAfter.amount).toBe(45_000); // after debit
  });

  it('status operations (freeze/close) should NOT create ledger entries', () => {
    const wallet = openWallet();
    wallet.freeze('risk', CID);
    expect(wallet.peekNewLedgerEntries()).toHaveLength(0);
  });
});

// ─── Domain events ────────────────────────────────────────────────────────────

describe('domain events', () => {
  it('pullDomainEvents should drain the event queue', () => {
    const wallet = openWallet();
    wallet.credit(KRW(5_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    expect(wallet.pullDomainEvents()).toHaveLength(1);
    expect(wallet.peekDomainEvents()).toHaveLength(0);
  });

  it('each operation raises exactly one event', () => {
    const wallet = openWallet();
    wallet.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    wallet.debit(KRW(1_000),   { referenceId: 'wd', referenceType: 'withdrawal' }, CID);
    wallet.reserve('res_1', KRW(5_000), { referenceId: 'trd', referenceType: 'trade' }, undefined, CID);
    wallet.releaseReservation('res_1', CID);
    expect(wallet.peekDomainEvents()).toHaveLength(4);
  });
});

// ─── Snapshot / reconstitute ──────────────────────────────────────────────────

describe('snapshot round-trip', () => {
  it('should preserve all scalar fields', () => {
    const original = openWallet();
    original.credit(KRW(30_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);

    const snapshot = original.toSnapshot();
    const restored = WalletAccount.reconstitute(snapshot);

    expect(restored.id.value).toBe(original.id.value);
    expect(restored.userId).toBe(original.userId);
    expect(restored.currency).toBe(original.currency);
    expect(restored.status).toBe(original.status);
    expect(restored.balance.available.amount).toBe(30_000);
    expect(restored.balance.reserved.isZero).toBe(true);
  });

  it('should preserve reservations', () => {
    const original = openWallet();
    original.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    original.reserve('res_1', KRW(10_000), { referenceId: 'trd', referenceType: 'trade' }, undefined, CID);

    const restored = WalletAccount.reconstitute(original.toSnapshot());
    expect(restored.activeReservations).toHaveLength(1);
    expect(restored.balance.reserved.amount).toBe(10_000);
  });

  it('reconstituted wallet should NOT raise domain events', () => {
    const original = openWallet();
    original.credit(KRW(10_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    const restored = WalletAccount.reconstitute(original.toSnapshot());
    // reconstitute must not raise any events
    expect(restored.peekDomainEvents()).toHaveLength(0);
  });

  it('reconstituted wallet should have an empty ledger entry queue', () => {
    const original = openWallet();
    original.credit(KRW(10_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    const restored = WalletAccount.reconstitute(original.toSnapshot());
    expect(restored.peekNewLedgerEntries()).toHaveLength(0);
  });
});
