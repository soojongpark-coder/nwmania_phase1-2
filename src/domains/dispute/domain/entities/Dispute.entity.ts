import { AggregateRoot }             from '../../../../shared/domain/base/AggregateRoot';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import { DisputeId }                from '../value-objects/DisputeId.vo';
import { DisputeResolution, DisputeOutcome } from '../value-objects/DisputeResolution.vo';
import {
  DisputeState,
  TERMINAL_DISPUTE_STATES,
  ALLOWED_DISPUTE_TRANSITIONS,
}                                    from '../enums/DisputeState.enum';
import { DisputeReason }             from '../enums/DisputeReason.enum';
import {
  DisputeTimelineEntry,
  DisputeTimelineEntrySnapshot,
  createTimelineEntry,
  reconstitueTimelineEntry,
}                                    from '../models/DisputeTimelineEntry';
import {
  DisputeRaised,
  DisputeReviewStarted,
  DisputeEvidenceRequested,
  DisputeEvidenceSubmitted,
  DisputeResolved,
  DisputeCancelled,
}                                    from '../events/DisputeEvents';
import {
  InvalidDisputeTransitionException,
  DisputeReasonRequiredException,
}                                    from '../exceptions/DisputeExceptions';

// ─── Constants ────────────────────────────────────────────────────────────────

const DESCRIPTION_MAX_LENGTH = 2000;
const REASON_MAX_LENGTH      = 1000;
const NOTE_MAX_LENGTH        = 2000;

// ─── Snapshot ─────────────────────────────────────────────────────────────────

export interface DisputeSnapshot {
  readonly id:             string;
  readonly tradeId:        string;
  readonly raisedByUserId: string;
  readonly againstUserId:  string;
  readonly reason:         DisputeReason;
  readonly description:    string;
  readonly state:          DisputeState;
  readonly assignedTo:     string | null;
  readonly timeline:       readonly DisputeTimelineEntrySnapshot[];
  readonly resolution:     {
    readonly outcome:    DisputeOutcome;
    readonly resolvedBy: string;
    readonly reason:     string;
    readonly resolvedAt: Date;
  } | null;
  readonly version:        number;
  readonly createdAt:      Date;
  readonly updatedAt:      Date;
}

// ─── Creation props ───────────────────────────────────────────────────────────

export interface CreateDisputeProps {
  tradeId:        string;
  raisedByUserId: string;
  againstUserId:  string;
  reason:         DisputeReason;
  description:    string;
  correlationId:  string;
}

// ─── Aggregate Root ───────────────────────────────────────────────────────────

/**
 * Dispute — aggregate root for the dispute resolution lifecycle.
 *
 * A Dispute is a separate aggregate from Trade. It references the Trade
 * by `tradeId` but does not embed or import the Trade entity. The two
 * aggregates have independent lifecycles coordinated at the application layer.
 *
 * ─── Responsibility boundary ──────────────────────────────────────────────────
 *
 *   IN scope:
 *     - Dispute lifecycle (RAISED → UNDER_REVIEW → RESOLVED/CANCELLED)
 *     - Timeline of actions (append-only audit log)
 *     - Resolution outcome recording
 *     - Reviewer assignment
 *
 *   OUT of scope:
 *     - Trade state transitions (Trade domain)
 *     - Wallet/Payment mutations (application layer orchestration)
 *     - Admin UI rendering (infrastructure layer)
 *
 * ─── Construction ─────────────────────────────────────────────────────────────
 *
 *   New:              Dispute.raise(props)          — starts RAISED
 *   From persistence: Dispute.reconstitute(snap)    — replays stored state
 */
export class Dispute extends AggregateRoot<DisputeId> {
  private _tradeId:        string;
  private _raisedByUserId: string;
  private _againstUserId:  string;
  private _reason:         DisputeReason;
  private _description:    string;
  private _state:          DisputeState;
  private _assignedTo:     string | null;
  private _timeline:       DisputeTimelineEntry[];
  private _resolution:     DisputeResolution | null;
  private _createdAt:      Date;
  private _updatedAt:      Date;

