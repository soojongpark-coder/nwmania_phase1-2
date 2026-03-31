import { AggregateRoot } from '../../../../shared/domain/base/AggregateRoot';
import { TradeId } from '../value-objects/TradeId.vo';
import { TradeState, TERMINAL_TRADE_STATES } from '../enums/TradeState.enum';
import { TradeType } from '../enums/TradeType.enum';
import { InvalidTradeTransitionException } from '../exceptions/InvalidTradeTransitionException';
import {
  TradeCreated,
  TradePaymentInitiated,
  TradePaymentFailed,
  TradeEnteredEscrow,
  TradeCompleted,
  TradeCancelled,
  TradeDisputed,
  TradeSuspended,
  TradeResumed,
  TradeSellerConfirmationRequested,
  TradeExpired,
} from '../events/TradeEvents';

// ─── Creation props ───────────────────────────────────────────────────────────

/**
 * Input required to create a brand-new Trade via Trade.create().
 * All fields are validated before the aggregate is constructed.
 */
export interface CreateTradeProps {
  buyerId: string;
  sellerId: string;
  type: TradeType;
  /** Ties this trade to the originating HTTP request for cross-domain tracing. */
  correlationId: string;
  /**
   * Optional deadline by which payment must be completed.
   *
   * Set by the application layer (typically `TradeExpirationPolicy.computeExpiresAt()`)
   * when the trade originates from a listing purchase. When omitted, the trade
   * has no automatic expiry — manual cancellation is the only path to termination.
   */
  expiresAt?: Date;
}

/**
 * Shape used when reconstituting a Trade from a persistence row.
 * The application layer passes this to Trade.reconstitute().
 */
export interface TradeSnapshot {
  id: string;
  buyerId: string;
  sellerId: string;
  type: TradeType;
  state: TradeState;
  /** Optimistic concurrency version stored in the DB. */
  version: number;
  createdAt: Date;
  updatedAt: Date;
  /** State the trade was in before SUSPENDED — used when resuming. */
  suspendedFromState?: TradeState;
  /**
   * Deadline for payment completion.
   * Set at creation time by `TradeExpirationPolicy.computeExpiresAt()`.
   * undefined for trades without an automatic expiry window.
   */
  expiresAt?: Date;
}

// ─── Valid transition table ───────────────────────────────────────────────────

/**
 * Declarative transition table.
 *
 * Maps each TradeState to the set of states it may legally transition INTO.
 * The aggregate's `assertCanTransition()` method consults this table.
 * Adding a new transition is a one-line change here — no conditionals to hunt down.
 *
 * Read as: "from state X, the trade may move to any state in Set Y".
 */
const ALLOWED_TRANSITIONS: ReadonlyMap<TradeState, ReadonlySet<TradeState>> =
  new Map([
    [
      TradeState.PENDING,
      new Set([
        TradeState.IN_PAYMENT,        // buyer initiates payment
        TradeState.CANCELLED,         // buyer or seller cancels before payment
        TradeState.SUSPENDED,         // risk flag raised pre-payment
        TradeState.CANCELLED_EXPIRED, // payment window elapsed without completion
      ]),
    ],
    [
      TradeState.IN_PAYMENT,
      new Set([
        TradeState.IN_ESCROW,         // PSP succeeded
        TradeState.PAYMENT_FAILED,    // PSP failed
        TradeState.CANCELLED,         // timeout / user cancellation
        TradeState.SUSPENDED,         // risk flag during payment window
        TradeState.CANCELLED_EXPIRED, // payment window elapsed mid-attempt
      ]),
    ],
    [
      TradeState.PAYMENT_FAILED,
      new Set([
        TradeState.IN_PAYMENT,        // buyer retries payment
        TradeState.CANCELLED,         // retry limit exceeded or user gives up
        TradeState.CANCELLED_EXPIRED, // window elapsed before buyer retried
      ]),
    ],
    [
      TradeState.IN_ESCROW,
      new Set([
        TradeState.WAITING_SELLER, // buyer confirms receipt; seller must now confirm dispatch
        TradeState.COMPLETED,      // both parties confirm (skip seller-confirmation step)
        TradeState.DISPUTED,       // either party raises a dispute
        TradeState.CANCELLED,      // admin or system cancellation
        TradeState.SUSPENDED,      // risk flag raised after escrow
      ]),
    ],
    [
      TradeState.WAITING_SELLER,
      new Set([
        TradeState.COMPLETED,  // seller confirms delivery / dispatch
        TradeState.DISPUTED,   // either party raises a dispute
        TradeState.CANCELLED,  // seller declines or admin cancels
        TradeState.SUSPENDED,  // risk flag raised while awaiting seller
      ]),
    ],
    [
      TradeState.DISPUTED,
      new Set([
        TradeState.COMPLETED,  // admin resolves: favour completion
        TradeState.CANCELLED,  // admin resolves: favour cancellation
      ]),
    ],
    [
      TradeState.SUSPENDED,
      new Set([
        TradeState.PENDING,         // risk resolved, was pre-payment
        TradeState.IN_ESCROW,       // risk resolved, was post-escrow
        TradeState.WAITING_SELLER,  // risk resolved, was awaiting seller confirmation
      ]),
    ],
    // COMPLETED, CANCELLED, and CANCELLED_EXPIRED are terminal — no outgoing transitions.
    [TradeState.COMPLETED,         new Set()],
    [TradeState.CANCELLED,         new Set()],
    [TradeState.CANCELLED_EXPIRED, new Set()],
  ]);

