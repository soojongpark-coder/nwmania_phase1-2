import { Result }                    from '../../../shared/domain/result/Result';
import { NotFoundException }          from '../../../shared/domain/exceptions/ApplicationException';
import { IPaymentRequestRepository }  from '../../../domains/payment/domain/repository/IPaymentRequestRepository';
import { PaymentId }                  from '../../../domains/payment/domain/value-objects/PaymentId.vo';
import {
  AdminPaymentDetailDto,
  AdminPaymentTransactionDto,
} from '../dtos/AdminPaymentDetailDto';

// ─── Command ──────────────────────────────────────────────────────────────────

export interface GetAdminPaymentDetailCommand {
  readonly paymentRequestId: string;
}

// ─── Use Case ─────────────────────────────────────────────────────────────────

/**
 * GetAdminPaymentDetailUseCase — read-only lookup for the admin panel.
 *
 * Loads a single PaymentRequest by ID and returns its current status together
 * with the full ordered list of charge attempts (PaymentTransaction records).
 *
 * Multiple transactions on one PaymentRequest indicate retries, partial
 * failures, or refund processing — exactly the scenario this endpoint is
 * designed to surface.
 *
 * ─── Transaction ordering ────────────────────────────────────────────────────
 *
 *   Transactions are returned oldest-first (insertion order), matching the
 *   chronological sequence of charge attempts. The most recent attempt is last.
 *
 * ─── Access control ──────────────────────────────────────────────────────────
 *
 *   Admin-only. Callers must enforce authentication and authorisation before
 *   invoking this use case.
 */
export class GetAdminPaymentDetailUseCase {
  constructor(
    private readonly _paymentRepo: IPaymentRequestRepository,
  ) {}

  async execute(
    cmd: GetAdminPaymentDetailCommand,
  ): Promise<Result<AdminPaymentDetailDto>> {
    // ─── Load aggregate ───────────────────────────────────────────────────────
    const payment = await this._paymentRepo.findById(
      PaymentId.from(cmd.paymentRequestId),
    );

    if (!payment) {
      return Result.fail(new NotFoundException('PaymentRequest', cmd.paymentRequestId));
    }

    // ─── Map transactions (oldest-first, natural insertion order) ─────────────
    const transactions: AdminPaymentTransactionDto[] = payment.transactions.map(
      (tx): AdminPaymentTransactionDto => {
        const snap = tx.toSnapshot();
        return {
          transactionId: snap.id,
          channel:       snap.channel,
          amount:        snap.amount,
          currency:      snap.currency,
          status:        snap.status,
          pgReference:   snap.pgReference,
          failureReason: snap.failureReason,
          createdAt:     snap.createdAt,
          submittedAt:   snap.submittedAt,
          succeededAt:   snap.succeededAt,
          failedAt:      snap.failedAt,
          cancelledAt:   snap.cancelledAt,
        };
      },
    );

    // ─── Build DTO ────────────────────────────────────────────────────────────
    const dto: AdminPaymentDetailDto = {
      paymentId:            payment.id.value,
      tradeId:              payment.tradeId,
      payerId:              payment.payerId,
      amount:               payment.amount,
      currency:             payment.currency,
      paymentMethod:        payment.paymentMethod,
      status:               payment.status,
      isTerminal:           payment.isTerminal,
      failureReason:        payment.failureReason,
      attemptCount:         payment.attemptCount,
      currentTransactionId: payment.currentTransaction
        ? payment.currentTransaction.toSnapshot().id
        : null,
      transactions,
      createdAt:            payment.createdAt,
      updatedAt:            payment.updatedAt,
    };

    return Result.ok(dto);
  }
}
