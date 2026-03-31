import { BaseDomainEvent } from '../../../../shared/domain/base/DomainEvent';

/**
 * Wallet domain events.
 *
 * Naming convention: `wallet.wallet.<past-tense-verb>`
 *
 * Rules:
 *   - Every field is readonly — events are immutable facts.
 *   - No aggregate instances in the payload — only scalars and IDs.
 *   - Include enough data so a subscriber can act without a DB query.
 *   - Amount fields use integer cents/smallest-unit (matching Money.amount).
 *   - All events carry `correlationId` from the originating request.
 *
 * Events are collected on WalletAccount via `addDomainEvent()` and dispatched
 * by the application layer AFTER a successful repository.save().
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a new WalletAccount is opened.
 *
 * Subscribers: Notification (welcome / wallet-ready message).
 */
export class WalletOpened extends BaseDomainEvent {
  readonly eventType = 'wallet.wallet.opened';

  readonly userId: string;
  readonly currency: string;
  readonly openedAt: Date;

  constructor(payload: {
    walletId: string;
    userId: string;
    currency: string;
    openedAt: Date;
    correlationId: string;
  }) {
    super(payload.walletId, payload.correlationId);
    this.userId = payload.userId;
    this.currency = payload.currency;
    this.openedAt = payload.openedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when funds are credited to the wallet's available balance.
 *
 * Subscribers: Notification (credit confirmation), Audit log.
 */
export class WalletCredited extends BaseDomainEvent {
  readonly eventType = 'wallet.wallet.credited';

  readonly userId: string;
  /** Integer amount in smallest currency unit. */
  readonly amount: number;
  readonly currency: string;
  readonly availableBalanceAfter: number;
  readonly referenceId: string;
  readonly referenceType: string;

  constructor(payload: {
    walletId: string;
    userId: string;
    amount: number;
    currency: string;
    availableBalanceAfter: number;
    referenceId: string;
    referenceType: string;
    correlationId: string;
  }) {
    super(payload.walletId, payload.correlationId);
    this.userId                = payload.userId;
    this.amount                = payload.amount;
    this.currency              = payload.currency;
    this.availableBalanceAfter = payload.availableBalanceAfter;
    this.referenceId           = payload.referenceId;
    this.referenceType         = payload.referenceType;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when funds are debited from the wallet's available balance.
 *
 * Subscribers: Notification (debit confirmation), Audit log.
 */
export class WalletDebited extends BaseDomainEvent {
  readonly eventType = 'wallet.wallet.debited';

  readonly userId: string;
  readonly amount: number;
  readonly currency: string;
  readonly availableBalanceAfter: number;
  readonly referenceId: string;
  readonly referenceType: string;

  constructor(payload: {
    walletId: string;
    userId: string;
    amount: number;
    currency: string;
    availableBalanceAfter: number;
    referenceId: string;
    referenceType: string;
    correlationId: string;
  }) {
    super(payload.walletId, payload.correlationId);
    this.userId                = payload.userId;
    this.amount                = payload.amount;
    this.currency              = payload.currency;
    this.availableBalanceAfter = payload.availableBalanceAfter;
    this.referenceId           = payload.referenceId;
    this.referenceType         = payload.referenceType;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a reservation is created (funds moved from available to reserved).
 *
 * Subscribers: Notification (hold confirmation).
 */
export class WalletReservationCreated extends BaseDomainEvent {
  readonly eventType = 'wallet.wallet.reservation_created';

  readonly userId: string;
  readonly reservationId: string;
  readonly amount: number;
  readonly currency: string;
  readonly availableBalanceAfter: number;
  readonly reservedBalanceAfter: number;
  readonly referenceId: string;
  readonly referenceType: string;
  readonly expiresAt: Date | undefined;

  constructor(payload: {
    walletId: string;
    userId: string;
    reservationId: string;
    amount: number;
    currency: string;
    availableBalanceAfter: number;
    reservedBalanceAfter: number;
    referenceId: string;
    referenceType: string;
    expiresAt: Date | undefined;
    correlationId: string;
  }) {
    super(payload.walletId, payload.correlationId);
    this.userId                 = payload.userId;
    this.reservationId          = payload.reservationId;
    this.amount                 = payload.amount;
    this.currency               = payload.currency;
    this.availableBalanceAfter  = payload.availableBalanceAfter;
    this.reservedBalanceAfter   = payload.reservedBalanceAfter;
    this.referenceId            = payload.referenceId;
    this.referenceType          = payload.referenceType;
    this.expiresAt              = payload.expiresAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a reservation is released (held funds returned to available).
 *
 * Subscribers: Notification (hold released), Trade domain (acknowledge).
 */
export class WalletReservationReleased extends BaseDomainEvent {
  readonly eventType = 'wallet.wallet.reservation_released';

  readonly userId: string;
  readonly reservationId: string;
  readonly amount: number;
  readonly currency: string;
  readonly availableBalanceAfter: number;
  readonly referenceId: string;

  constructor(payload: {
    walletId: string;
    userId: string;
    reservationId: string;
    amount: number;
    currency: string;
    availableBalanceAfter: number;
    referenceId: string;
    correlationId: string;
  }) {
    super(payload.walletId, payload.correlationId);
    this.userId                = payload.userId;
    this.reservationId         = payload.reservationId;
    this.amount                = payload.amount;
    this.currency              = payload.currency;
    this.availableBalanceAfter = payload.availableBalanceAfter;
    this.referenceId           = payload.referenceId;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a reservation is settled (held funds disbursed, leave wallet).
 *
 * Subscribers: Payment (confirm disbursement), Notification (transfer confirmation).
 */
export class WalletReservationSettled extends BaseDomainEvent {
  readonly eventType = 'wallet.wallet.reservation_settled';

  readonly userId: string;
  readonly reservationId: string;
  readonly amount: number;
  readonly currency: string;
  readonly reservedBalanceAfter: number;
  readonly referenceId: string;

  constructor(payload: {
    walletId: string;
    userId: string;
    reservationId: string;
    amount: number;
    currency: string;
    reservedBalanceAfter: number;
    referenceId: string;
    correlationId: string;
  }) {
    super(payload.walletId, payload.correlationId);
    this.userId               = payload.userId;
    this.reservationId        = payload.reservationId;
    this.amount               = payload.amount;
    this.currency             = payload.currency;
    this.reservedBalanceAfter = payload.reservedBalanceAfter;
    this.referenceId          = payload.referenceId;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the wallet is frozen by an admin or risk system.
 *
 * Subscribers: Notification (alert user), Risk (acknowledge).
 */
export class WalletFrozen extends BaseDomainEvent {
  readonly eventType = 'wallet.wallet.frozen';

  readonly userId: string;
  readonly reason: string;
  readonly frozenAt: Date;

  constructor(payload: {
    walletId: string;
    userId: string;
    reason: string;
    frozenAt: Date;
    correlationId: string;
  }) {
    super(payload.walletId, payload.correlationId);
    this.userId   = payload.userId;
    this.reason   = payload.reason;
    this.frozenAt = payload.frozenAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a frozen wallet is unfrozen and operations are restored.
 *
 * Subscribers: Notification (inform user wallet is active again).
 */
export class WalletUnfrozen extends BaseDomainEvent {
  readonly eventType = 'wallet.wallet.unfrozen';

  readonly userId: string;
  readonly unfrozenAt: Date;

  constructor(payload: {
    walletId: string;
    userId: string;
    unfrozenAt: Date;
    correlationId: string;
  }) {
    super(payload.walletId, payload.correlationId);
    this.userId     = payload.userId;
    this.unfrozenAt = payload.unfrozenAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a wallet is permanently closed.
 *
 * Closing is only permitted when total balance is zero and there are no active
 * reservations.
 *
 * Subscribers: Notification (closure confirmation), Compliance (record retention).
 */
export class WalletClosed extends BaseDomainEvent {
  readonly eventType = 'wallet.wallet.closed';

  readonly userId: string;
  readonly closedAt: Date;

  constructor(payload: {
    walletId: string;
    userId: string;
    closedAt: Date;
    correlationId: string;
  }) {
    super(payload.walletId, payload.correlationId);
    this.userId   = payload.userId;
    this.closedAt = payload.closedAt;
  }
}