// ─── Trade aggregate root ─────────────────────────────────────────────────────

/**
 * Trade — the aggregate root of the Trade bounded context.
 *
 * Owns the lifecycle of a single item exchange between a buyer and a seller.
 *
 * ─── Key invariants ───────────────────────────────────────────────────────────
 *
 *   1. State transitions are only permitted via the named methods below.
 *      Setting `_state` directly is not allowed outside this class.
 *   2. Every transition method guards against illegal moves using `ALLOWED_TRANSITIONS`.
 *   3. Every successful transition raises a domain event (collected, not dispatched).
 *   4. Terminal states (COMPLETED, CANCELLED) reject all further transitions.
 *   5. The aggregate has no knowledge of Wallet, Payment, or Notification internals.
 *
 * ─── Construction ─────────────────────────────────────────────────────────────
 *
 *   New trade:         Trade.create(props)
 *   From persistence:  Trade.reconstitute(snapshot)
 *
 *   Never call `new Trade(...)` directly — the static factories enforce invariants.
 *
 * @example
 * // Create a new trade:
 * const trade = Trade.create({
 *   buyerId: 'usr_buyer',
 *   sellerId: 'usr_seller',
 *   type: TradeType.ITEM_FOR_CASH,
 *   correlationId: RequestContext.getCorrelationId(),
 * });
 *
 * // Drive it through the happy path:
 * trade.initiatePayment(correlationId);
 * trade.enterEscrow(correlationId);
 * trade.confirmDelivery(correlationId);
 *
 * // After repository.save():
 * const events = trade.pullDomainEvents();
 * await eventBus.publishAll(events);
 */
export class Trade extends AggregateRoot<TradeId> {
  private _state: TradeState;
  private _type: TradeType;
  private _buyerId: string;
  private _sellerId: string;
  private _createdAt: Date;
  private _updatedAt: Date;

  /**
   * When SUSPENDED, this records which state the trade was in before
   * the suspension so it can be restored to the correct state on resume.
   */
  private _suspendedFromState: TradeState | undefined;

  /**
   * Optional payment deadline. Set at creation time by
   * `TradeExpirationPolicy.computeExpiresAt()` for listing-based trades.
   * undefined for trades without an automatic expiry window.
   */
  private _expiresAt: Date | undefined;

  // ─── Private constructor ─────────────────────────────────────────────────

  private constructor(snapshot: TradeSnapshot) {
    super(TradeId.from(snapshot.id), snapshot.version);
    this._state              = snapshot.state;
    this._type               = snapshot.type;
    this._buyerId            = snapshot.buyerId;
    this._sellerId           = snapshot.sellerId;
    this._createdAt          = snapshot.createdAt;
    this._updatedAt          = snapshot.updatedAt;
    this._suspendedFromState = snapshot.suspendedFromState;
    this._expiresAt          = snapshot.expiresAt
      ? new Date(snapshot.expiresAt.getTime())
      : undefined;
  }

