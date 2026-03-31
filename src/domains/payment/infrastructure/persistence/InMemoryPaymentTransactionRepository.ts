import { IPaymentTransactionRepository } from '../../domain/repository/IPaymentTransactionRepository';
import { PaymentTransactionSnapshot } from '../../domain/entities/PaymentTransaction.entity';
import { InMemoryPaymentRequestRepository } from './InMemoryPaymentRequestRepository';

/**
 * In-memory implementation of IPaymentTransactionRepository.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   PaymentTransactions are not persisted independently — they are written
 *   atomically as part of `InMemoryPaymentRequestRepository.save()`. This
 *   repository provides a read-only view by scanning the payment request store
 *   directly, so the two "tables" are always in sync without duplication.
 *
 *   Inject the same `InMemoryPaymentRequestRepository` instance into both this
 *   class and the application services under test:
 *
 * @example
 * const paymentRepo = new InMemoryPaymentRequestRepository();
 * const txRepo      = new InMemoryPaymentTransactionRepository(paymentRepo);
 *
 * // After saving via paymentRepo, txRepo immediately reflects the update:
 * await paymentRepo.save(payment);
 * const tx = await txRepo.findById(transactionId); // found
 *
 * ─── No write methods ─────────────────────────────────────────────────────────
 *
 *   This class intentionally has no `save()` or mutation methods.
 *   Writes always go through `InMemoryPaymentRequestRepository.save()`.
 */
export class InMemoryPaymentTransactionRepository implements IPaymentTransactionRepository {
  constructor(private readonly _paymentRepo: InMemoryPaymentRequestRepository) {}

  /**
   * Find a transaction snapshot by its ID.
   * Scans all stored payment requests and returns the first matching transaction.
   * Returns `undefined` when no match is found.
   */
  async findById(transactionId: string): Promise<PaymentTransactionSnapshot | undefined> {
    for (const paymentSnapshot of this._paymentRepo._store.values()) {
      const tx = paymentSnapshot.transactions.find((t) => t.id === transactionId);
      if (tx) return this._paymentRepo._cloneTxSnapshot(tx);
    }
    return undefined;
  }

  /**
   * Find all transaction snapshots for a given PaymentRequest, in insertion order.
   * Returns an empty array when the payment request has no transactions, or when
   * the paymentRequestId is unknown.
   */
  async findByPaymentRequestId(paymentRequestId: string): Promise<PaymentTransactionSnapshot[]> {
    const snapshot = this._paymentRepo._store.get(paymentRequestId);
    if (!snapshot) return [];
    return snapshot.transactions.map((tx) => this._paymentRepo._cloneTxSnapshot(tx));
  }

  /**
   * Find a transaction snapshot by its external PG reference.
   * Scans all stored payment requests. Returns `undefined` when not found.
   * A null `pgReference` on a stored transaction is never matched.
   */
  async findByPgReference(pgReference: string): Promise<PaymentTransactionSnapshot | undefined> {
    for (const paymentSnapshot of this._paymentRepo._store.values()) {
      const tx = paymentSnapshot.transactions.find(
        (t) => t.pgReference !== null && t.pgReference === pgReference,
      );
      if (tx) return this._paymentRepo._cloneTxSnapshot(tx);
    }
    return undefined;
  }
}
