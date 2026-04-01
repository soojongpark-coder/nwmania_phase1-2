import { DomainException } from '../../../../shared/domain/exceptions/DomainException';
import { DisputeState }   from '../enums/DisputeState.enum';

/**
 * Dispute domain exceptions.
 * One exception per business invariant.
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when a state transition is not permitted by the transition table.
 */
export class InvalidDisputeTransitionException extends DomainException {
  readonly code = 'INVALID_DISPUTE_TRANSITION';

  constructor(disputeId: string, from: DisputeState, to: DisputeState) {
    super(`Dispute "${disputeId}" cannot transition from ${from} to ${to}.`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when a required reason/description is missing or empty.
 */
export class DisputeReasonRequiredException extends DomainException {
  readonly code = 'DISPUTE_REASON_REQUIRED';

  constructor(disputeId: string, field: string) {
    super(`Dispute "${disputeId}" requires a non-empty "${field}".`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when an operation is attempted on a dispute that is already resolved
 * or cancelled.
 */
export class DisputeAlreadyClosedException extends DomainException {
  readonly code = 'DISPUTE_ALREADY_CLOSED';

  constructor(disputeId: string, currentState: DisputeState) {
    super(`Dispute "${disputeId}" is already in terminal state ${currentState}.`);
  }
}
