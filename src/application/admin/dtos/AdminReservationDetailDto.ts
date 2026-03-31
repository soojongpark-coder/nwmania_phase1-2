import { ReservationStatus } from '../../../domains/wallet/domain/enums/ReservationStatus.enum';

/**
 * A single reservation record in the reference-lookup response.
 */
export interface AdminReservationEntryDto {
  readonly reservationId:  string;
  /** Wallet that owns this reservation. */
  readonly walletId:       string;
  readonly status:         ReservationStatus;
  readonly amount:         number;
  readonly currency:       string;
  /** Namespace of the referenceId (e.g. 'trade'). */
  readonly referenceType:  string;
  readonly expiresAt:      Date | null;
  readonly reservedAt:     Date;
  readonly settledAt:      Date | null;
  readonly releasedAt:     Date | null;
  readonly expiredAt:      Date | null;
}

/**
 * Response model for GET /api/v1/admin/reservations/:referenceId
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   referenceId   — The external ID used to look up reservations
 *                   (e.g. a tradeId). Echoed back for clarity.
 *   total         — Number of reservations found across all wallets.
 *   reservations  — All matching reservation records, ordered by reservedAt
 *                   descending (most recent first).
 *
 * In normal operation there should be exactly one ACTIVE reservation per
 * referenceId. Multiple entries indicate retries, refunds, or reconciliation
 * issues — which is exactly what this endpoint is designed to surface.
 */
export interface AdminReservationDetailDto {
  readonly referenceId:   string;
  readonly total:         number;
  readonly reservations:  AdminReservationEntryDto[];
}
