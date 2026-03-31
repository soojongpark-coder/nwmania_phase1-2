import { v4 as uuidv4 } from 'uuid';
import { IEventHandler }                    from '../../../../shared/domain/events/IEventHandler';
import { TradeCompletionApplicationEvent }  from '../../../../application/events/TradeCompletionApplicationEvent';
import { INotificationSender }             from '../../domain/service/INotificationSender';
import { INotificationLogRepository }      from '../../domain/repository/INotificationLogRepository';
import { INotificationRecipientResolver }  from '../../domain/service/INotificationRecipientResolver';
import { NotificationMessage }             from '../../domain/model/NotificationMessage';
import { NotificationChannel }             from '../../domain/enums/NotificationChannel.enum';
import { NotificationStatus }              from '../../domain/enums/NotificationStatus.enum';
import { NotificationSendResult }          from '../../domain/service/NotificationSendResult';

/**
 * TradeCompletedNotificationHandler — sends Biztalk completion notices to both
 * the buyer and seller when a trade is successfully completed.
 *
 * ─── Event ────────────────────────────────────────────────────────────────────
 *
 *   Listens on: `application.trade.completion`
 *   Source:     TradeCompletionApplicationEvent (dispatched by CompleteTradeUseCase
 *               after all domain operations and persists have completed).
 *
 * ─── Notifications emitted ────────────────────────────────────────────────────
 *
 *   1. Buyer  — template 'trade-completed-buyer':
 *        "거래가 완료되었습니다. 결제 금액이 정산되었습니다."
 *
 *   2. Seller — template 'trade-completed-seller':
 *        "거래가 완료되었습니다. 정산 금액을 확인해 주세요."
 *
 *   Each notification is sent independently. If the buyer notification fails
 *   the seller notification is still attempted. All attempts are logged.
 *
 * ─── Channel choice ───────────────────────────────────────────────────────────
 *
 *   Biztalk (Alimtalk) is the preferred Korean business messaging channel:
 *   higher open rates, structured template UI, and provider-level delivery
 *   guarantees compared with plain SMS. Both buyer and seller receive Biztalk.
 *
 * ─── Error handling ───────────────────────────────────────────────────────────
 *
 *   The handler does NOT throw on send failure. A failed notification is logged
 *   with status = FAILED and the handler returns normally. This ensures a failed
 *   notification never causes the InProcessEventBus to mark the event as errored,
 *   which would otherwise suppress subsequent handlers.
 *
 *   Infrastructure errors from the log repository (e.g. DB write failed in Phase 2)
 *   ARE allowed to propagate — the bus's per-handler catch will absorb them and
 *   call `onHandlerError`, keeping the originating trade operation unaffected.
 *
 * ─── Idempotency ──────────────────────────────────────────────────────────────
 *
 *   Each call to `handle()` generates fresh messageIds (UUID v4). Re-processing
 *   the same TradeCompletionApplicationEvent will produce duplicate notifications
 *   in Phase 1. Phase 2: add idempotency by checking for existing log entries
 *   keyed on (correlationId, templateId, recipient) before sending.
 */
export class TradeCompletedNotificationHandler
  implements IEventHandler<TradeCompletionApplicationEvent>
{
  readonly eventType = 'application.trade.completion';

  constructor(
    private readonly _sender:   INotificationSender,
    private readonly _logRepo:  INotificationLogRepository,
    private readonly _resolver: INotificationRecipientResolver,
  ) {}

  async handle(event: TradeCompletionApplicationEvent): Promise<void> {
    const params: Record<string, string> = {
      tradeId:  event.aggregateId,
      amount:   String(event.settledAmount),
      currency: event.currency,
    };

    // Send to buyer first, then seller. Both are attempted independently.
    await this._sendAndLog(
      event.correlationId,
      event.buyerId,
      'trade-completed-buyer',
      params,
    );

    await this._sendAndLog(
      event.correlationId,
      event.sellerId,
      'trade-completed-seller',
      params,
    );
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  private async _sendAndLog(
    correlationId: string,
    userId:        string,
    templateId:    string,
    templateParams: Record<string, string>,
  ): Promise<void> {
    const recipient = await this._resolver.resolve(userId);
    const now       = new Date();

    // Build a draft message with status=FAILED as the safe default.
    // The outcome fields are replaced after the send attempt.
    let result: NotificationSendResult;

    const baseMessage: Omit<NotificationMessage, 'status' | 'sentAt' | 'failureReason' | 'providerMessageId'> = {
      messageId:      uuidv4(),
      channel:        NotificationChannel.BIZTALK,
      recipient,
      triggeredBy:    'TRADE_COMPLETED',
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
