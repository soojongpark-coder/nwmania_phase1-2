import { WalletStatus }     from '../../../domains/wallet/domain/enums/WalletStatus.enum';
import { LedgerEntryType }  from '../../../domains/wallet/domain/enums/LedgerEntryType.enum';
import { ReservationStatus } from '../../../domains/wallet/domain/enums/ReservationStatus.enum';
import { WalletAccount }    from '../../../domains/wallet/domain/entities/WalletAccount.entity';
import { WalletLedgerEntry } from '../../../domains/wallet/domain/entities/WalletLedgerEntry.entity';
import { WalletReservationSnapshot } from '../../../domains/wallet/domain/entities/WalletReservation.entity';

/**
 * AdminWalletReadDtos — response models for `AdminWalletReadService`.
 *
 * ─── Design rules ─────────────────────────────────────────────────────────────
 *
 *   1. All fields are `readonly`.
 *   2. All timestamps are ISO 8601 strings — no `Date` objects cross the service
 *      boundary so callers need no runtime conversion.
 *   3. Optional / missing values are typed as `null`, never `undefined`, so JSON
 *      serialisation always produces a key with an explicit null value.
 *   4. Wallet-domain enum types (`WalletStatus`, `LedgerEntryType`,
 *      `ReservationStatus`) are kept in the interfaces — all three belong to the
 *      Wallet bounded context so there is no cross-domain coupling concern.
 *   5. Balance figures are integers in the smallest currency unit (e.g. ₩50,000
 *      is represented as 50_000). No floating-point values cross this boundary.
 *   6. No aggregate instances, value objects, or domain events cross this boundary.
 *
 * ─── DTO catalogue ────────────────────────────────────────────────────────────
 *
 *   AdminWalletBalanceDto          — balance snapshot (getWalletBalance)
 *   AdminWalletLedgerEntryDto      — single immutable audit record
 *   AdminWalletLedgerDto           — full ledger view (getLedgerEntries)
 *   AdminWalletReservationDto      — single reservation snapshot
 *   AdminReservationsByReferenceDto — cross-wallet reservation query result
 *                                    (getReservationsByReferenceId)
 *
 * ─── Relationship to AdminWalletDetailDto ─────────────────────────────────────
 *
 *   `AdminWalletDetailDto` (used by `GetAdminWalletDetailUseCase`) predates these
 *   DTOs and uses raw `Date` objects for timestamps. The types here supersede it
 *   for the service-layer read API, applying the ISO 8601 string rule consistently.
 */

// ─────────────────────────────────────────────────────────────────────────────
// AdminWalletBalanceDto
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Lightweight balance snapshot returned by `AdminWalletReadService.getWalletBalance()`.
 *
 * Contains every field an operator needs to understand the current financial
 * position of a wallet without fetching its full ledger history.
 */
export interface AdminWalletBalanceDto {
  /** UUID of the wallet. */
  readonly walletId: string;

  /** Platform user ID of the wallet owner. */
  readonly userId: string;

  /** ISO 4217 currency code (e.g. `'KRW'`). */
  readonly currency: string;

  /** Current operational status: ACTIVE, FROZEN, or CLOSED. */
  readonly status: WalletStatus;

  /**
   * Funds the user can currently spend or reserve, in the smallest currency
   * unit (e.g. 50_000 = ₩50,000 for KRW).
   */
  readonly availableBalance: number;

  /**
   * Funds held by active reservations — blocked from spending until the
   * reservation settles or releases, in the smallest currency unit.
   */
  readonly reservedBalance: number;

  /**
   * Sum of `availableBalance` and `reservedBalance`.
   * Represents the total funds in the wallet regardless of hold status.
   */
  readonly totalBalance: number;

  /** ISO 8601 timestamp of the most recent state mutation. */
  readonly updatedAt: string;
}

/**
 * Map a WalletAccount aggregate to `AdminWalletBalanceDto`.
 *
 * Uses only public aggregate getters — never bypasses encapsulation.
 */
