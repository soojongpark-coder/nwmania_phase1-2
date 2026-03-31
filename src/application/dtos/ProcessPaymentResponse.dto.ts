import { PaymentStatus }            from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { PaymentMethod }            from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentTransactionStatus } from '../../domains/payment/domain/enums/PaymentTransactionStatus.enum';
import { TradeState }               from '../../domains/trade/domain/enums/TradeState.enum';
import { ReservationStatus }        from '../../domains/wallet/domain/enums/ReservationStatus.enum';

/**
 * Response DTO returned by the ProcessPayment use case on success.
 *
 * Provides a complete cross-domain snapshot of what changed during this call —
 * payment, trade, and wallet state — so operators can verify the entire flow
 * without performing any additional lookups.
 *
 * ─── Payment block ────────────────────────────────────────────────────────────
 *
 *   Surfaces the PaymentRequest lifecycle: status (always SUCCEEDED on this
 *   path), the payment method and amount, the total attempt count, and the
 *   specific transaction that just succeeded.
 *
 *   `transaction.pgReference` distinguishes MILEAGE (always null — no external
 *   gateway call) from EXTERNAL_PG (gateway-assigned reference) at a glance.
 *
 * ─── Trade block ──────────────────────────────────────────────────────────────
 *
 *   Confirms the trade moved to IN_ESCROW and echoes both participant IDs so
 *   the response is self-contained for audit purposes. `trade.updatedAt` is
 *   the exact timestamp when escrow was entered.
 *
 * ─── Wallet block ─────────────────────────────────────────────────────────────
 *
 *   Present only for MILEAGE payments. Absent for EXTERNAL_PG (no wallet
 *   reservation is created for external gateway payments in Phase 1).
 *
 *   The reservation is ACTIVE at this point — funds are held but not yet
 *   settled. Settlement happens when CompleteTrade is called. If the trade
 *   is cancelled instead, the reservation will be released.
 *
 *   `availableBalanceAfter` and `reservedBalanceAfter` are the buyer's wallet
 *   balances immediately after the reservation was placed, confirming the
 *   correct amount was moved from available to reserved.
 *
 * ─── Timestamps ───────────────────────────────────────────────────────────────
 *
 *   All timestamps are ISO 8601 strings. All amounts are integers in the
 *   smallest currency unit (e.g. 50000 = ₩50,000 for KRW).
 */
export interface ProcessPaymentResponseDto {
  // ─── Payment ───────────────────────────────────────────────────────────────

  payment: {
    /** UUID of the PaymentRequest. */
    readonly paymentId:     string;
    /** Always SUCCEEDED on this path. */
    readonly status:        PaymentStatus;
    /** MILEAGE or EXTERNAL_PG. */
    readonly paymentMethod: PaymentMethod;
    /** Total amount charged, smallest currency unit. */
    readonly amount:        number;
    /** ISO 4217 currency code. */
    readonly currency:      string;
    /** Number of charge attempts made so far (1 on first success, >1 on retry). */
    readonly attemptCount:  number;

    /** The charge attempt that succeeded during this call. */
    readonly transaction: {
      readonly transactionId: string;
      /** MILEAGE or EXTERNAL_PG — matches the payment method for single-channel payments. */
      readonly channel:    PaymentMethod;
      /** Always SUCCEEDED on this path. */
      readonly status:     PaymentTransactionStatus;
      /**
       * Gateway-assigned reference ID.
       * null for MILEAGE (no external gateway involved).
       * Present for EXTERNAL_PG.
       */
      readonly pgReference:  string | null;
      /** ISO 8601 — when this charge attempt was created. */
      readonly createdAt:    string;
      /** ISO 8601 — when the gateway confirmed success. */
      readonly succeededAt:  string;
    };

    /** ISO 8601 — when the PaymentRequest was originally created. */
    readonly createdAt: string;
    /** ISO 8601 — when the PaymentRequest was last updated (≈ when it succeeded). */
    readonly updatedAt: string;
  };

  // ─── Trade ─────────────────────────────────────────────────────────────────

  trade: {
    readonly tradeId:  string;
    /** Always IN_ESCROW on this path. */
    readonly state:    TradeState;
    readonly buyerId:  string;
    readonly sellerId: string;
    /** ISO 8601 — when the trade was originally created. */
    readonly createdAt: string;
    /** ISO 8601 — when the trade entered IN_ESCROW. */
    readonly updatedAt: string;
  };

  // ─── Wallet reservation ────────────────────────────────────────────────────

  /**
   * Wallet reservation context.
   *
   * Present only for MILEAGE payments.
   * Absent for EXTERNAL_PG (no wallet reservation created in Phase 1).
   *
   * The reservation is ACTIVE at this point. It will transition to:
   *   - SETTLED  when CompleteTrade is called (funds permanently deducted).
   *   - RELEASED when CancelTrade   is called (funds returned to available).
   */
  wallet?: {
    readonly walletId:      string;
    readonly reservationId: string;
    /** Always ACTIVE at this point in the flow. */
    readonly status: ReservationStatus;
    /** Amount held, smallest currency unit. */
    readonly reservedAmount:        number;
    readonly currency:              string;
    /** Buyer's available balance immediately after the hold was placed. */
    readonly availableBalanceAfter: number;
    /** Buyer's reserved balance immediately after the hold was placed. */
    readonly reservedBalanceAfter:  number;
    /** ISO 8601 — when the reservation was created. */
    readonly reservedAt: string;
    /** ISO 8601 expiry, or null if no expiry was set. */
    readonly expiresAt:  string | null;
  };
}
