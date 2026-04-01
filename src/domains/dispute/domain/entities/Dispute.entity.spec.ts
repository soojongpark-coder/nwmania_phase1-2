import { Dispute, CreateDisputeProps } from './Dispute.entity';
import { DisputeState }       from '../enums/DisputeState.enum';
import { DisputeReason }      from '../enums/DisputeReason.enum';
import {
  DisputeRaised,
  DisputeReviewStarted,
  DisputeEvidenceRequested,
  DisputeEvidenceSubmitted,
  DisputeResolved,
  DisputeCancelled,
}                             from '../events/DisputeEvents';
import {
  InvalidDisputeTransitionException,
  DisputeReasonRequiredException,
}                             from '../exceptions/DisputeExceptions';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

// ─── Helpers ────────────────────────────────────────────────────────────────

const CORRELATION = 'test-corr';

function makeProps(overrides: Partial<CreateDisputeProps> = {}): CreateDisputeProps {
  return {
    tradeId:        'trade-001',
    raisedByUserId: 'usr_buyer',
    againstUserId:  'usr_seller',
    reason:         DisputeReason.ITEM_NOT_DELIVERED,
    description:    'I paid but never received the item.',
    correlationId:  CORRELATION,
    ...overrides,
  };
}

function makeUnderReview(): Dispute {
  const d = Dispute.raise(makeProps());
  d.pullDomainEvents();
  d.startReview('admin_1', CORRELATION);
  d.pullDomainEvents();
  return d;
}

