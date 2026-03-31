import { PaymentMethod } from '../../domain/enums/PaymentMethod.enum';
import { IPaymentGateway } from '../gateway/IPaymentGateway';

/**
 * PaymentGatewayResolver — maps a payment channel (+ optional provider key)
 * to the correct IPaymentGateway implementation.
 *
 * ─── Registration model ───────────────────────────────────────────────────────
 *
 *   Gateways are registered at startup and resolved at runtime.
 *   Two lookup tiers exist to support multiple PG providers:
 *
 *   Tier 1 — channel only (e.g. MILEAGE):
 *     One gateway per channel. Registered without a providerKey.
 *     Resolved by channel alone.
 *
 *   Tier 2 — channel + providerKey (e.g. EXTERNAL_PG + 'toss'):
 *     Multiple gateways can share a channel if they differ by provider.
 *     Resolved by `channel:providerKey`. Falls through to the channel-only
 *     registration when no providerKey is given.
 *
 * ─── Phase 1 wiring ───────────────────────────────────────────────────────────
 *
 * @example
 * const resolver = new PaymentGatewayResolver();
 * resolver.register(new MileagePaymentGateway(walletPaymentPort));
 * resolver.register(new ExternalPaymentGateway(), 'stub');
 *
 * // In a use case:
 * const gateway = resolver.resolve(PaymentMethod.MILEAGE);
 * const result  = await gateway.charge(chargeRequest);
 *
 * ─── Phase 2 wiring (multi-provider) ──────────────────────────────────────────
 *
 * @example
 * resolver.register(new TossPaymentGateway(tossClient), 'toss');
 * resolver.register(new KakaoPayGateway(kakaoClient), 'kakaopay');
 *
 * // Resolve by provider key passed in from ChargeRequest:
 * const gateway = resolver.resolve(PaymentMethod.EXTERNAL_PG, 'toss');
 */
export class PaymentGatewayResolver {
  /**
   * Tier 1: channel → gateway (single-provider channels).
   * Key: PaymentMethod string.
   */
  private readonly _byChannel = new Map<string, IPaymentGateway>();

  /**
   * Tier 2: channel:providerKey → gateway (multi-provider channels).
   * Key: `${channel}:${providerKey}`.
   */
  private readonly _byProvider = new Map<string, IPaymentGateway>();

  /**
   * Register a gateway implementation.
   *
   * @param gateway      The gateway to register.
   * @param providerKey  Optional provider identifier for multi-provider channels.
   *                     When provided, the gateway is registered in Tier 2 only.
   *                     When omitted, registered in Tier 1 (channel-only lookup).
   *
   * @throws Error when a gateway is already registered for the same
   *               channel/providerKey combination (prevents silent overwrites).
   */
  register(gateway: IPaymentGateway, providerKey?: string): void {
    const effectiveKey = providerKey ?? gateway.providerKey;

    if (effectiveKey) {
      const key = this._providerKey(gateway.channel, effectiveKey);
      if (this._byProvider.has(key)) {
        throw new Error(
          `PaymentGatewayResolver: a gateway for ` +
            `channel "${gateway.channel}" / provider "${effectiveKey}" is already registered.`,
        );
      }
      this._byProvider.set(key, gateway);
    } else {
      if (this._byChannel.has(gateway.channel)) {
        throw new Error(
          `PaymentGatewayResolver: a gateway for channel "${gateway.channel}" is already registered. ` +
            `Use a providerKey to register multiple gateways for the same channel.`,
        );
      }
      this._byChannel.set(gateway.channel, gateway);
    }
  }

  /**
   * Resolve the gateway for a given channel and optional provider key.
   *
   * Resolution order:
   *   1. If `providerKey` is given → look up `channel:providerKey` (Tier 2).
   *   2. If Tier 2 misses or providerKey is omitted → look up `channel` (Tier 1).
   *   3. If both miss → throw GatewayNotRegisteredException.
   *
   * @param channel     The payment channel to charge (MILEAGE or EXTERNAL_PG).
   * @param providerKey Optional PG provider identifier.
   *
   * @throws GatewayNotRegisteredException when no gateway is found.
   */
  resolve(channel: PaymentMethod, providerKey?: string): IPaymentGateway {
    // Tier 2: provider-specific lookup.
    if (providerKey) {
      const gateway = this._byProvider.get(this._providerKey(channel, providerKey));
      if (gateway) return gateway;
    }

    // Tier 1: channel-only lookup.
    const gateway = this._byChannel.get(channel);
    if (gateway) return gateway;

    const hint = providerKey
      ? `channel "${channel}" / provider "${providerKey}"`
      : `channel "${channel}"`;
    throw new GatewayNotRegisteredException(hint);
  }

  /**
   * Check whether a gateway is registered for the given channel/provider.
   * Useful for feature-flag checks before attempting a charge.
   */
  isRegistered(channel: PaymentMethod, providerKey?: string): boolean {
    if (providerKey) {
      // Strict provider-specific check — does NOT fall through to Tier 1.
      // Use isRegistered(channel) without providerKey to check Tier 1 availability.
      return this._byProvider.has(this._providerKey(channel, providerKey));
    }
    return this._byChannel.has(channel);
  }

  /**
   * Return all registered gateways in an unspecified order.
   * Useful for health checks and startup logging.
   */
  allGateways(): IPaymentGateway[] {
    return [
      ...Array.from(this._byChannel.values()),
      ...Array.from(this._byProvider.values()),
    ];
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  private _providerKey(channel: PaymentMethod, providerKey: string): string {
    return `${channel}:${providerKey}`;
  }
}

// ─── Exception ────────────────────────────────────────────────────────────────

/**
 * Thrown by PaymentGatewayResolver.resolve() when no gateway is registered
 * for the requested channel/provider combination.
 *
 * This is a programming error — all required gateways should be registered
 * at startup. If this is thrown at runtime, it indicates a misconfiguration.
 */
export class GatewayNotRegisteredException extends Error {
  constructor(hint: string) {
    super(
      `PaymentGatewayResolver: no gateway registered for ${hint}. ` +
        `Ensure the gateway is registered at application startup.`,
    );
    this.name = 'GatewayNotRegisteredException';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
