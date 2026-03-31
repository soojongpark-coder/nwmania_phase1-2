import { PaymentMethod } from '../../domain/enums/PaymentMethod.enum';
import {
  IPaymentGateway,
  ChargeRequest,
  ChargeResult,
  VoidRequest,
  VoidResult,
  MileageChargeMetadata,
} from '../../application/gateway/IPaymentGateway';
import {
  IWalletPaymentPort,
} from '../../application/ports/IWalletPaymentPort';

/**
 * MileagePaymentGateway — charges a buyer by settling a pre-placed wallet reservation.
 *
 * ─── Flow ─────────────────────────────────────────────────────────────────────
 *
 *   The use case is responsible for:
 *     1. Creating an active wallet reservation BEFORE calling charge().
 *        (via ReserveWalletAmountUseCase — not this gateway's concern)
 *     2. Including `walletId` and `reservationId` in `request.metadata`.
 *     3. Calling releaseReservation() (or this gateway) on charge failure.
 *
 *   This gateway:
 *     1. Extracts walletId and reservationId from request.metadata.
 *     2. Calls IWalletPaymentPort.settleReservation() to confirm the deduction.
 *     3. Returns SUCCEEDED (synchronous) or FAILED with the wallet's reason.
 *
 * ─── Why PENDING is never returned ───────────────────────────────────────────
 *
 *   Mileage deduction is synchronous — the wallet either settles the reservation
 *   immediately or rejects it. There is no async confirmation step.
 *   PENDING is an EXTERNAL_PG concept.
 *
 * ─── Service boundary ─────────────────────────────────────────────────────────
 *
 *   This gateway NEVER imports or touches WalletAccount, WalletId, Money, or
 *   any other wallet domain type directly. All wallet operations go through
 *   IWalletPaymentPort — the explicit service boundary between domains.
 *
 * @example
 * const gateway = new MileagePaymentGateway(walletPaymentPort);
 *
 * const result = await gateway.charge({
 *   transactionId:    txId,
 *   paymentRequestId: payment.id.value,
 *   payerId:          'usr_buyer',
 *   amount:           50_000,
 *   currency:         'KRW',
 *   channel:          PaymentMethod.MILEAGE,
 *   correlationId:    correlationId,
 *   metadata: {
 *     walletId:     'wallet-uuid',
 *     reservationId: 'reservation-uuid',
 *   } satisfies MileageChargeMetadata,
 * });
 *
 * // result.status: 'SUCCEEDED' | 'FAILED'
 */
export class MileagePaymentGateway implements IPaymentGateway {
  readonly channel     = PaymentMethod.MILEAGE;
  readonly providerKey = undefined; // MILEAGE has only one implementation.

  constructor(private readonly _walletPort: IWalletPaymentPort) {}

  // ─── charge() ─────────────────────────────────────────────────────────────

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    this._assertChannel(request.channel);
    const { walletId, reservationId } = this._extractMetadata(request);

    const result = await this._walletPort.settleReservation({
      walletId,
      reservationId,
      correlationId: request.correlationId,
    });

    if (result.status === 'SETTLED') {
      return { status: 'SUCCEEDED', pgReference: null };
    }

    return { status: 'FAILED', reason: result.reason };
  }

  // ─── void() ───────────────────────────────────────────────────────────────

  /**
   * Release the wallet reservation, reversing an in-flight MILEAGE charge.
   *
   * For MILEAGE, "voiding" a submitted transaction means releasing the
   * reservation so the funds become available again in the buyer's wallet.
   *
   * Unlike EXTERNAL_PG, mileage has no async confirmation step, so void()
   * is only called when the PaymentRequest is cancelled before the settlement
   * is confirmed (which would be unusual — mileage settle is synchronous).
   * This is included for interface completeness and Phase 2 safety.
   *
   * @throws GatewayMetadataException if walletId/reservationId are missing.
   */
  async void(request: VoidRequest): Promise<VoidResult> {
    const { walletId, reservationId } = this._extractVoidMetadata(request);

    const result = await this._walletPort.releaseReservation({
      walletId,
      reservationId,
      correlationId: request.correlationId,
    });

    if (result.status === 'RELEASED') {
      return { status: 'VOIDED' };
    }

    return { status: 'FAILED', reason: result.reason };
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  private _assertChannel(channel: PaymentMethod): void {
    if (channel !== PaymentMethod.MILEAGE) {
      throw new GatewayChannelMismatchException(PaymentMethod.MILEAGE, channel);
    }
  }

  private _extractMetadata(request: ChargeRequest): MileageChargeMetadata {
    const meta = request.metadata as MileageChargeMetadata | undefined;
    if (!meta?.walletId || !meta?.reservationId) {
      throw new GatewayMetadataException(
        PaymentMethod.MILEAGE,
        'charge',
        'metadata must include { walletId: string, reservationId: string }',
      );
    }
    return { walletId: meta.walletId, reservationId: meta.reservationId };
  }

  private _extractVoidMetadata(request: VoidRequest): MileageChargeMetadata {
    const meta = request.metadata as MileageChargeMetadata | undefined;
    if (!meta?.walletId || !meta?.reservationId) {
      throw new GatewayMetadataException(
        PaymentMethod.MILEAGE,
        'void',
        'metadata must include { walletId: string, reservationId: string }',
      );
    }
    return { walletId: meta.walletId, reservationId: meta.reservationId };
  }
}

// ─── Gateway-specific exceptions ──────────────────────────────────────────────

/**
 * Thrown when a gateway receives a ChargeRequest for the wrong channel.
 * Indicates a programming error in the use case or resolver setup.
 */
export class GatewayChannelMismatchException extends Error {
  constructor(expected: PaymentMethod, received: PaymentMethod) {
    super(
      `Gateway channel mismatch: expected "${expected}", received "${received}". ` +
        `Ensure PaymentGatewayResolver routes to the correct gateway.`,
    );
    this.name = 'GatewayChannelMismatchException';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Thrown when required channel-specific metadata is missing from ChargeRequest.
 * Indicates a programming error at the call site.
 */
export class GatewayMetadataException extends Error {
  constructor(channel: PaymentMethod, operation: string, hint: string) {
    super(
      `${channel} gateway "${operation}" metadata error: ${hint}`,
    );
    this.name = 'GatewayMetadataException';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