function makeEvidenceRequested(): Dispute {
  const d = makeUnderReview();
  d.requestEvidence('usr_seller', 'Please provide delivery proof', CORRELATION);
  d.pullDomainEvents();
  return d;
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('Dispute entity', () => {
  // ─── raise() ────────────────────────────────────────────────────────────

  describe('raise()', () => {
    it('creates a dispute in RAISED state', () => {
      const d = Dispute.raise(makeProps());
      expect(d.state).toBe(DisputeState.RAISED);
    });

    it('stores trade and user references', () => {
      const d = Dispute.raise(makeProps());
      expect(d.tradeId).toBe('trade-001');
      expect(d.raisedByUserId).toBe('usr_buyer');
      expect(d.againstUserId).toBe('usr_seller');
    });

    it('stores reason and description', () => {
      const d = Dispute.raise(makeProps());
      expect(d.reason).toBe(DisputeReason.ITEM_NOT_DELIVERED);
      expect(d.description).toBe('I paid but never received the item.');
    });

    it('initializes with one timeline entry', () => {
      const d = Dispute.raise(makeProps());
      expect(d.timeline).toHaveLength(1);
      expect(d.timeline[0].action).toBe('DISPUTE_RAISED');
      expect(d.timeline[0].actorId).toBe('usr_buyer');
    });

    it('raises a DisputeRaised event', () => {
      const d = Dispute.raise(makeProps());
      const events = d.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(DisputeRaised);
      const event = events[0] as DisputeRaised;
      expect(event.tradeId).toBe('trade-001');
      expect(event.reason).toBe(DisputeReason.ITEM_NOT_DELIVERED);
    });

    it('has no resolution and no assignee initially', () => {
      const d = Dispute.raise(makeProps());
      expect(d.resolution).toBeNull();
      expect(d.assignedTo).toBeNull();
    });

    it('throws on empty tradeId', () => {
      expect(() => Dispute.raise(makeProps({ tradeId: '' }))).toThrow(DomainInvariantException);
    });

    it('throws on empty description', () => {
      expect(() => Dispute.raise(makeProps({ description: '' }))).toThrow(DomainInvariantException);
    });

    it('throws when raiser = against user', () => {
      expect(() => Dispute.raise(makeProps({
        raisedByUserId: 'usr_same',
        againstUserId:  'usr_same',
      }))).toThrow(DomainInvariantException);
    });

    it('throws on description exceeding max length', () => {
      expect(() => Dispute.raise(makeProps({
        description: 'x'.repeat(2001),
      }))).toThrow(DomainInvariantException);
    });
  });

  // ─── reconstitute() ───────────────────────────────────────────────────

  describe('reconstitute()', () => {
    it('restores all fields from snapshot', () => {
      const original = Dispute.raise(makeProps());
      const restored = Dispute.reconstitute(original.toSnapshot());
      expect(restored.id.value).toBe(original.id.value);
      expect(restored.tradeId).toBe('trade-001');
      expect(restored.state).toBe(DisputeState.RAISED);
      expect(restored.timeline).toHaveLength(1);
    });

    it('does not raise events', () => {
      const snap = Dispute.raise(makeProps()).toSnapshot();
      const restored = Dispute.reconstitute(snap);
      expect(restored.pullDomainEvents()).toHaveLength(0);
    });
  });

  // ─── startReview() ────────────────────────────────────────────────────

  describe('startReview()', () => {
    it('transitions RAISED → UNDER_REVIEW', () => {
      const d = Dispute.raise(makeProps());
      d.pullDomainEvents();
      d.startReview('admin_1', CORRELATION);
      expect(d.state).toBe(DisputeState.UNDER_REVIEW);
      expect(d.assignedTo).toBe('admin_1');
    });

    it('adds a REVIEW_STARTED timeline entry', () => {
      const d = Dispute.raise(makeProps());
      d.pullDomainEvents();
      d.startReview('admin_1', CORRELATION);
      const last = d.timeline[d.timeline.length - 1];
      expect(last.action).toBe('REVIEW_STARTED');
      expect(last.actorId).toBe('admin_1');
    });

    it('raises DisputeReviewStarted event', () => {
      const d = Dispute.raise(makeProps());
      d.pullDomainEvents();
      d.startReview('admin_1', CORRELATION);
      const events = d.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(DisputeReviewStarted);
    });

    it('throws on empty reviewerId', () => {
      const d = Dispute.raise(makeProps());
      d.pullDomainEvents();
      expect(() => d.startReview('', CORRELATION)).toThrow(DisputeReasonRequiredException);
    });

    it('throws when not in RAISED state', () => {
      const d = makeUnderReview();
      expect(() => d.startReview('admin_2', CORRELATION)).toThrow(
        InvalidDisputeTransitionException,
      );
    });
  });

  // ─── requestEvidence() ────────────────────────────────────────────────

  describe('requestEvidence()', () => {
    it('transitions UNDER_REVIEW → EVIDENCE_REQUESTED', () => {
      const d = makeUnderReview();
      d.requestEvidence('usr_seller', 'Provide screenshot', CORRELATION);
      expect(d.state).toBe(DisputeState.EVIDENCE_REQUESTED);
    });

    it('raises DisputeEvidenceRequested event', () => {
      const d = makeUnderReview();
      d.requestEvidence('usr_seller', 'Provide screenshot', CORRELATION);
      const events = d.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(DisputeEvidenceRequested);
      const event = events[0] as DisputeEvidenceRequested;
      expect(event.fromUserId).toBe('usr_seller');
    });

    it('throws on empty note', () => {
      const d = makeUnderReview();
      expect(() => d.requestEvidence('usr_seller', '', CORRELATION)).toThrow(
        DisputeReasonRequiredException,
      );
    });

    it('throws when not UNDER_REVIEW', () => {
      const d = Dispute.raise(makeProps());
      d.pullDomainEvents();
      expect(() => d.requestEvidence('usr_seller', 'note', CORRELATION)).toThrow(
        InvalidDisputeTransitionException,
      );
    });
  });

  // ─── submitEvidence() ─────────────────────────────────────────────────

  describe('submitEvidence()', () => {
    it('transitions EVIDENCE_REQUESTED → UNDER_REVIEW', () => {
      const d = makeEvidenceRequested();
      d.submitEvidence('usr_seller', 'Here is the proof', CORRELATION);
      expect(d.state).toBe(DisputeState.UNDER_REVIEW);
    });

    it('raises DisputeEvidenceSubmitted event', () => {
      const d = makeEvidenceRequested();
      d.submitEvidence('usr_seller', 'Proof attached', CORRELATION);
      const events = d.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(DisputeEvidenceSubmitted);
    });

    it('adds an EVIDENCE_SUBMITTED timeline entry', () => {
      const d = makeEvidenceRequested();
      d.submitEvidence('usr_seller', 'Proof attached', CORRELATION);
      const last = d.timeline[d.timeline.length - 1];
      expect(last.action).toBe('EVIDENCE_SUBMITTED');
      expect(last.actorId).toBe('usr_seller');
    });
  });

  // ─── resolveForBuyer() ────────────────────────────────────────────────

  describe('resolveForBuyer()', () => {
    it('transitions UNDER_REVIEW → RESOLVED_BUYER', () => {
      const d = makeUnderReview();
      d.resolveForBuyer('admin_1', 'Seller did not deliver', CORRELATION);
      expect(d.state).toBe(DisputeState.RESOLVED_BUYER);
      expect(d.isTerminal).toBe(true);
    });

    it('sets the resolution', () => {
      const d = makeUnderReview();
      d.resolveForBuyer('admin_1', 'Seller did not deliver', CORRELATION);
      expect(d.resolution).not.toBeNull();
      expect(d.resolution!.outcome).toBe(DisputeState.RESOLVED_BUYER);
      expect(d.resolution!.resolvedBy).toBe('admin_1');
      expect(d.resolution!.reason).toBe('Seller did not deliver');
    });

    it('raises DisputeResolved event', () => {
      const d = makeUnderReview();
      d.resolveForBuyer('admin_1', 'Reason', CORRELATION);
      const events = d.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(DisputeResolved);
      const event = events[0] as DisputeResolved;
      expect(event.outcome).toBe(DisputeState.RESOLVED_BUYER);
    });

    it('throws on empty reason', () => {
      const d = makeUnderReview();
      expect(() => d.resolveForBuyer('admin_1', '', CORRELATION)).toThrow(
        DisputeReasonRequiredException,
      );
    });

    it('throws when not UNDER_REVIEW', () => {
      const d = Dispute.raise(makeProps());
      d.pullDomainEvents();
      expect(() => d.resolveForBuyer('admin_1', 'reason', CORRELATION)).toThrow(
        InvalidDisputeTransitionException,
      );
    });
  });

  // ─── resolveForSeller() ───────────────────────────────────────────────

  describe('resolveForSeller()', () => {
    it('transitions UNDER_REVIEW → RESOLVED_SELLER', () => {
      const d = makeUnderReview();
      d.resolveForSeller('admin_1', 'Buyer confirmed receipt', CORRELATION);
      expect(d.state).toBe(DisputeState.RESOLVED_SELLER);
      expect(d.isTerminal).toBe(true);
    });

    it('sets the resolution with RESOLVED_SELLER outcome', () => {
      const d = makeUnderReview();
      d.resolveForSeller('admin_1', 'Evidence supports seller', CORRELATION);
      expect(d.resolution!.outcome).toBe(DisputeState.RESOLVED_SELLER);
    });
  });

  // ─── cancel() ─────────────────────────────────────────────────────────

  describe('cancel()', () => {
    it('transitions RAISED → CANCELLED', () => {
      const d = Dispute.raise(makeProps());
      d.pullDomainEvents();
      d.cancel(CORRELATION);
      expect(d.state).toBe(DisputeState.CANCELLED);
      expect(d.isTerminal).toBe(true);
    });

    it('raises DisputeCancelled event', () => {
      const d = Dispute.raise(makeProps());
      d.pullDomainEvents();
      d.cancel(CORRELATION);
      const events = d.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(DisputeCancelled);
      const event = events[0] as DisputeCancelled;
      expect(event.cancelledBy).toBe('usr_buyer');
    });

    it('adds a CANCELLED timeline entry', () => {
      const d = Dispute.raise(makeProps());
      d.pullDomainEvents();
      d.cancel(CORRELATION);
      const last = d.timeline[d.timeline.length - 1];
      expect(last.action).toBe('CANCELLED');
    });

    it('throws when not in RAISED state', () => {
      const d = makeUnderReview();
      expect(() => d.cancel(CORRELATION)).toThrow(InvalidDisputeTransitionException);
    });
  });

  // ─── addTimelineNote() ────────────────────────────────────────────────

  describe('addTimelineNote()', () => {
    it('adds a NOTE_ADDED entry without changing state', () => {
      const d = makeUnderReview();
      const stateBefore = d.state;
      d.addTimelineNote('admin_1', 'Contacted seller via email');
      expect(d.state).toBe(stateBefore);
      const last = d.timeline[d.timeline.length - 1];
      expect(last.action).toBe('NOTE_ADDED');
      expect(last.note).toBe('Contacted seller via email');
    });

    it('throws on terminal state', () => {
      const d = Dispute.raise(makeProps());
      d.pullDomainEvents();
      d.cancel(CORRELATION);
      expect(() => d.addTimelineNote('admin_1', 'Too late')).toThrow(DomainInvariantException);
    });

    it('throws on empty note', () => {
      const d = makeUnderReview();
      expect(() => d.addTimelineNote('admin_1', '')).toThrow(DisputeReasonRequiredException);
    });
  });

  // ─── toSnapshot() ─────────────────────────────────────────────────────

  describe('toSnapshot()', () => {
    it('produces a complete snapshot', () => {
      const d = Dispute.raise(makeProps());
      const snap = d.toSnapshot();
      expect(snap.id).toBe(d.id.value);
      expect(snap.tradeId).toBe('trade-001');
      expect(snap.state).toBe(DisputeState.RAISED);
      expect(snap.timeline).toHaveLength(1);
      expect(snap.resolution).toBeNull();
      expect(snap.assignedTo).toBeNull();
    });

    it('round-trips through reconstitute', () => {
      const d = makeUnderReview();
      d.resolveForBuyer('admin_1', 'Seller fault', CORRELATION);
      d.pullDomainEvents();

      const restored = Dispute.reconstitute(d.toSnapshot());
      expect(restored.state).toBe(DisputeState.RESOLVED_BUYER);
      expect(restored.resolution!.resolvedBy).toBe('admin_1');
      expect(restored.assignedTo).toBe('admin_1');
      expect(restored.timeline.length).toBeGreaterThanOrEqual(3);
    });

    it('returns defensive date copies', () => {
      const d = Dispute.raise(makeProps());
      const snap = d.toSnapshot();
      snap.createdAt.setFullYear(1900);
      expect(d.createdAt.getFullYear()).not.toBe(1900);
    });
  });

  // ─── Timeline accumulation ────────────────────────────────────────────

  describe('timeline accumulation', () => {
    it('accumulates entries across the full lifecycle', () => {
      const d = Dispute.raise(makeProps());
      d.pullDomainEvents();

      d.startReview('admin_1', CORRELATION);
      d.pullDomainEvents();

      d.requestEvidence('usr_seller', 'Need proof', CORRELATION);
      d.pullDomainEvents();

      d.submitEvidence('usr_seller', 'Proof attached', CORRELATION);
      d.pullDomainEvents();

      d.addTimelineNote('admin_1', 'Reviewing evidence');

      d.resolveForBuyer('admin_1', 'Seller fault', CORRELATION);
      d.pullDomainEvents();

      // DISPUTE_RAISED + REVIEW_STARTED + EVIDENCE_REQUESTED +
      // EVIDENCE_SUBMITTED + NOTE_ADDED + RESOLVED_FOR_BUYER = 6
      expect(d.timeline).toHaveLength(6);
      expect(d.timeline.map((e) => e.action)).toEqual([
        'DISPUTE_RAISED',
        'REVIEW_STARTED',
        'EVIDENCE_REQUESTED',
        'EVIDENCE_SUBMITTED',
        'NOTE_ADDED',
        'RESOLVED_FOR_BUYER',
      ]);
    });
  });

  // ─── Domain invariants ────────────────────────────────────────────────

  describe('domain invariants', () => {
    it('has no wallet, payment, or listing fields', () => {
      const snap = Dispute.raise(makeProps()).toSnapshot();
      const keys = Object.keys(snap);
      const forbidden = ['walletId', 'paymentId', 'listingId', 'balance'];
      forbidden.forEach((key) => expect(keys).not.toContain(key));
    });

    it('isTerminal is false for non-terminal states', () => {
      expect(Dispute.raise(makeProps()).isTerminal).toBe(false);
      expect(makeUnderReview().isTerminal).toBe(false);
      expect(makeEvidenceRequested().isTerminal).toBe(false);
    });

    it('no further transitions allowed after resolution', () => {
      const d = makeUnderReview();
      d.resolveForBuyer('admin_1', 'reason', CORRELATION);
      d.pullDomainEvents();

      expect(() => d.startReview('admin_2', CORRELATION)).toThrow(InvalidDisputeTransitionException);
      expect(() => d.cancel(CORRELATION)).toThrow(InvalidDisputeTransitionException);
    });
  });
});
