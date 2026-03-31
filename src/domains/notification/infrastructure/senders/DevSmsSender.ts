import { ISmsSender }             from '../../domain/service/ISmsSender';
import { NotificationChannel }    from '../../domain/enums/NotificationChannel.enum';
import { NotificationMessage }    from '../../domain/model/NotificationMessage';
import { NotificationSendResult } from '../../domain/service/NotificationSendResult';
import { ILogger, logger as rootLogger } from '../../../../infrastructure/logging/Logger';

// ─── Sent-record type ─────────────────────────────────────────────────────────

/**
 * Immutable record of a single send attempt stored by DevSmsSender.
 *
 * Intentionally separate from NotificationMessage so tests can assert on
 * exactly the fields the sender operated on, without coupling to the full
 * notification model shape.
 */
export interface DevSmsSentRecord {
  /** UUID of the originating NotificationMessage. */
  readonly messageId: string;

  /** Recipient phone number in E.164 format. */
  readonly recipient: string;

  /**
   * SMS body text.
   * Undefined when the caller did not set `message.body` (e.g. Biztalk-only
   * path). DevSmsSender does not enforce body presence — the caller is
   * responsible for validation.
   */
  readonly body: string | undefined;

  /** The event or context that triggered this notification. */
  readonly triggeredBy: string;

  /** Correlation ID linking this send to the originating HTTP request. */
  readonly correlationId: string;

  /** Opaque ID returned to callers — `dev-sms-<messageId>`. */
  readonly providerMessageId: string;

  /** Wall-clock time when this send was recorded. */
  readonly sentAt: Date;
}

// ─── DevSmsSender ─────────────────────────────────────────────────────────────

/**
 * DevSmsSender — development-mode ISmsSender that logs every outgoing SMS and
 * keeps an inspectable in-memory record of all send attempts.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Fills the gap between the silent StubSmsSender (unit-test double) and a
 *   real provider implementation. Use this in the InMemoryContainer so that
 *   developers see exactly what SMS messages the application would send during
 *   a local run, without needing a live provider account.
 *
 *   Swapping in a real provider for staging/production requires only replacing
 *   the registered ISmsSender in the DI container — no callers change.
 *
 * ─── Comparison with StubSmsSender ───────────────────────────────────────────
 *
 *   StubSmsSender:
 *     - Silent — no logging, no memory.
 *     - Ideal for unit tests that run hundreds of times and should not produce
 *       console output.
 *
 *   DevSmsSender (this class):
 *     - Logs one structured pino `info` line per send.
 *     - Accumulates sent records for post-call inspection (`sentMessages`).
 *     - Designed for local development and integration tests that want to
 *       assert on "was an SMS dispatched and to whom?" without standing up a
 *       real provider.
 *
 * ─── Logging ──────────────────────────────────────────────────────────────────
 *
 *   Each send emits a structured `info` log via the injected ILogger:
 *
 *   {
 *     service:          'DevSmsSender',
 *     messageId:        '<uuid>',
 *     channel:          'SMS',
 *     recipient:        '+821012345678',
 *     triggeredBy:      'TRADE_COMPLETED',
 *     correlationId:    '<uuid>',
 *     bodyLength:       42,            // length of body in characters; never the body itself
 *     providerMessageId:'dev-sms-…',
 *   }
 *
 *   `bodyLength` is logged rather than `body` because the SMS text may contain
 *   personally identifiable information (user names, amounts) that must not
 *   appear in plaintext in log aggregators.
 *
 * ─── Inspection API ──────────────────────────────────────────────────────────
 *
 *   `sentMessages` — read-only view of all DevSmsSentRecords since last clear().
 *   `sentCount`    — number of sends since last clear().
 *   `clear()`      — reset state between tests or between dev-server restarts.
 *
 * ─── Phase 2 replacement ─────────────────────────────────────────────────────
 *
 *   Replace with a concrete provider implementation that satisfies the same
 *   ISmsSender contract. Example:
 *
 *   @example
 *   // src/domains/notification/infrastructure/senders/NcpSmsSender.ts
 *   export class NcpSmsSender implements ISmsSender {
 *     constructor(private readonly _client: NcpSmsClient) {}
 *     readonly channel = NotificationChannel.SMS;
 *
 *     async send(message: NotificationMessage): Promise<NotificationSendResult> {
 *       const res = await this._client.sendSms({
 *         to:   message.recipient,
 *         text: message.body ?? '',
 *       });
 *       return res.status === 202
 *         ? { status: 'SENT', sentAt: new Date(), providerMessageId: res.messageId }
 *         : { status: 'FAILED', reason: res.errorMessage };
 *     }
 *   }
 *
 *   Then in AppContainer:
 *     sender.register(new NcpSmsSender(ncpClient));   // replaces DevSmsSender
 *   No changes to ISmsSender, ChannelRoutingNotificationSender, or any handler.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 * @example
 * // In AppContainer (development / Phase 1):
 * const smsSender = new DevSmsSender(logger);
 * channelRouter.register(smsSender);
 *
 * // In an integration test:
 * const smsSender = new DevSmsSender(noopLogger);
 * await handler.handle(event);
 * expect(smsSender.sentCount).toBe(2);
 * expect(smsSender.sentMessages[0].recipient).toBe('+821012345678');
 */
