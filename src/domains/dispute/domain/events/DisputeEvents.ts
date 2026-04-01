import { BaseDomainEvent }     from '../../../../shared/domain/base/DomainEvent';
import { DisputeState }        from '../enums/DisputeState.enum';
import { DisputeReason }       from '../enums/DisputeReason.enum';
import { DisputeOutcome }      from '../value-objects/DisputeResolution.vo';

/**
 * Dispute domain events.
 *
 * Naming convention: `dispute.dispute.<past-tense-verb>`
 *
 * All events carry tradeId so subscribers can cross-reference with the
 * Trade domain without querying the Dispute aggregate.
 */

// ─────────────────────────────────────────────────────────────────────────────

export class DisputeRaised extends BaseDomainEvent {
  readonly eventType = 'dispute.dispute.raised';

  readonly tradeId:        string;
  readonly raisedByUserId: string;
  readonly againstUserId:  string;
  readonly reason:         DisputeReason;
  readonly description:    string;
  readonly raisedAt:       Date;

  constructor(payload: {
    disputeId:      string;
    tradeId:        string;
    raisedByUserId: string;
    againstUserId:  string;
    reason:         DisputeReason;
    description:    string;
    raisedAt:       Date;
    correlationId:  string;
  }) {
    super(payload.disputeId, payload.correlationId);
    this.tradeId        = payload.tradeId;
    this.raisedByUserId = payload.raisedByUserId;
    this.againstUserId  = payload.againstUserId;
    this.reason         = payload.reason;
    this.description    = payload.description;
    this.raisedAt       = payload.raisedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

export class DisputeReviewStarted extends BaseDomainEvent {
  readonly eventType = 'dispute.dispute.review_started';

  readonly tradeId:    string;
  readonly reviewerId: string;
  readonly startedAt:  Date;

  constructor(payload: {
    disputeId:     string;
    tradeId:       string;
    reviewerId:    string;
    startedAt:     Date;
    correlationId: string;
  }) {
    super(payload.disputeId, payload.correlationId);
    this.tradeId    = payload.tradeId;
    this.reviewerId = payload.reviewerId;
    this.startedAt  = payload.startedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

export class DisputeEvidenceRequested extends BaseDomainEvent {
  readonly eventType = 'dispute.dispute.evidence_requested';

  readonly tradeId:     string;
  readonly fromUserId:  string;
  readonly requestedBy: string;
  readonly note:        string;
  readonly requestedAt: Date;

  constructor(payload: {
    disputeId:     string;
    tradeId:       string;
    fromUserId:    string;
    requestedBy:   string;
    note:          string;
    requestedAt:   Date;
    correlationId: string;
  }) {
    super(payload.disputeId, payload.correlationId);
    this.tradeId     = payload.tradeId;
    this.fromUserId  = payload.fromUserId;
    this.requestedBy = payload.requestedBy;
    this.note        = payload.note;
    this.requestedAt = payload.requestedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

export class DisputeEvidenceSubmitted extends BaseDomainEvent {
  readonly eventType = 'dispute.dispute.evidence_submitted';

  readonly tradeId:     string;
  readonly submittedBy: string;
  readonly note:        string;
  readonly submittedAt: Date;

  constructor(payload: {
    disputeId:     string;
    tradeId:       string;
    submittedBy:   string;
    note:          string;
    submittedAt:   Date;
    correlationId: string;
  }) {
    super(payload.disputeId, payload.correlationId);
    this.tradeId     = payload.tradeId;
    this.submittedBy = payload.submittedBy;
    this.note        = payload.note;
    this.submittedAt = payload.submittedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

export class DisputeResolved extends BaseDomainEvent {
  readonly eventType = 'dispute.dispute.resolved';

  readonly tradeId:    string;
  readonly outcome:    DisputeOutcome;
  readonly resolvedBy: string;
  readonly reason:     string;
  readonly resolvedAt: Date;

  constructor(payload: {
    disputeId:     string;
    tradeId:       string;
    outcome:       DisputeOutcome;
    resolvedBy:    string;
    reason:        string;
    resolvedAt:    Date;
    correlationId: string;
  }) {
    super(payload.disputeId, payload.correlationId);
    this.tradeId    = payload.tradeId;
    this.outcome    = payload.outcome;
    this.resolvedBy = payload.resolvedBy;
    this.reason     = payload.reason;
    this.resolvedAt = payload.resolvedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

export class DisputeCancelled extends BaseDomainEvent {
  readonly eventType = 'dispute.dispute.cancelled';

  readonly tradeId:     string;
  readonly cancelledBy: string;
  readonly cancelledAt: Date;

  constructor(payload: {
    disputeId:     string;
    tradeId:       string;
    cancelledBy:   string;
    cancelledAt:   Date;
    correlationId: string;
  }) {
    super(payload.disputeId, payload.correlationId);
    this.tradeId     = payload.tradeId;
    this.cancelledBy = payload.cancelledBy;
    this.cancelledAt = payload.cancelledAt;
  }
}