  // ─── Static factories ────────────────────────────────────────────────────

  /**
   * Create a brand-new Trade in PENDING state.
   * Raises a TradeCreated domain event.
   *
   * @throws DomainInvariantException if buyerId === sellerId.
   */
  static create(props: CreateTradeProps): Trade {
    if (props.buyerId === props.sellerId) {
      throw new Error('A trade cannot have the same buyer and seller.');
    }

    const now = new Date();
    const id = TradeId.generate();

    const trade = new Trade({
      id: id.value,
      buyerId: props.buyerId,
      sellerId: props.sellerId,
      type: props.type,
      state: TradeState.PENDING,
      version: 0,
      createdAt: now,
      updatedAt: now,
      expiresAt: props.expiresAt,
    });

    trade.addDomainEvent(
      new TradeCreated({
        tradeId: id.value,
        buyerId: props.buyerId,
        sellerId: props.sellerId,
        tradeType: props.type,
        createdAt: now,
        correlationId: props.correlationId,
      }),
    );

    return trade;
  }

  /**
   * Reconstitute a Trade from a persistence snapshot (DB row).
   * Does NOT raise domain events — we are replaying existing state.
   */
  static reconstitute(snapshot: TradeSnapshot): Trade {
    return new Trade(snapshot);
  }

  // ─── Accessors (read-only) ───────────────────────────────────────────────

  get state(): TradeState           { return this._state; }
  get type(): TradeType             { return this._type; }
  get buyerId(): string             { return this._buyerId; }
  get sellerId(): string            { return this._sellerId; }
  get createdAt(): Date             { return this._createdAt; }
  get updatedAt(): Date             { return this._updatedAt; }
  get isTerminal(): boolean         { return TERMINAL_TRADE_STATES.has(this._state); }
  get suspendedFromState(): TradeState | undefined { return this._suspendedFromState; }
  /** Payment deadline. undefined when no automatic expiry window applies. */
  get expiresAt(): Date | undefined {
    return this._expiresAt ? new Date(this._expiresAt.getTime()) : undefined;
  }

  /**
   * Produce a plain, serialisable snapshot of the aggregate's current state.
   *
   * Called exclusively by repository implementations when mapping the aggregate
   * to its persistence representation. Domain logic must never use this —
   * work with the typed entity instead.
   *
   * The snapshot carries the current `version` so the repository can enforce
   * optimistic concurrency on the next write.
   */
  toSnapshot(): TradeSnapshot {
    return {
      id:                 this._id.value,
      buyerId:            this._buyerId,
      sellerId:           this._sellerId,
      type:               this._type,
      state:              this._state,
      version:            this._version,
      createdAt:          new Date(this._createdAt.getTime()),
      updatedAt:          new Date(this._updatedAt.getTime()),
      suspendedFromState: this._suspendedFromState,
      expiresAt:          this._expiresAt ? new Date(this._expiresAt.getTime()) : undefined,
    };
  }

  // ─── State transition methods ────────────────────────────────────────────
  //
  // Pattern for every transition:
  //   1. assertCanTransition(target) — throws InvalidTradeTransitionException on failure
  //   2. Mutate private state
  //   3. addDomainEvent(...)
  //
  // The application layer is responsible for calling repository.save() and
  // then trade.pullDomainEvents() + eventBus.publishAll(...).

