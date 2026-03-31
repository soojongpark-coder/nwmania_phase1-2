import { ApplicationException } from '../../shared/domain/exceptions/ApplicationException';
import { PaymentStatus } from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';

/**
 * Application-layer exceptions for the cross-domain payment processing flow.
 *
 * These are raised by ProcessPaymentUseCase when an expected, named failure
 * occurs. They are:
 *   - Wrapped in Result.fail() — never thrown uncaught from the use case.
 *   - Mapped to 4xx HTTP responses by the controller.
 *
 * ─── Exception map ────────────────────────────────────────────────────────────
 *
 *   PaymentNotProcessableException      409 — payment is not in PENDING status
 *   TradeNotInPaymentException          409 — trade is not in IN_PAYMENT state
 *   WalletIdRequiredForMileageException 400 — walletId missing for MILEAGE payment
 *   WalletReservationFailedException    422 — wallet domain rejected the reservation
 *   PaymentChargeFailedException        402 — gateway returned FAILED
 *   UnsupportedPaymentMethodException   422 — payment method not supported in Phase 1
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * The PaymentRequest is not in PENDING status and therefore cannot be processed.
 *
 * HTTP 409 Conflict.
 *
 * Raised when the use case loads a PaymentRequest that is already PROCESSING,
 * SUCCEEDED, FAILED, or CANCELLED. This most commonly indicates a duplicate
 * call (the request was already processed) or a race condition.
 *
 * For duplicate-call detection on exact replays, use idempotency keys instead.
 */
export class PaymentNotProcessableException extends ApplicationException {
  readonly code       = 'PAYMENT_NOT_PROCESSABLE';
  readonly httpStatus = 409;

  constructor(paymentRequestId: string, currentStatus: PaymentStatus) {
    super(
      `PaymentRequest "${paymentRequestId}" cannot be processed: ` +
        `status is "${currentStatus}", expected PENDING.`,
    );
  }
}

/**
 * The Trade is not in IN_PAYMENT state when payment processing was attempted.
 *
 * HTTP 409 Conflict.
 *
 * Raised when the trade linked to the PaymentRequest is not in IN_PAYMENT state.
 * This indicates a state mismatch between the Trade and Payment aggregates,
 * typically caused by a concurrent cancellation, risk suspension, or a stale
 * payment request reference.
 */
export class TradeNotInPaymentException extends ApplicationException {
  readonly code       = 'TRADE_NOT_IN_PAYMENT';
  readonly httpStatus = 409;

  constructor(tradeId: string, currentState: TradeState) {
    super(
      `Trade "${tradeId}" is in state "${currentState}", ` +
        `expected IN_PAYMENT. Payment processing requires the trade to be awaiting payment.`,
    );
  }
}

/**
 * walletId is required for MILEAGE payments but was not provided.
 *
 * HTTP 400 Bad Request.
 *
 * Raised at the use-case level when paymentMethod is MILEAGE but walletId
 * is absent from the request. The caller must supply the buyer's wallet ID
 * so the use case can place the reservation before charging.
 */
export class WalletIdRequiredForMileageException extends ApplicationException {
  readonly code       = 'WALLET_ID_REQUIRED';
  readonly httpStatus = 400;

  constructor() {
    super(
      'walletId is required for MILEAGE payments. ' +
        'Provide the buyer\'s walletId in the request.',
    );
  }
}

/**
 * The wallet reservation step failed before the charge was attempted.
 *
 * HTTP 422 Unprocessable Entity.
 *
 * Raised when ReserveWalletAmountUseCase returns a failure. The payment
 * attempt was NOT started — no payment state was mutated. The buyer should
 * check their wallet balance / status and retry.
 *
 * Common reasons (surfaced in `reason`):
 *   - InsufficientFundsException  — available balance < requested amount.
 *   - WalletNotOperableException  — wallet is FROZEN or CLOSED.
 *   - NotFoundException           — walletId does not exist.
 */
export class WalletReservationFailedException extends ApplicationException {
  readonly code       = 'WALLET_RESERVATION_FAILED';
  readonly httpStatus = 422;

  /** The underlying wallet error message, safe to surface to the buyer. */
  readonly reason: string;

  constructor(cause: Error) {
    super(
      `Wallet reservation failed: ${cause.message} ` +
        `Payment was not attempted. Resolve the wallet issue and retry.`,
    );
    this.reason = cause.message;
  }
}

/**
 * The payment gateway returned a FAILED result after the charge was attempted.
 *
 * HTTP 402 Payment Required.
 *
 * Raised when gateway.charge() returns `{ status: 'FAILED', reason }`.
 * The PaymentRequest has been moved to FAILED status. Any wallet reservation
 * that was held has been released as compensation.
 *
 * The buyer may retry by calling the payment flow again (if the trade
 * allows retry via Trade.retryPayment()).
 */
export class PaymentChargeFailedException extends ApplicationException {
  readonly code       = 'PAYMENT_CHARGE_FAILED';
  readonly httpStatus = 402;

  /** The reason returned by the gateway, safe to surface to the buyer. */
  readonly reason: string;

  constructor(paymentRequestId: string, reason: string) {
    super(
      `Payment charge failed for request "${paymentRequestId}": ${reason} ` +
        `The payment request has been marked FAILED. Retry is permitted.`,
    );
    this.reason = reason;
  }
}

/**
 * The payment method is not supported in the current phase.
 *
 * HTTP 422 Unprocessable Entity.
 *
 * MILEAGE_AND_PG (split payment) is modelled but not implemented in Phase 1.
 * Any Phase 1 attempt to process a MILEAGE_AND_PG payment returns this error.
 */
export class UnsupportedPaymentMethodException extends ApplicationException {
  readonly code       = 'UNSUPPORTED_PAYMENT_METHOD';
  readonly httpStatus = 422;

  constructor(paymentMethod: PaymentMethod) {
    super(
      `Payment method "${paymentMethod}" is not supported in Phase 1. ` +
        `Use MILEAGE or EXTERNAL_PG.`,
    );
  }
}
