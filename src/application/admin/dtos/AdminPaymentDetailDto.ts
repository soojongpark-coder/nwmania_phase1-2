import { PaymentMethod }            from '../../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentStatus }            from '../../../domains/payment/domain/enums/PaymentStatus.enum';
import { PaymentTransactionStatus } from '../../../domains/payment/domain/enums/PaymentTransactionStatus.enum';

/**
 * A single charge attempt within a PaymentRequest.
 * Sourced directly from PaymentTransactionSnapshot.
 */
export interface AdminPaymentTransactionDto {
  readonly transactionId:   string;
  readonly channel:         PaymentMethod;
  readonly amount:          number;
  readonly currency:        string;
  readonly status:          PaymentTransactionStatus;
  /** External PG reference ID. Null for MILEAGE and before submission. */
  readonly pgReference:     string | null;
  readonly failureReason:   string | null;
  readonly createdAt:       Date;
  readonly submittedAt:     Date | null;
  readonly succeededAt:     Date | null;
  readonly failedAt:        Date | null;
  readonly cancelledAt:     Date | null;
}

/**
 * Response model for GET /api/v1/admin/payments/:paymentRequestId
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   paymentId            — UUID of the PaymentRequest.
 *   tradeId              — UUID of the trade being paid for.
 *   payerId              — userId of the buyer who submitted the payment.
 *   amount               — Total amount to collect, smallest currency unit.
 *   currency             — ISO 4217 code.
 *   paymentMethod        — MILEAGE | EXTERNAL_PG | MILEAGE_AND_PG.
 *   status               — Current payment lifecycle status.
 *   isTerminal           — true when SUCCEEDED or CANCELLED.
 *   failureReason        — Reason for the most recent failure. null otherwise.
 *   attemptCount         — Total number of charge attempts (including failed).
 *   currentTransactionId — Active transaction ID; null when no attempt in flight.
 *   transactions         — Full ordered list of all charge attempts (oldest first).
 *   createdAt / updatedAt
 */
export interface AdminPaymentDetailDto {
  readonly paymentId:            string;
  readonly tradeId:              string;
  readonly payerId:              string;
  readonly amount:               number;
  readonly currency:             string;
  readonly paymentMethod:        PaymentMethod;
  readonly status:               PaymentStatus;
  readonly isTerminal:           boolean;
  readonly failureReason:        string | null;
  readonly attemptCount:         number;
  readonly currentTransactionId: string | null;
  readonly transactions:         AdminPaymentTransactionDto[];
  readonly createdAt:            Date;
  readonly updatedAt:            Date;
}
