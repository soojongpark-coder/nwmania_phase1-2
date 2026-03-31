import { ApplicationException } from '../../../../shared/domain/exceptions/ApplicationException';
import { ReservationStatus } from '../../domain/enums/ReservationStatus.enum';

/**
 * Application-layer exceptions for the Wallet domain.
 *
 * These are raised by wallet use cases when an expected, named failure occurs
 * at the application boundary. They are:
 *   - Distinct from domain exceptions (DomainException / DomainInvariantException)
 *     which fire inside the aggregate.
 *   - Wrapped in Result.fail() — they are never thrown uncaught from a use case.
 *   - Mapped to 4xx HTTP responses by the controller layer.
 *
 * ─── Exception hierarchy (wallet domain) ─────────────────────────────────────
 *
 *   ApplicationException (400)
 *     └── WalletApplicationExceptions (this file)
 *           ├── ReservationNotActiveException       409 — commit/release on terminal
 *           └── DuplicateReservationReferenceException 409 — idempotency guard
 *
 *   DomainException (422) — raised inside WalletAccount, caught here and wrapped
 *         ├── InsufficientFundsException             422 — available < requested
 *         └── WalletNotOperableException             422 — FROZEN or CLOSED wallet
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * The target reservation is no longer ACTIVE and therefore cannot be committed
 * or released.
 *
 * HTTP 409 Conflict.
 *
 * Raised by:
 *   CommitReservedWalletAmountUseCase — when reservation is SETTLED, RELEASED, or EXPIRED.
 *   ReleaseReservedWalletAmountUseCase — same.
 *
 * This is the application-layer guard that prevents double-commit and
 * double-release. The domain's `assertIsActive()` acts as a safety net
 * after this check passes.
 *
 * @example
 * const reservation = wallet.allReservations.find(r => r.id === reservationId);
 * if (!reservation.isActive) {
 *   return Result.fail(
 *     new ReservationNotActiveException(reservationId, reservation.status)
 *   );
 * }
 *
 * // Produces message:
 * // 'Reservation "res_abc" is not active: current status is SETTLED.
 * //  Use a unique reservationId to create a new reservation.'
 */
export class ReservationNotActiveException extends ApplicationException {
  readonly code = 'RESERVATION_NOT_ACTIVE';
  readonly httpStatus = 409;

  constructor(reservationId: string, currentStatus: ReservationStatus) {
    super(
      `Reservation "${reservationId}" is not active: current status is ${currentStatus}. ` +
        `Use a unique reservationId to create a new reservation.`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * A reservation with the same referenceId + referenceType already exists in an
 * ACTIVE state for this wallet.
 *
 * HTTP 409 Conflict.
 *
 * Raised by ReserveWalletAmountUseCase as an idempotency guard: one wallet
 * should not hold two concurrent ACTIVE reservations for the same logical
 * operation (e.g. two holds for the same tradeId).
 *
 * Resolution: settle or release the existing reservation first, or use a
 * different referenceId for a genuinely distinct hold.
 *
 * @example
 * const existing = wallet.activeReservations
 *   .find(r => r.referenceId === ref.referenceId && r.referenceType === ref.referenceType);
 *
 * if (existing) {
 *   return Result.fail(
 *     new DuplicateReservationReferenceException(
 *       walletId, ref.referenceId, ref.referenceType, existing.id
 *     )
 *   );
 * }
 *
 * // Produces message:
 * // 'Wallet "wlt_abc" already has an active reservation for
 * //  referenceId "trd_xyz" / referenceType "trade" (reservationId: "res_111").
 * //  Settle or release the existing reservation first.'
 */
export class DuplicateReservationReferenceException extends ApplicationException {
  readonly code = 'DUPLICATE_RESERVATION_REFERENCE';
  readonly httpStatus = 409;

  constructor(
    walletId: string,
    referenceId: string,
    referenceType: string,
    existingReservationId: string,
  ) {
    super(
      `Wallet "${walletId}" already has an active reservation for ` +
        `referenceId "${referenceId}" / referenceType "${referenceType}" ` +
        `(reservationId: "${existingReservationId}"). ` +
        `Settle or release the existing reservation first.`,
    );
  }
}