  /**
   * PENDING → IN_PAYMENT
   *
   * Called when the buyer submits payment details and the payment flow starts.
   * The Payment domain is notified via the TradePaymentInitiated event.
   */
  initiatePayment(correlationId: string): void {
    this.assertCanTransition(TradeState.IN_PAYMENT);

    this._state = TradeState.IN_PAYMENT;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new TradePaymentInitiated({
        tradeId: this._id.value,
        buyerId: this._buyerId,
        sellerId: this._sellerId,
        correlationId,
      }),
    );
  }

  /**
   * IN_PAYMENT → PAYMENT_FAILED
   *
   * Called by the application layer when the Payment domain reports a failure.
   * The buyer may retry (call initiatePayment again) or cancel.
   */
  markPaymentFailed(correlationId: string): void {
    this.assertCanTransition(TradeState.PAYMENT_FAILED);

    this._state = TradeState.PAYMENT_FAILED;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new TradePaymentFailed({
        tradeId: this._id.value,
        buyerId: this._buyerId,
        failedAt: this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * PAYMENT_FAILED → IN_PAYMENT
   *
   * Buyer retries after a payment failure.
   * The application layer is responsible for enforcing a retry limit before
   * calling this method; once the limit is hit, call cancel() instead.
   */
  retryPayment(correlationId: string): void {
    this.assertCanTransition(TradeState.IN_PAYMENT);

    this._state = TradeState.IN_PAYMENT;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new TradePaymentInitiated({
        tradeId: this._id.value,
        buyerId: this._buyerId,
        sellerId: this._sellerId,
        correlationId,
      }),
    );
  }

  /**
   * IN_PAYMENT → IN_ESCROW
   *
   * Called when the Payment domain confirms that the charge succeeded.
   * Funds are now held in escrow pending delivery confirmation.
   */
  enterEscrow(correlationId: string): void {
    this.assertCanTransition(TradeState.IN_ESCROW);

    this._state = TradeState.IN_ESCROW;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new TradeEnteredEscrow({
        tradeId: this._id.value,
        buyerId: this._buyerId,
        sellerId: this._sellerId,
        escrowAt: this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * IN_ESCROW → WAITING_SELLER
   *
   * The buyer has confirmed they are ready to receive the item; the platform
   * notifies the seller and waits for seller confirmation before releasing
   * escrowed funds.
   *
   * The seller must then call `confirmDelivery()` to complete the trade, or
   * either party may raise a dispute or cancel.
   *
   * The Trade has NO knowledge of how or when the seller is notified —
   * that is handled downstream by subscribers of `TradeSellerConfirmationRequested`.
   */
  requestSellerConfirmation(correlationId: string): void {
    this.assertCanTransition(TradeState.WAITING_SELLER);

    this._state     = TradeState.WAITING_SELLER;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new TradeSellerConfirmationRequested({
        tradeId:     this._id.value,
        buyerId:     this._buyerId,
        sellerId:    this._sellerId,
        requestedAt: this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * IN_ESCROW | WAITING_SELLER → COMPLETED
   *
   * Both parties have confirmed the exchange. Funds are released to the seller.
   * TERMINAL — no further transitions are possible after this.
   */
  confirmDelivery(correlationId: string): void {
    this.assertCanTransition(TradeState.COMPLETED);

    this._state = TradeState.COMPLETED;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new TradeCompleted({
        tradeId: this._id.value,
        buyerId: this._buyerId,
        sellerId: this._sellerId,
        completedAt: this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * Any non-terminal state → CANCELLED
   *
   * Cancellation is allowed from: PENDING, IN_PAYMENT, PAYMENT_FAILED,
   * IN_ESCROW, DISPUTED, SUSPENDED.
   *
   * The `reason` string is included in the TradeCancelled event so that
   * downstream subscribers (Wallet, Payment, Notification) can tailor their
   * response (e.g. issue a refund only if payment was captured).
   *
   * TERMINAL — no further transitions after cancellation.
   */
  cancel(reason: string, correlationId: string): void {
    this.assertCanTransition(TradeState.CANCELLED);

    const cancelledFromState = this._state;
    this._state = TradeState.CANCELLED;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new TradeCancelled({
        tradeId: this._id.value,
        buyerId: this._buyerId,
        sellerId: this._sellerId,
        cancelledAt: this._updatedAt,
        cancelledFromState,
        reason,
        correlationId,
      }),
    );
  }

  /**
   * IN_ESCROW → DISPUTED
   *
   * Either party raises a dispute. The trade is blocked pending manual review
   * by a support agent or admin.
   *
   * @param raisedByUserId - ID of the user who raised the dispute.
   * @param reason         - Free-text description of the dispute.
   */
  raiseDispute(
    raisedByUserId: string,
    reason: string,
    correlationId: string,
  ): void {
    this.assertCanTransition(TradeState.DISPUTED);

    this._state = TradeState.DISPUTED;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new TradeDisputed({
        tradeId: this._id.value,
        raisedByUserId,
        reason,
        disputedAt: this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * PENDING | IN_PAYMENT | IN_ESCROW | WAITING_SELLER → SUSPENDED
   *
   * The Risk domain has raised a flag against this trade. The trade is blocked
   * from further progression until the flag is resolved.
   *
   * Stores `_suspendedFromState` so resume() knows which state to return to.
   *
   * @param riskFlagId - The ID of the risk flag that triggered the suspension.
   */
  suspend(riskFlagId: string, correlationId: string): void {
    this.assertCanTransition(TradeState.SUSPENDED);

    this._suspendedFromState = this._state;
    this._state = TradeState.SUSPENDED;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new TradeSuspended({
        tradeId: this._id.value,
        riskFlagId,
        suspendedAt: this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * SUSPENDED → PENDING | IN_ESCROW | WAITING_SELLER
   *
   * The Risk domain has resolved the flag. The trade resumes from the state
   * it was in before suspension.
   *
   * @throws InvalidTradeTransitionException if the stored suspendedFromState
   *         is not a valid resume target (guards against corrupt snapshots).
   */
  resume(correlationId: string): void {
    if (this._state !== TradeState.SUSPENDED) {
      throw new InvalidTradeTransitionException(
        this._id.value,
        this._state,
        TradeState.PENDING, // placeholder for "resume target"
      );
    }

    // Determine resume target from the pre-suspension state.
    const resumeTarget =
      this._suspendedFromState === TradeState.IN_ESCROW
        ? TradeState.IN_ESCROW
        : this._suspendedFromState === TradeState.WAITING_SELLER
          ? TradeState.WAITING_SELLER
          : TradeState.PENDING;

    // Validate the resume target is actually reachable from SUSPENDED.
    this.assertCanTransition(resumeTarget);

    this._state = resumeTarget;
    this._suspendedFromState = undefined;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new TradeResumed({
        tradeId: this._id.value,
        resumedAt: this._updatedAt,
        resumedToState: resumeTarget,
        correlationId,
      }),
    );
  }

  /**
   * PENDING | IN_PAYMENT | PAYMENT_FAILED → CANCELLED_EXPIRED
   *
   * Called by the application layer (ExpireTradeUseCase / expiry background job)
   * when the payment window has elapsed without the buyer completing payment.
   *
   * This method only transitions the Trade state. The caller is responsible for:
   *   1. Verifying that the expiry deadline has actually passed (TradeExpirationPolicy).
   *   2. Releasing any active wallet reservation before or after this call.
   *   3. Persisting the trade via the repository.
   *   4. Dispatching the TradeExpired domain event via the event bus.
   *
   * TERMINAL — no further transitions are possible after expiration.
   *
   * @throws InvalidTradeTransitionException if the current state is not expirable.
   */
  expire(correlationId: string): void {
    this.assertCanTransition(TradeState.CANCELLED_EXPIRED);

    const expiredFromState = this._state;
    this._state     = TradeState.CANCELLED_EXPIRED;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new TradeExpired({
        tradeId:          this._id.value,
        buyerId:          this._buyerId,
        sellerId:         this._sellerId,
        expiredAt:        this._updatedAt,
        expiredFromState,
        correlationId,
      }),
    );
  }

  // ─── Guard ───────────────────────────────────────────────────────────────

  /**
   * Verifies that transitioning to `target` is permitted from `this._state`.
   * Throws `InvalidTradeTransitionException` if not.
   *
   * Called at the top of every transition method — never skipped.
   */
  private assertCanTransition(target: TradeState): void {
    const allowed = ALLOWED_TRANSITIONS.get(this._state);
    if (!allowed || !allowed.has(target)) {
      throw new InvalidTradeTransitionException(
        this._id.value,
        this._state,
        target,
      );
    }
  }
}