  // ─── Private constructor ───────────────────────────────────────────────────

  private constructor(snapshot: DisputeSnapshot) {
    super(DisputeId.from(snapshot.id), snapshot.version);
    this._tradeId        = snapshot.tradeId;
    this._raisedByUserId = snapshot.raisedByUserId;
    this._againstUserId  = snapshot.againstUserId;
    this._reason         = snapshot.reason;
    this._description    = snapshot.description;
    this._state          = snapshot.state;
    this._assignedTo     = snapshot.assignedTo;
    this._timeline       = (snapshot.timeline ?? []).map(reconstitueTimelineEntry);
    this._resolution     = snapshot.resolution
      ? DisputeResolution.reconstitute(snapshot.resolution)
      : null;
    this._createdAt      = new Date(snapshot.createdAt.getTime());
    this._updatedAt      = new Date(snapshot.updatedAt.getTime());
  }

  // ─── Static factories ──────────────────────────────────────────────────────

  /**
   * Raise a new dispute. Starts in RAISED state.
   */
  static raise(props: CreateDisputeProps): Dispute {
    if (!props.tradeId || props.tradeId.trim().length === 0) {
      throw new DomainInvariantException('Dispute', 'tradeId must not be empty');
    }
    if (!props.raisedByUserId || props.raisedByUserId.trim().length === 0) {
      throw new DomainInvariantException('Dispute', 'raisedByUserId must not be empty');
    }
    if (!props.againstUserId || props.againstUserId.trim().length === 0) {
      throw new DomainInvariantException('Dispute', 'againstUserId must not be empty');
    }
    if (!props.description || props.description.trim().length === 0) {
      throw new DomainInvariantException('Dispute', 'description must not be empty');
    }
    if (props.description.trim().length > DESCRIPTION_MAX_LENGTH) {
      throw new DomainInvariantException(
        'Dispute',
        `description must not exceed ${DESCRIPTION_MAX_LENGTH} characters`,
      );
    }
    if (props.raisedByUserId === props.againstUserId) {
      throw new DomainInvariantException('Dispute', 'cannot raise a dispute against yourself');
    }

    const now = new Date();
    const id  = DisputeId.generate();

    const initialEntry = createTimelineEntry('DISPUTE_RAISED', props.raisedByUserId, props.description);

    const dispute = new Dispute({
      id:             id.value,
      tradeId:        props.tradeId.trim(),
      raisedByUserId: props.raisedByUserId.trim(),
      againstUserId:  props.againstUserId.trim(),
      reason:         props.reason,
      description:    props.description.trim(),
      state:          DisputeState.RAISED,
      assignedTo:     null,
      timeline:       [initialEntry],
      resolution:     null,
      version:        0,
      createdAt:      now,
      updatedAt:      now,
    });

    dispute.addDomainEvent(
      new DisputeRaised({
        disputeId:      id.value,
        tradeId:        props.tradeId.trim(),
        raisedByUserId: props.raisedByUserId.trim(),
        againstUserId:  props.againstUserId.trim(),
        reason:         props.reason,
        description:    props.description.trim(),
        raisedAt:       now,
        correlationId:  props.correlationId,
      }),
    );

    return dispute;
  }

  /** Reconstitute from persistence. Does NOT raise events. */
  static reconstitute(snapshot: DisputeSnapshot): Dispute {
    return new Dispute(snapshot);
  }

  // ─── Accessors ─────────────────────────────────────────────────────────────

  get tradeId():        string                     { return this._tradeId; }
  get raisedByUserId(): string                     { return this._raisedByUserId; }
  get againstUserId():  string                     { return this._againstUserId; }
  get reason():         DisputeReason              { return this._reason; }
  get description():    string                     { return this._description; }
  get state():          DisputeState               { return this._state; }
  get assignedTo():     string | null              { return this._assignedTo; }
  get resolution():     DisputeResolution | null   { return this._resolution; }
  get createdAt():      Date                       { return new Date(this._createdAt.getTime()); }
  get updatedAt():      Date                       { return new Date(this._updatedAt.getTime()); }
  get isTerminal():     boolean                    { return TERMINAL_DISPUTE_STATES.has(this._state); }

