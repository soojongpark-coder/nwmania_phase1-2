import { ValueObject }              from '../../../../shared/domain/base/ValueObject';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import { DisputeState }             from '../enums/DisputeState.enum';

/**
 * Resolution outcome — which party the dispute was resolved in favour of.
 */
export type DisputeOutcome = DisputeState.RESOLVED_BUYER | DisputeState.RESOLVED_SELLER;

interface DisputeResolutionProps {
  readonly outcome:    DisputeOutcome;
  readonly resolvedBy: string;
  readonly reason:     string;
  readonly resolvedAt: Date;
}

/**
 * DisputeResolution — value object capturing the final outcome of a dispute.
 *
 * Immutable once created. Attached to the Dispute aggregate when a
 * reviewer resolves the case.
 *
 * Does NOT trigger wallet/payment actions — that is the responsibility
 * of the application-layer orchestration service.
 */
export class DisputeResolution extends ValueObject<DisputeResolutionProps> {
  static create(props: {
    outcome:    DisputeOutcome;
    resolvedBy: string;
    reason:     string;
  }): DisputeResolution {
    if (!props.resolvedBy || props.resolvedBy.trim().length === 0) {
      throw new DomainInvariantException('DisputeResolution', 'resolvedBy must not be empty');
    }
    if (!props.reason || props.reason.trim().length === 0) {
      throw new DomainInvariantException('DisputeResolution', 'reason must not be empty');
    }
    return new DisputeResolution({
      outcome:    props.outcome,
      resolvedBy: props.resolvedBy.trim(),
      reason:     props.reason.trim(),
      resolvedAt: new Date(),
    });
  }

  /** Reconstitute from persistence. */
  static reconstitute(props: DisputeResolutionProps): DisputeResolution {
    return new DisputeResolution({
      ...props,
      resolvedAt: new Date(props.resolvedAt.getTime()),
    });
  }

  get outcome():    DisputeOutcome { return this.props.outcome; }
  get resolvedBy(): string         { return this.props.resolvedBy; }
  get reason():     string         { return this.props.reason; }
  get resolvedAt(): Date           { return new Date(this.props.resolvedAt.getTime()); }

  /** Plain object for persistence / event payloads. */
  toSnapshot(): {
    outcome:    DisputeOutcome;
    resolvedBy: string;
    reason:     string;
    resolvedAt: Date;
  } {
    return {
      outcome:    this.props.outcome,
      resolvedBy: this.props.resolvedBy,
      reason:     this.props.reason,
      resolvedAt: new Date(this.props.resolvedAt.getTime()),
    };
  }
}
