import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { ITradeRefundHandler, RefundRequest, RefundResult } from './ITradeRefundHandler';

/**
 * TradeRefundDispatcher — routes a refund attempt to the correct
 * ITradeRefundHandler implementation based on the payment method.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   Mirrors the PaymentGatewayResolver pattern: handlers are registered at
 *   startup and resolved at runtime by PaymentMethod. One handler per method.
 *
 * ─── Registration ─────────────────────────────────────────────────────────────
 *
 *   1. Create handler implementations (MileageRefundHandler, ExternalPgRefundHandler).
 *   2. Call dispatcher.register(handler) for each at application startup.
 *   3. The dispatcher is injected into TradeCancellationOrchestrationService.
 *
 * ─── Dispatch ─────────────────────────────────────────────────────────────────
 *
 *   dispatch(method, request) routes to the handler for the given method and
 *   returns its RefundResult. If no handler is registered for the method,
 *   throws RefundHandlerNotRegisteredException — this is a programming error
 *   (misconfiguration at startup), not a domain/provider failure.
 *
 *   IMPORTANT: The caller (TradeCancellationOrchestrationService) should catch
 *   RefundHandlerNotRegisteredException and degrade gracefully (return SKIPPED)
 *   rather than letting it bubble up as HTTP 500.
 *
 * ─── Phase 1 handlers ─────────────────────────────────────────────────────────
 *
 *   MILEAGE     → MileageRefundHandler   (fully implemented via wallet release)
 *   EXTERNAL_PG → ExternalPgRefundHandler (Phase 2 stub, returns PROVIDER_PENDING)
 *
 * ─── Adding a handler (Phase 2+) ──────────────────────────────────────────────
 *
 *   1. Implement ITradeRefundHandler with the new supportedMethod.
 *   2. Register it in AppContainer before the orchestration service is built.
 *   No changes needed to the orchestration service or use case.
 */
export class TradeRefundDispatcher {
  /** One handler per PaymentMethod. Key: PaymentMethod string. */
  private readonly _handlers = new Map<string, ITradeRefundHandler>();

  /**
   * Register a handler for its supported payment method.
   *
   * @throws Error if a handler for the same method is already registered.
   */
  register(handler: ITradeRefundHandler): void {
    if (this._handlers.has(handler.supportedMethod)) {
      throw new Error(
        `TradeRefundDispatcher: a handler for payment method ` +
          `"${handler.supportedMethod}" is already registered.`,
      );
    }
    this._handlers.set(handler.supportedMethod, handler);
  }

  /**
   * Dispatch a refund attempt to the handler registered for `method`.
   *
   * @param method   The payment method of the payment being refunded.
   * @param request  The refund request forwarded to the handler.
   *
   * @throws RefundHandlerNotRegisteredException if no handler is registered
   *         for the given method. Treat this as a startup misconfiguration.
   */
  async dispatch(method: PaymentMethod, request: RefundRequest): Promise<RefundResult> {
    const handler = this._handlers.get(method);
    if (!handler) {
      throw new RefundHandlerNotRegisteredException(method);
    }
    return handler.execute(request);
  }

  /**
   * Check whether a handler is registered for the given payment method.
   * Useful for startup validation and health checks.
   */
  isRegistered(method: PaymentMethod): boolean {
    return this._handlers.has(method);
  }
}

// ─── Exception ────────────────────────────────────────────────────────────────

/**
 * Thrown by TradeRefundDispatcher.dispatch() when no handler is registered
 * for the requested payment method.
 *
 * This is a programming error — all required handlers should be registered at
 * startup. If this is thrown at runtime, it indicates a misconfiguration.
 *
 * The caller (TradeCancellationOrchestrationService) catches this and returns
 * a SKIPPED RefundOutcome so cancellation is never blocked.
 */
export class RefundHandlerNotRegisteredException extends Error {
  constructor(method: PaymentMethod) {
    super(
      `TradeRefundDispatcher: no refund handler registered for payment method "${method}". ` +
        `Ensure the handler is registered at application startup.`,
    );
    this.name = 'RefundHandlerNotRegisteredException';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