export class DevSmsSender implements ISmsSender {
  /** Channel discriminant required by ChannelRoutingNotificationSender. */
  readonly channel = NotificationChannel.SMS;

  private readonly _logger:  ILogger;
  private readonly _sent:    DevSmsSentRecord[] = [];

  /**
   * @param logger  Optional logger. Defaults to the application root logger
   *                so construction without arguments works in the container.
   *                Pass a no-op or spy logger in tests that care about log
   *                output assertions.
   */
  constructor(logger: ILogger = rootLogger) {
    this._logger = logger.child({ service: 'DevSmsSender' });
  }

  // ─── ISmsSender ─────────────────────────────────────────────────────────────

  /**
   * "Send" an SMS by logging a structured info line and recording the attempt.
   *
   * Never throws. Always returns SENT.
   *
   * @param message  NotificationMessage with `channel === SMS`.
   * @returns        NotificationSendResult with status SENT.
   */
  async send(message: NotificationMessage): Promise<NotificationSendResult> {
    const sentAt            = new Date();
    const providerMessageId = `dev-sms-${message.messageId}`;

    // ─── Structured log ─────────────────────────────────────────────────────
    //
    // `bodyLength` is logged instead of `body` so that message content —
    // which may include user names, amounts, or other PII — never appears in
    // plaintext in log aggregators or log shipping pipelines.
    this._logger.info('Outgoing SMS dispatched', {
      messageId:         message.messageId,
      channel:           message.channel,
      recipient:         message.recipient,
      triggeredBy:       message.triggeredBy,
      correlationId:     message.correlationId,
      bodyLength:        message.body?.length ?? 0,
      providerMessageId,
    });

    // ─── In-memory record ────────────────────────────────────────────────────
    const record: DevSmsSentRecord = {
      messageId:         message.messageId,
      recipient:         message.recipient,
      body:              message.body,
      triggeredBy:       message.triggeredBy,
      correlationId:     message.correlationId,
      providerMessageId,
      sentAt,
    };

    this._sent.push(record);

    return {
      status:            'SENT',
      sentAt,
      providerMessageId,
    };
  }

  // ─── Inspection API ──────────────────────────────────────────────────────────

  /**
   * Read-only view of all send records accumulated since the last `clear()`.
   *
   * Records are ordered by send time (oldest first). The array reference is
   * stable — it does not change between calls unless `clear()` is invoked.
   */
  get sentMessages(): readonly DevSmsSentRecord[] {
    return this._sent;
  }

  /**
   * Number of send attempts recorded since the last `clear()`.
   * Shorthand for `sentMessages.length`.
   */
  get sentCount(): number {
    return this._sent.length;
  }

  /**
   * Remove all accumulated send records.
   *
   * Call this in `beforeEach` / `afterEach` when using a shared `DevSmsSender`
   * instance across multiple tests, to prevent state leakage.
   */
  clear(): void {
    this._sent.length = 0;
  }
}
