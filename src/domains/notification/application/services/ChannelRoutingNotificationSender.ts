import { INotificationSender }    from '../../domain/service/INotificationSender';
import { ISmsSender }             from '../../domain/service/ISmsSender';
import { IBiztalkSender }         from '../../domain/service/IBiztalkSender';
import { NotificationMessage }    from '../../domain/model/NotificationMessage';
import { NotificationSendResult } from '../../domain/service/NotificationSendResult';
import { NotificationChannel }    from '../../domain/enums/NotificationChannel.enum';

/**
 * ChannelRoutingNotificationSender — INotificationSender implementation that
 * routes each message to the registered channel-specific sender.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   Mirrors the PaymentGatewayResolver pattern:
 *     - Senders are registered at startup via `register()`.
 *     - Each sender carries a `channel` discriminant.
 *     - `send()` dispatches to the correct sender based on `message.channel`.
 *     - Throws `SenderNotRegisteredException` when no sender is registered
 *       for the channel (programming error, not a business error).
 *
 *   Application-layer callers depend on INotificationSender only — they are
 *   unaware of the internal routing mechanism or which senders are registered.
 *
 * ─── Registration ─────────────────────────────────────────────────────────────
 *
 *   @example
 *   const sender = new ChannelRoutingNotificationSender();
 *   sender.register(new StubSmsSender());
 *   sender.register(new StubBiztalkSender());
 *
 *   // In an event handler:
 *   const result = await sender.send(message);
 *
 * ─── Adding a new channel ─────────────────────────────────────────────────────
 *
 *   1. Add the channel to NotificationChannel enum.
 *   2. Define a new sender interface (e.g. IPushSender) with `channel: NotificationChannel.PUSH`.
 *   3. Implement it (e.g. FcmPushSender).
 *   4. Register the new sender here at startup.
 *   5. No changes to INotificationSender or any caller are required.
 *
 * ─── Duplicate registration ───────────────────────────────────────────────────
 *
 *   Registering two senders for the same channel throws immediately at startup.
 *   This prevents silent overwrites that could cause subtle production bugs.
 */
export class ChannelRoutingNotificationSender implements INotificationSender {
  private readonly _senders = new Map<NotificationChannel, ISmsSender | IBiztalkSender>();

  /**
   * Register a channel-specific sender.
   *
   * @param sender  An ISmsSender or IBiztalkSender to register.
   * @throws Error when a sender is already registered for the same channel.
   */
  register(sender: ISmsSender | IBiztalkSender): void {
    if (this._senders.has(sender.channel)) {
      throw new Error(
        `ChannelRoutingNotificationSender: a sender for channel "${sender.channel}" is already registered.`,
      );
    }
    this._senders.set(sender.channel, sender);
  }

  /**
   * Route the message to the appropriate channel-specific sender.
   *
   * @param message  The notification to deliver.
   * @returns        NotificationSendResult (SENT or FAILED).
   * @throws         SenderNotRegisteredException when no sender is registered
   *                 for `message.channel`. This is a startup misconfiguration —
   *                 not a business error. Do not catch it in application code.
   */
  async send(message: NotificationMessage): Promise<NotificationSendResult> {
    const sender = this._senders.get(message.channel);

    if (!sender) {
      throw new SenderNotRegisteredException(message.channel);
    }

    return sender.send(message);
  }

  /**
   * Check whether a sender is registered for the given channel.
   * Useful for feature-flag checks and health monitoring.
   */
  isRegistered(channel: NotificationChannel): boolean {
    return this._senders.has(channel);
  }

  /**
   * Return all registered senders in an unspecified order.
   * Useful for health checks and startup logging.
   */
  allSenders(): (ISmsSender | IBiztalkSender)[] {
    return Array.from(this._senders.values());
  }
}

// ─── Exception ────────────────────────────────────────────────────────────────

/**
 * Thrown by ChannelRoutingNotificationSender.send() when no sender is
 * registered for the requested channel.
 *
 * This is a programming error — all required senders must be registered at
 * application startup. If thrown at runtime it indicates a misconfiguration.
 */
export class SenderNotRegisteredException extends Error {
  constructor(channel: NotificationChannel) {
    super(
      `ChannelRoutingNotificationSender: no sender registered for channel "${channel}". ` +
        `Ensure the sender is registered at application startup.`,
    );
    this.name = 'SenderNotRegisteredException';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
