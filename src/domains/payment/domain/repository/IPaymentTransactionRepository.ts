import { PaymentTransactionSnapshot } from '../entities/PaymentTransaction.entity';

/**
 * Read-only repository interface for PaymentTransaction records.
 *
 * ─── Role in the domain model ─────────────────────────────────────────────────
 *
 *   PaymentTransactions are owned entities within the PaymentRequest aggregate.
 *   They are written atomically as part of `IPaymentRequestRepository.save()` —
 *   this interface provides NO write methods.
 *
 *   Its purpose is to support query patterns that cross transaction boundaries
 *   without loading a full PaymentRequest aggregate:
 *
 *   1. Webhook routing — an external PG webhook arrives carrying a `pgReference`.
 *      The handler needs to find which PaymentRequest to load, without knowing
 *      the paymentRequestId upfront.
 *
 *   2. Audit queries — read per-attempt history for a payment request.
 *
 * ─── Why snapshots, not entities ──────────────────────────────────────────────
 *
 *   PaymentTransaction entities are only meaningful in the context of their
 *   parent aggregate; they have no identity outside of it. This interface
 *   returns plain snapshots (serialisable value types) rather than entity
 *   instances — callers use the data for routing or display, not for mutation.
 *
 * ─── What this interface does NOT do ─────────────────────────────────────────
 *
 *   - Does NOT support writes — use `IPaymentRequestRepository.save()` instead.
 *   - Does NOT return PaymentRequest aggregates — callers load those via
 *     `IPaymentRequestRepository.findById(snapshot.paymentRequestId)`.
 *   - Does NOT cross domain boundaries.
 *
 * @example
 * // Webhook handler routing:
 * const txSnapshot = await txRepo.findByPgReference(webhookPgRef);
 * if (!txSnapshot) return Result.fail(new NotFoundException(...));
 *
 * const payment = await paymentRepo.findById(
 *   PaymentId.from(txSnapshot.paymentRequestId)
 * );
 * payment.recordSuccess(txSnapshot.id, correlationId);
 * await paymentRepo.save(payment);
 */
export interface IPaymentTransactionRepository {
  /**
   * Find a transaction snapshot by its ID.
   *
   * Returns `undefined` when no transaction exists with the given ID.
   * Use `snapshot.paymentRequestId` to load the parent aggregate.
   *
   * @example
   * const tx = await txRepo.findById(transactionId);
   * if (!tx) throw new NotFoundException('PaymentTransaction', transactionId);
   * const payment = await paymentRepo.findById(PaymentId.from(tx.paymentRequestId));
   */
  findById(transactionId: string): Promise<PaymentTransactionSnapshot | undefined>;

  /**
   * Find all transaction snapshots belonging to a given PaymentRequest.
   * Returns an empty array when none exist.
   *
   * Results are in insertion order (first attempt first).
   *
   * @example
   * const history = await txRepo.findByPaymentRequestId(paymentId);
   * // history[0] = first attempt, history[history.length - 1] = most recent
   */
  findByPaymentRequestId(paymentRequestId: string): Promise<PaymentTransactionSnapshot[]>;

  /**
   * Find a transaction snapshot by its external payment-gateway reference.
   *
   * Used by PG webhook handlers to route an incoming callback to the correct
   * PaymentRequest without knowing the internal transaction ID upfront.
   *
   * Returns `undefined` when no transaction carries the given reference.
   * A null `pgReference` on a transaction is never matched.
   *
   * @example
   * // In a PG webhook handler:
   * const tx = await txRepo.findByPgReference(event.referenceId);
   * if (!tx) {
   *   logger.warn('Received webhook for unknown pgReference', event.referenceId);
   *   return Result.fail(new NotFoundException('PaymentTransaction by pgReference', event.referenceId));
   * }
   */
  findByPgReference(pgReference: string): Promise<PaymentTransactionSnapshot | undefined>;
}
