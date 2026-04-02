import { WalletAccount }      from '../entities/WalletAccount.entity';
import { WalletLedgerEntry }  from '../entities/WalletLedgerEntry.entity';
import { LedgerEntryType }    from '../enums/LedgerEntryType.enum';
import { ReservationStatus }  from '../enums/ReservationStatus.enum';

/**
 * A single invariant violation.
 */
export interface WalletInvariantViolation {
  readonly code:        string;
  readonly description: string;
  readonly expected?:   number;
  readonly actual?:     number;
}

/**
 * Result of validating all wallet invariants.
 */
export interface WalletInvariantCheckResult {
  readonly walletId:   string;
  readonly isValid:    boolean;
  readonly violations: readonly WalletInvariantViolation[];
}

/**
 * WalletInvariantValidator — checks structural invariants on a wallet
 * aggregate and its ledger entries.
 *
 * All checks are read-only. No mutations.
 *
 * ─── Invariants checked ───────────────────────────────────────────────────────
 *
 *   1. BALANCE_LEDGER_AVAILABLE — available balance must equal the running
 *      balance computed by replaying all ledger entries from zero.
 *
 *   2. BALANCE_LEDGER_RESERVED — reserved balance must equal the running
 *      balance computed by replaying all ledger entries from zero.
 *
 *   3. RESERVED_EQUALS_ACTIVE_SUM — reserved balance must equal the sum
 *      of all ACTIVE reservation amounts.
 *
 *   4. NO_ORPHAN_RESERVATIONS — every ACTIVE reservation must have a
 *      corresponding RESERVATION_CREATED ledger entry.
 *
 *   5. BALANCE_NON_NEGATIVE — available and reserved must both be ≥ 0.
 *
 *   6. LAST_LEDGER_CONSISTENT — the last ledger entry's running balance
 *      must match the current aggregate balance.
 */
export class WalletInvariantValidator {

  validate(
    wallet: WalletAccount,
    ledgerEntries: readonly WalletLedgerEntry[],
  ): WalletInvariantCheckResult {
    const violations: WalletInvariantViolation[] = [];
    const snap = wallet.toSnapshot();

    // ─── 1 & 2: Replay ledger to verify balance ────────────────────────
    // Sort chronologically (oldest first) for correct replay regardless
    // of how the caller ordered the entries.
    const sorted = [...ledgerEntries].sort(
      (a, b) => a.recordedAt.getTime() - b.recordedAt.getTime(),
    );

    let replayAvailable = 0;
    let replayReserved  = 0;

    for (const entry of sorted) {
      const amt = entry.amount.amount;
      switch (entry.type) {
        case LedgerEntryType.CREDIT:
          replayAvailable += amt;
          break;
        case LedgerEntryType.DEBIT:
          replayAvailable -= amt;
          break;
        case LedgerEntryType.RESERVATION_CREATED:
          replayAvailable -= amt;
          replayReserved  += amt;
          break;
        case LedgerEntryType.RESERVATION_RELEASED:
          replayReserved  -= amt;
          replayAvailable += amt;
          break;
        case LedgerEntryType.RESERVATION_SETTLED:
          replayReserved -= amt;
          break;
      }
    }

    if (ledgerEntries.length > 0) {
      if (replayAvailable !== snap.availableBalance) {
        violations.push({
          code:        'BALANCE_LEDGER_AVAILABLE',
          description: 'Available balance does not match ledger replay.',
          expected:    replayAvailable,
          actual:      snap.availableBalance,
        });
      }

      if (replayReserved !== snap.reservedBalance) {
        violations.push({
          code:        'BALANCE_LEDGER_RESERVED',
          description: 'Reserved balance does not match ledger replay.',
          expected:    replayReserved,
          actual:      snap.reservedBalance,
        });
      }
    }

    // ─── 3: Reserved = sum of active reservations ───────────────────────

    const activeReservations = wallet.allReservations.filter(
      (r) => r.status === ReservationStatus.ACTIVE,
    );
    const activeSum = activeReservations.reduce(
      (sum, r) => sum + r.amount.amount, 0,
    );

    if (activeSum !== snap.reservedBalance) {
      violations.push({
        code:        'RESERVED_EQUALS_ACTIVE_SUM',
        description: 'Reserved balance does not equal sum of active reservation amounts.',
        expected:    activeSum,
        actual:      snap.reservedBalance,
      });
    }

    // ─── 4: No orphan reservations ──────────────────────────────────────

    const ledgerRefIds = new Set(
      ledgerEntries
        .filter((e) => e.type === LedgerEntryType.RESERVATION_CREATED)
        .map((e) => e.referenceId),
    );

    for (const res of activeReservations) {
      if (!ledgerRefIds.has(res.referenceId)) {
        violations.push({
          code:        'NO_ORPHAN_RESERVATIONS',
          description: `Active reservation "${res.id}" (ref: ${res.referenceId}) has no RESERVATION_CREATED ledger entry.`,
        });
      }
    }

    // ─── 5: Non-negative balances ───────────────────────────────────────

    if (snap.availableBalance < 0) {
      violations.push({
        code:        'BALANCE_NON_NEGATIVE',
        description: `Available balance is negative: ${snap.availableBalance}.`,
        actual:      snap.availableBalance,
      });
    }
    if (snap.reservedBalance < 0) {
      violations.push({
        code:        'BALANCE_NON_NEGATIVE',
        description: `Reserved balance is negative: ${snap.reservedBalance}.`,
        actual:      snap.reservedBalance,
      });
    }

    // ─── 6: Last ledger entry consistency ───────────────────────────────

    if (sorted.length > 0) {
      const last = sorted[sorted.length - 1];
      if (last.availableBalanceAfter.amount !== snap.availableBalance) {
        violations.push({
          code:        'LAST_LEDGER_CONSISTENT',
          description: 'Last ledger entry availableBalanceAfter does not match wallet.',
          expected:    last.availableBalanceAfter.amount,
          actual:      snap.availableBalance,
        });
      }
      if (last.reservedBalanceAfter.amount !== snap.reservedBalance) {
        violations.push({
          code:        'LAST_LEDGER_CONSISTENT',
          description: 'Last ledger entry reservedBalanceAfter does not match wallet.',
          expected:    last.reservedBalanceAfter.amount,
          actual:      snap.reservedBalance,
        });
      }
    }

    return {
      walletId:   snap.id,
      isValid:    violations.length === 0,
      violations,
    };
  }
}