  /** Returns a defensive copy of the timeline. */
  get timeline(): readonly DisputeTimelineEntry[] {
    return [...this._timeline];
  }

  // ─── State transitions ─────────────────────────────────────────────────────

  /**
   * RAISED → UNDER_REVIEW.
   * Assigns a reviewer and begins the investigation.
   */
  startReview(reviewerId: string, correlationId: string): void {
    this._assertNonEmpty(reviewerId, 'reviewerId');
    this._assertCanTransition(DisputeState.UNDER_REVIEW);

    this._state      = DisputeState.UNDER_REVIEW;
    this._assignedTo = reviewerId.trim();
    this._updatedAt  = new Date();

    this._timeline.push(createTimelineEntry('REVIEW_STARTED', reviewerId.trim()));

    this.addDomainEvent(
      new DisputeReviewStarted({
        disputeId:     this._id.value,
        tradeId:       this._tradeId,
        reviewerId:    reviewerId.trim(),
        startedAt:     this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * UNDER_REVIEW → EVIDENCE_REQUESTED.
   * Asks a party to provide evidence.
   */
  requestEvidence(fromUserId: string, note: string, correlationId: string): void {
    this._assertNonEmpty(fromUserId, 'fromUserId');
    this._assertNonEmpty(note, 'note');
    this._assertMaxLength(note, NOTE_MAX_LENGTH, 'note');
    this._assertCanTransition(DisputeState.EVIDENCE_REQUESTED);

    this._state     = DisputeState.EVIDENCE_REQUESTED;
    this._updatedAt = new Date();

    this._timeline.push(
      createTimelineEntry('EVIDENCE_REQUESTED', this._assignedTo ?? 'system', note.trim()),
    );

    this.addDomainEvent(
      new DisputeEvidenceRequested({
        disputeId:     this._id.value,
        tradeId:       this._tradeId,
        fromUserId:    fromUserId.trim(),
        requestedBy:   this._assignedTo ?? 'system',
        note:          note.trim(),
        requestedAt:   this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * EVIDENCE_REQUESTED → UNDER_REVIEW.
   * A party submits evidence, moving the dispute back to review.
   */
  submitEvidence(submittedBy: string, note: string, correlationId: string): void {
    this._assertNonEmpty(submittedBy, 'submittedBy');
    this._assertNonEmpty(note, 'note');
    this._assertMaxLength(note, NOTE_MAX_LENGTH, 'note');
    this._assertCanTransition(DisputeState.UNDER_REVIEW);

    this._state     = DisputeState.UNDER_REVIEW;
    this._updatedAt = new Date();

    this._timeline.push(
      createTimelineEntry('EVIDENCE_SUBMITTED', submittedBy.trim(), note.trim()),
    );

    this.addDomainEvent(
      new DisputeEvidenceSubmitted({
        disputeId:     this._id.value,
        tradeId:       this._tradeId,
        submittedBy:   submittedBy.trim(),
        note:          note.trim(),
        submittedAt:   this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * UNDER_REVIEW → RESOLVED_BUYER.
   * Resolves the dispute in favour of the buyer.
   */
  resolveForBuyer(resolvedBy: string, reason: string, correlationId: string): void {
    this._resolve(DisputeState.RESOLVED_BUYER, resolvedBy, reason, correlationId);
  }

  /**
   * UNDER_REVIEW → RESOLVED_SELLER.
   * Resolves the dispute in favour of the seller.
   */
  resolveForSeller(resolvedBy: string, reason: string, correlationId: string): void {
    this._resolve(DisputeState.RESOLVED_SELLER, resolvedBy, reason, correlationId);
  }

  /**
   * RAISED → CANCELLED.
   * The raiser withdraws the dispute before review.
   */
  cancel(correlationId: string): void {
    this._assertCanTransition(DisputeState.CANCELLED);

    this._state     = DisputeState.CANCELLED;
    this._updatedAt = new Date();

    this._timeline.push(createTimelineEntry('CANCELLED', this._raisedByUserId));

    this.addDomainEvent(
      new DisputeCancelled({
        disputeId:     this._id.value,
        tradeId:       this._tradeId,
        cancelledBy:   this._raisedByUserId,
        cancelledAt:   this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * Add a note to the timeline without changing state.
   * Useful for admin comments or internal observations.
   */
  addTimelineNote(actorId: string, note: string): void {
    this._assertNonEmpty(actorId, 'actorId');
    this._assertNonEmpty(note, 'note');
    this._assertMaxLength(note, NOTE_MAX_LENGTH, 'note');

    if (this.isTerminal) {
      throw new DomainInvariantException(
        'Dispute',
        `Cannot add notes to a dispute in terminal state ${this._state}`,
      );
    }

    this._timeline.push(createTimelineEntry('NOTE_ADDED', actorId.trim(), note.trim()));
    this._updatedAt = new Date();
  }

  // ─── Persistence ──────────────────────────────────────────────────────────

  toSnapshot(): DisputeSnapshot {
    return {
      id:             this._id.value,
      tradeId:        this._tradeId,
      raisedByUserId: this._raisedByUserId,
      againstUserId:  this._againstUserId,
      reason:         this._reason,
      description:    this._description,
      state:          this._state,
      assignedTo:     this._assignedTo,
      timeline:       this._timeline.map((e) => ({
        id:        e.id,
        action:    e.action,
        actorId:   e.actorId,
        note:      e.note,
        createdAt: new Date(e.createdAt.getTime()),
      })),
      resolution:     this._resolution ? this._resolution.toSnapshot() : null,
      version:        this._version,
      createdAt:      new Date(this._createdAt.getTime()),
      updatedAt:      new Date(this._updatedAt.getTime()),
    };
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  private _resolve(
    outcome: DisputeOutcome,
    resolvedBy: string,
    reason: string,
    correlationId: string,
  ): void {
    this._assertNonEmpty(resolvedBy, 'resolvedBy');
    this._assertNonEmpty(reason, 'reason');
    this._assertMaxLength(reason, REASON_MAX_LENGTH, 'reason');
    this._assertCanTransition(outcome);

    this._state      = outcome;
    this._resolution = DisputeResolution.create({ outcome, resolvedBy, reason });
    this._updatedAt  = new Date();

    const actionLabel = outcome === DisputeState.RESOLVED_BUYER
      ? 'RESOLVED_FOR_BUYER' as const
      : 'RESOLVED_FOR_SELLER' as const;

    this._timeline.push(createTimelineEntry(actionLabel, resolvedBy.trim(), reason.trim()));

    this.addDomainEvent(
      new DisputeResolved({
        disputeId:     this._id.value,
        tradeId:       this._tradeId,
        outcome,
        resolvedBy:    resolvedBy.trim(),
        reason:        reason.trim(),
        resolvedAt:    this._updatedAt,
        correlationId,
      }),
    );
  }

  private _assertCanTransition(target: DisputeState): void {
    const allowed = ALLOWED_DISPUTE_TRANSITIONS.get(this._state);
    if (!allowed || !allowed.has(target)) {
      throw new InvalidDisputeTransitionException(this._id.value, this._state, target);
    }
  }

  private _assertNonEmpty(value: string, field: string): void {
    if (!value || value.trim().length === 0) {
      throw new DisputeReasonRequiredException(this._id.value, field);
    }
  }

  private _assertMaxLength(value: string, max: number, field: string): void {
    if (value.trim().length > max) {
      throw new DomainInvariantException(
        'Dispute',
        `${field} must not exceed ${max} characters`,
      );
    }
  }
}