export function toAdminWalletBalanceDto(wallet: WalletAccount): AdminWalletBalanceDto {
  return {
    walletId:         wallet.id.value,
    userId:           wallet.userId,
    currency:         wallet.currency,
    status:           wallet.status,
    availableBalance: wallet.balance.available.amount,
    reservedBalance:  wallet.balance.reserved.amount,
    totalBalance:     wallet.balance.total.amount,
    updatedAt:        wallet.updatedAt.toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// AdminWalletLedgerEntryDto / AdminWalletLedgerDto
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single immutable entry from the `wallet_ledger_entries` audit log.
 *
 * Every balance-changing operation on a wallet produces exactly one of these.
 * The `availableBalanceAfter` and `reservedBalanceAfter` fields are a
 * running balance snapshot at the moment the entry was recorded, enabling
 * O(1) point-in-time balance queries without replaying the full history.
 */
export interface AdminWalletLedgerEntryDto {
  /** UUID — unique identifier for this ledger row. */
  readonly entryId: string;

  /** UUID of the wallet this entry belongs to. */
  readonly walletId: string;

  /** The type of balance operation that produced this entry. */
  readonly type: LedgerEntryType;

  /**
   * Magnitude of the amount involved in this entry, in the smallest currency
   * unit. Always positive — direction is implied by `type`.
   */
  readonly amount: number;

  /** ISO 4217 currency code matching the wallet's currency. */
  readonly currency: string;

  /**
   * Available balance of the wallet immediately after this entry was recorded,
   * in the smallest currency unit.
   */
  readonly availableBalanceAfter: number;

  /**
   * Reserved balance of the wallet immediately after this entry was recorded,
   * in the smallest currency unit.
   */
  readonly reservedBalanceAfter: number;

  /**
   * External identifier for the business operation that caused this entry.
   * Examples: a tradeId, a withdrawalRequestId, a bonusCampaignId.
   */
  readonly referenceId: string;

  /**
   * Type / namespace of `referenceId`.
   * Examples: `'trade'`, `'withdrawal'`, `'admin_credit'`, `'bonus'`.
   */
  readonly referenceType: string;

  /**
   * Correlation ID from the originating HTTP request or domain event.
   * Links this ledger row to related log lines across all services.
   */
  readonly correlationId: string;

  /** ISO 8601 timestamp — when this entry was recorded. */
  readonly recordedAt: string;
}

/**
 * Full ledger view for a single wallet, ordered newest-first.
 *
 * Returned by `AdminWalletReadService.getLedgerEntries()`.
 */
export interface AdminWalletLedgerDto {
  /** The wallet whose ledger is described. */
  readonly walletId: string;

  /**
   * All ledger entries, ordered by `recordedAt` descending (newest first).
   * Newest-first ordering surfaces the most recent activity immediately,
   * matching operator dashboard expectations.
   */
  readonly entries: AdminWalletLedgerEntryDto[];

  /**
   * Total number of recorded entries.
   * Always equals `entries.length`.
   * Convenience field so callers need not inspect the array to know the count.
   */
  readonly entryCount: number;
}

/**
 * Map a single `WalletLedgerEntry` to its DTO representation.
 */
export function toAdminWalletLedgerEntryDto(
  entry: WalletLedgerEntry,
): AdminWalletLedgerEntryDto {
  return {
    entryId:               entry.id,
    walletId:              entry.walletId,
    type:                  entry.type,
    amount:                entry.amount.amount,
    currency:              entry.amount.currency,
    availableBalanceAfter: entry.availableBalanceAfter.amount,
    reservedBalanceAfter:  entry.reservedBalanceAfter.amount,
    referenceId:           entry.referenceId,
    referenceType:         entry.referenceType,
    correlationId:         entry.correlationId,
    recordedAt:            entry.recordedAt.toISOString(),
  };
}

/**
 * Assemble an `AdminWalletLedgerDto` from a list of ledger entries.
 *
 * @param walletId  The wallet UUID this ledger belongs to.
 * @param entries   Entries in any order — caller is responsible for
 *                  providing them sorted newest-first before passing here.
 */
export function toAdminWalletLedgerDto(
  walletId: string,
  entries: WalletLedgerEntry[],
): AdminWalletLedgerDto {
  const mapped = entries.map(toAdminWalletLedgerEntryDto);
  return {
    walletId,
    entries:    mapped,
    entryCount: mapped.length,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// AdminWalletReservationDto / AdminReservationsByReferenceDto
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single wallet reservation snapshot.
 *
 * Includes the full timeline of the reservation lifecycle:
 *   - `reservedAt`  — always set (when the hold was placed)
 *   - `settledAt`   — set when SETTLED, null otherwise
 *   - `releasedAt`  — set when RELEASED, null otherwise
 *   - `expiredAt`   — set when EXPIRED, null otherwise
 *
 * Only one terminal-state timestamp will be non-null at any time.
 */
export interface AdminWalletReservationDto {
  /** UUID — unique identifier for this reservation. */
  readonly reservationId: string;

  /** UUID of the wallet that holds this reservation. */
  readonly walletId: string;

  /**
   * Current lifecycle status: ACTIVE | SETTLED | RELEASED | EXPIRED.
   * Terminal states (SETTLED, RELEASED, EXPIRED) allow no further transitions.
   */
  readonly status: ReservationStatus;

  /**
   * Held amount in the smallest currency unit.
   * This amount was moved from `availableBalance` to `reservedBalance` when the
   * reservation was created, and will leave one of those buckets when it
   * transitions to a terminal state.
   */
  readonly amount: number;

  /** ISO 4217 currency code matching the wallet's currency. */
  readonly currency: string;

  /**
   * External identifier for the business operation that created this hold.
   * Examples: a tradeId, an orderId.
   */
  readonly referenceId: string;

  /**
   * Type / namespace of `referenceId`.
   * Examples: `'trade'`, `'order'`, `'manual_hold'`.
   */
  readonly referenceType: string;

  /**
   * ISO 8601 expiry deadline for this reservation.
   * `null` when no automatic expiry was configured.
   * Background jobs expire ACTIVE reservations past this timestamp.
   */
  readonly expiresAt: string | null;

  /** ISO 8601 timestamp — when the hold was placed. */
  readonly reservedAt: string;

  /**
   * ISO 8601 timestamp — when the hold was settled.
   * `null` when the reservation has not yet been settled.
   */
  readonly settledAt: string | null;

  /**
   * ISO 8601 timestamp — when the hold was released.
   * `null` when the reservation has not yet been released.
   */
  readonly releasedAt: string | null;

  /**
   * ISO 8601 timestamp — when the hold expired via a background job.
   * `null` when the reservation has not yet expired.
   */
  readonly expiredAt: string | null;
}

/**
 * Cross-wallet reservation query result returned by
 * `AdminWalletReadService.getReservationsByReferenceId()`.
 *
 * A `referenceId` is typically a tradeId or orderId — in normal operation
 * there should be at most one active reservation per referenceId, but the
 * response returns all matches so operators can detect duplicates or
 * reconciliation inconsistencies across multiple wallets.
 *
 * An empty result (`count: 0`, `reservations: []`) is a valid response when
 * no reservations have been created for the given reference.
 */
export interface AdminReservationsByReferenceDto {
  /** The reference ID that was queried (e.g. a tradeId). */
  readonly referenceId: string;

  /**
   * All reservations linked to this reference ID, ordered by `reservedAt`
   * descending (most recent first).
   * May span multiple wallets (e.g. buyer and seller in a trade).
   */
  readonly reservations: AdminWalletReservationDto[];

  /**
   * Total number of reservations found.
   * Always equals `reservations.length`.
   * Convenience field so callers need not inspect the array to know the count.
   */
  readonly count: number;
}

/**
 * Map a single `WalletReservationSnapshot` to its DTO representation.
 */
export function toAdminWalletReservationDto(
  snap: WalletReservationSnapshot,
): AdminWalletReservationDto {
  return {
    reservationId: snap.id,
    walletId:      snap.walletId,
    status:        snap.status,
    amount:        snap.amount,
    currency:      snap.currency,
    referenceId:   snap.referenceId,
    referenceType: snap.referenceType,
    expiresAt:     snap.expiresAt   ? snap.expiresAt.toISOString()   : null,
    reservedAt:    snap.reservedAt.toISOString(),
    settledAt:     snap.settledAt   ? snap.settledAt.toISOString()   : null,
    releasedAt:    snap.releasedAt  ? snap.releasedAt.toISOString()  : null,
    expiredAt:     snap.expiredAt   ? snap.expiredAt.toISOString()   : null,
  };
}

/**
 * Assemble an `AdminReservationsByReferenceDto` from raw reservation snapshots.
 *
 * @param referenceId  The reference ID that was queried.
 * @param snaps        Snapshots already sorted descending by the repository.
 */
export function toAdminReservationsByReferenceDto(
  referenceId: string,
  snaps: WalletReservationSnapshot[],
): AdminReservationsByReferenceDto {
  const mapped = snaps.map(toAdminWalletReservationDto);
  return {
    referenceId,
    reservations: mapped,
    count:        mapped.length,
  };
}
