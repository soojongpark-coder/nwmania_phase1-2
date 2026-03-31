import { BaseDomainEvent } from '../../../../shared/domain/base/DomainEvent';
import { TradeState } from '../enums/TradeState.enum';
import { TradeType } from '../enums/TradeType.enum';

/**
 * Trade domain events.
 *
 * Naming convention: `trade.<entity>.<past-tense-verb>`
 *
 * Rules:
 *   - Every field is readonly — events are immutable facts.
 *   - No aggregate instances in the payload — only scalar values and IDs.
 *   - Include enough data so a subscriber can act without querying the DB.
 *   - Every event carries `correlationId` from the originating request context.
 *
 * Events are collected on the Trade aggregate via `addDomainEvent()` and
 * dispatched by the application layer AFTER a successful repository.save().
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a new trade is created (offer matched, waiting for payment).
 *
 * Subscribers: Notification (send offer confirmation), Risk (pre-trade check).
 */
export class TradeCreated extends BaseDomainEvent {
  readonly eventType = 'trade.trade.created';

  readonly buyerId: string;
  readonly sellerId: string;
  readonly tradeType: TradeType;
  readonly createdAt: Date;

  constructor(payload: {
    tradeId: string;
    buyerId: string;
    sellerId: string;
    tradeType: TradeType;
    createdAt: Date;
    correlationId: string;
  }) {
    super(payload.tradeId, payload.correlationId);
    this.buyerId = payload.buyerId;
    this.sellerId = payload.sellerId;
    this.tradeType = payload.tradeType;
    this.createdAt = payload.createdAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the buyer initiates payment (trade moves PENDING → IN_PAYMENT).
 *
 * Subscribers: Payment (begin the charge), Notification (payment pending notice).
 */
export class TradePaymentInitiated extends BaseDomainEvent {
  readonly eventType = 'trade.trade.payment_initiated';

  readonly buyerId: string;
  readonly sellerId: string;

  constructor(payload: {
    tradeId: string;
    buyerId: string;
    sellerId: string;
    correlationId: string;
  }) {
    super(payload.tradeId, payload.correlationId);
    this.buyerId = payload.buyerId;
    this.sellerId = payload.sellerId;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when payment failed (trade moves IN_PAYMENT → PAYMENT_FAILED).
 *
 * Subscribers: Notification (alert buyer), Payment (to update its own records).
 */
export class TradePaymentFailed extends BaseDomainEvent {
  readonly eventType = 'trade.trade.payment_failed';

  readonly buyerId: string;
  readonly failedAt: Date;

  constructor(payload: {
    tradeId: string;
    buyerId: string;
    failedAt: Date;
    correlationId: string;
  }) {
    super(payload.tradeId, payload.correlationId);
    this.buyerId = payload.buyerId;
    this.failedAt = payload.failedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when payment succeeds and funds enter escrow (IN_PAYMENT → IN_ESCROW).
 *
 * Subscribers: Wallet (place hold), Notification (escrow confirmation to both parties).
 */
export class TradeEnteredEscrow extends BaseDomainEvent {
  readonly eventType = 'trade.trade.entered_escrow';

  readonly buyerId: string;
  readonly sellerId: string;
  readonly escrowAt: Date;

  constructor(payload: {
    tradeId: string;
    buyerId: string;
    sellerId: string;
    escrowAt: Date;
    correlationId: string;
  }) {
    super(payload.tradeId, payload.correlationId);
    this.buyerId = payload.buyerId;
    this.sellerId = payload.sellerId;
    this.escrowAt = payload.escrowAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when both parties confirm the exchange (IN_ESCROW → COMPLETED).
 *
 * Subscribers: Wallet (release escrow to seller), Notification (completion receipt),
 *              Risk (post-trade evaluation).
 */
export class TradeCompleted extends BaseDomainEvent {
  readonly eventType = 'trade.trade.completed';

  readonly buyerId: string;
  readonly sellerId: string;
  readonly completedAt: Date;

  constructor(payload: {
    tradeId: string;
    buyerId: string;
    sellerId: string;
    completedAt: Date;
    correlationId: string;
  }) {
    super(payload.tradeId, payload.correlationId);
    this.buyerId = payload.buyerId;
    this.sellerId = payload.sellerId;
    this.completedAt = payload.completedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a trade is cancelled from any non-terminal state.
 *
 * Subscribers: Wallet (release hold if in escrow), Notification (cancellation notice),
 *              Payment (issue refund if payment was captured).
 */
export class TradeCancelled extends BaseDomainEvent {
  readonly eventType = 'trade.trade.cancelled';

  readonly buyerId: string;
  readonly sellerId: string;
  readonly cancelledAt: Date;
  /** The state the trade was in before cancellation. Helps subscribers decide what to undo. */
  readonly cancelledFromState: TradeState;
  /** Who or what initiated the cancellation. */
  readonly reason: string;

  constructor(payload: {
    tradeId: string;
    buyerId: string;
    sellerId: string;
    cancelledAt: Date;
    cancelledFromState: TradeState;
    reason: string;
    correlationId: string;
  }) {
    super(payload.tradeId, payload.correlationId);
    this.buyerId = payload.buyerId;
    this.sellerId = payload.sellerId;
    this.cancelledAt = payload.cancelledAt;
    this.cancelledFromState = payload.cancelledFromState;
    this.reason = payload.reason;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a party opens a dispute (IN_ESCROW → DISPUTED).
 *
 * Subscribers: Notification (alert both parties and support team),
 *              Risk (flag the trade for review).
 */
export class TradeDisputed extends BaseDomainEvent {
  readonly eventType = 'trade.trade.disputed';

  readonly raisedByUserId: string;
  readonly reason: string;
  readonly disputedAt: Date;

  constructor(payload: {
    tradeId: string;
    raisedByUserId: string;
    reason: string;
    disputedAt: Date;
    correlationId: string;
  }) {
    super(payload.tradeId, payload.correlationId);
    this.raisedByUserId = payload.raisedByUserId;
    this.reason = payload.reason;
    this.disputedAt = payload.disputedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the Risk domain flags this trade and blocks its progression.
 *
 * Subscribers: Notification (alert both parties), Risk (acknowledge).
 */
export class TradeSuspended extends BaseDomainEvent {
  readonly eventType = 'trade.trade.suspended';

  readonly suspendedAt: Date;
  readonly riskFlagId: string;

  constructor(payload: {
    tradeId: string;
    riskFlagId: string;
    suspendedAt: Date;
    correlationId: string;
  }) {
    super(payload.tradeId, payload.correlationId);
    this.riskFlagId = payload.riskFlagId;
    this.suspendedAt = payload.suspendedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a Risk flag is resolved and the trade resumes.
 * (SUSPENDED → PENDING or SUSPENDED → IN_ESCROW)
 *
 * Subscribers: Notification (inform parties that the trade is unblocked).
 */
export class TradeResumed extends BaseDomainEvent {
  readonly eventType = 'trade.trade.resumed';

  readonly resumedAt: Date;
  readonly resumedToState: TradeState;

  constructor(payload: {
    tradeId: string;
    resumedAt: Date;
    resumedToState: TradeState;
    correlationId: string;
  }) {
    super(payload.tradeId, payload.correlationId);
    this.resumedAt = payload.resumedAt;
    this.resumedToState = payload.resumedToState;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the trade moves from IN_ESCROW to WAITING_SELLER.
 * The buyer's payment has been escrowed; the seller is now asked to confirm
 * they will deliver the item before the platform releases funds.
 *
 * Subscribers: Notification (alert seller, start confirmation timer),
 *              Risk (post-escrow check before release).
 */
export class TradeSellerConfirmationRequested extends BaseDomainEvent {
  readonly eventType = 'trade.trade.seller_confirmation_requested';

  readonly buyerId: string;
  readonly sellerId: string;
  readonly requestedAt: Date;

  constructor(payload: {
    tradeId: string;
    buyerId: string;
    sellerId: string;
    requestedAt: Date;
    correlationId: string;
  }) {
    super(payload.tradeId, payload.correlationId);
    this.buyerId     = payload.buyerId;
    this.sellerId    = payload.sellerId;
    this.requestedAt = payload.requestedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a trade is automatically expired because payment was not
 * completed within the allowed time window.
 * (PENDING | IN_PAYMENT | PAYMENT_FAILED → CANCELLED_EXPIRED)
 *
 * Subscribers:
 *   - Wallet  (release any active reservation — funds returned to buyer).
 *   - Listing (restock quantity if the listing was decremented on trade creation).
 *   - Notification (alert both buyer and seller that the trade window closed).
 */
export class TradeExpired extends BaseDomainEvent {
  readonly eventType = 'trade.trade.expired';

  readonly buyerId: string;
  readonly sellerId: string;
  readonly expiredAt: Date;
  /** The state the trade was in immediately before expiration. */
  readonly expiredFromState: TradeState;

  constructor(payload: {
    tradeId: string;
    buyerId: string;
    sellerId: string;
    expiredAt: Date;
    expiredFromState: TradeState;
    correlationId: string;
  }) {
    super(payload.tradeId, payload.correlationId);
    this.buyerId          = payload.buyerId;
    this.sellerId         = payload.sellerId;
    this.expiredAt        = payload.expiredAt;
    this.expiredFromState = payload.expiredFromState;
  }
}
