import { v4 as uuidv4 } from 'uuid';
import { IEventHandler }                      from '../../../../shared/domain/events/IEventHandler';
import { TradeCancellationApplicationEvent }  from '../../../../application/events/TradeCancellationApplicationEvent';
import { INotificationSender }               from '../../domain/service/INotificationSender';
import { INotificationLogRepository }        from '../../domain/repository/INotificationLogRepository';
import { INotificationRecipientResolver }    from '../../domain/service/INotificationRecipientResolver';
import { NotificationMessage }               from '../../domain/model/NotificationMessage';
import { NotificationChannel }               from '../../domain/enums/NotificationChannel.enum';
import { NotificationStatus }               from '../../domain/enums/NotificationStatus.enum';
import { NotificationSendResult }            from '../../domain/service/NotificationSendResult';

/**
 * TradeCancelledNotificationHandler — sends Biztalk cancellation notices to both
 * the buyer and seller when a trade is cancelled.
 *
 * ─── Event ────────────────────────────────────────────────────────────────────
 *
 *   Listens on: `application.trade.cancellation`
 *   Source:     TradeCancellationApplicationEvent (dispatched by CancelTradeUseCase
 *               after all domain operations and persists have completed).
 *
 * ─── Notifications emitted ────────────────────────────────────────────────────
 *
 *   1. Buyer  — template 'trade-cancelled-buyer':
 *        Informs the buyer that the trade has been cancelled and (if refunded)
 *        that their funds have been returned.
 *
 *   2. Seller — template 'trade-cancelled-seller':
 *        Informs the seller that the trade has been cancelled.
 *
 *   Each notification is sent independently. If the buyer notification fails
 *   the seller notification is still attempted. All attempts are logged.
 *
 * ─── Template params ─────────────────────────────────────────────────────────
 *
 *   Both templates receive:
 *     - `tradeId`      — the cancelled trade ID.
 *     - `reason`       — human-readable cancellation reason.
 *     - `refundAmount` — amount refunded in smallest currency unit, or '0' if
 *                        no refund was processed.
 *     - `currency`     — ISO 4217 currency code, or '' if no refund.
 *
 * ─── Error handling ───────────────────────────────────────────────────────────
 *
 *   The handler does NOT throw on send failure. A failed notification is logged
 *   with status = FAILED and the handler returns normally. Infrastructure errors
 *   from the log repository ARE allowed to propagate — the bus absorbs them.
 *
 * ─── Idempotency ──────────────────────────────────────────────────────────────
 *
 *   Each call generates fresh messageIds. Phase 2: add idempotency keyed on
 *   (correlationId, templateId, recipient).
 */
export class TradeCancelledNotificationHandler
  implements IEventHandler<TradeCancellationApplicationEvent>
{
  readonly eventType = 'application.trade.cancellation';

  constructor(
    private readonly _sender:   INotificationSender,
    private readonly _logRepo:  INotificationLogRepository,
    private readonly _resolver: INotificationRecipientResolver,
  ) {}

  async handle(event: TradeCancellationApplicationEvent): Promise<void> {
    const params: Record<string, string> = {
      tradeId:      event.aggregateId,
      reason:       event.reason,
      refundAmount: event.refund ? String(event.refund.amount) : '0',
      currency:     event.refund ? event.refund.currency      : '',
    };

    // Send to buyer first, then seller. Both are attempted independently.
    await this._sendAndLog(
      event.correlationId,
      event.buyerId,
      'trade-cancelled-buyer',
      params,
    );

    await this._sendAndLog(
      event.correlationId,
      event.sellerId,
      'trade-cancelled-seller',
      params,
    );
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  private async _sendAndLog(
    correlationId:  string,
    userId:         string,
    templateId:     string,
    templateParams: Record<string, string>,
  ): Promise<void> {
    const recipient = await this._resolver.resolve(userId);
    const now       = new Date();

    let result: NotificationSendResult;

    const baseMessage: Omit<NotificationMessage, 'status' | 'sentAt' | 'failureReason' | 'providerMessageId'> = {
      messageId:      uuidv4(),
      channel:        NotificationChannel.BIZTALK,
      recipient,
      triggeredBy:    'TRADE_CANCELLED',
      correlationId,
      createdAt:      now,
      templateId,
      templateParams,
    };

    try {
      result = await this._sender.send({
        ...baseMessage,
        status: NotificationStatus.SENT, // placeholder, overwritten below
      });
    } catch (err) {
      result = {
        status: 'FAILED',
        reason: err instanceof Error ? err.message : String(err),
      };
    }

    const logEntry: NotificationMessage =
      result.status === 'SENT'
        ? {
            ...baseMessage,
            status:            NotificationStatus.SENT,
            sentAt:            result.sentAt,
            providerMessageId: result.providerMessageId,
          }
        : {
            ...baseMessage,
            status:        NotificationStatus.FAILED,
            failureReason: result.reason,
          };

    await this._logRepo.save(logEntry);
  }
}
