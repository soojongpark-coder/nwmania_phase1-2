import { WalletStatus }     from '../../../domains/wallet/domain/enums/WalletStatus.enum';
import { LedgerEntryType }  from '../../../domains/wallet/domain/enums/LedgerEntryType.enum';
import { ReservationStatus } from '../../../domains/wallet/domain/enums/ReservationStatus.enum';

/**
 * A single immutable ledger entry.
 * Sourced from WalletLedgerEntry.toSnapshot().
 */
export interface AdminLedgerEntryDto {
  readonly entryId:               string;
  readonly type:                  LedgerEntryType;
  /** Amount involved, in smallest currency unit (e.g. 50_000 = ₩50,000). */
  readonly amount:                number;
  readonly currency:              string;
  /** Available balance immediately after this entry was recorded. */
  readonly availableBalanceAfter: number;
  /** Reserved balance immediately after this entry was recorded. */
  readonly reservedBalanceAfter:  number;
  /** External ID for the originating business operation (e.g. tradeId). */
  readonly referenceId:           string;
  /** Namespace of the referenceId (e.g. 'trade', 'deposit'). */
  readonly referenceType:         string;
  readonly correlationId:         string;
  readonly recordedAt:            Date;
}

/**
 * A single wallet reservation.
 * Sourced from WalletReservationSnapshot.
 */
export interface AdminReservationDto {
  readonly reservationId:  string;
  readonly status:         ReservationStatus;
  readonly amount:         number;
  readonly currency:       string;
  readonly referenceId:    string;
  readonly referenceType:  string;
  readonly expiresAt:      Date | null;
  readonly reservedAt:     Date;
  readonly settledAt:      Date | null;
  readonly releasedAt:     Date | null;
  readonly expiredAt:      Date | null;
}

/**
 * Response model for GET /api/v1/admin/wallets/users/:userId
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   walletId               — UUID.
 *   userId                 — Owning user ID.
 *   currency               — ISO 4217 code (e.g. 'KRW').
 *   status                 — ACTIVE | FROZEN | CLOSED.
 *   availableBalance       — Spendable balance, smallest currency unit.
 *   reservedBalance        — Held balance (not yet settled or released).
 *   totalBalance           — availableBalance + reservedBalance.
 *   activeReservationCount — Number of ACTIVE reservations.
 *   ledgerEntries          — All entries ordered by recordedAt desc (newest first).
 *   reservations           — All reservations (active + terminal), newest first.
 *   createdAt / updatedAt
 */
export interface AdminWalletDetailDto {
  readonly walletId:               string;
  readonly userId:                 string;
  readonly currency:               string;
  readonly status:                 WalletStatus;
  readonly availableBalance:       number;
  readonly reservedBalance:        number;
  readonly totalBalance:           number;
  readonly activeReservationCount: number;
  readonly ledgerEntries:          AdminLedgerEntryDto[];
  readonly reservations:           AdminReservationDto[];
  readonly createdAt:              Date;
  readonly updatedAt:              Date;
}
