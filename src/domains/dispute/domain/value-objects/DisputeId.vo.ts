import { v4 as uuidv4, validate as isUuid } from 'uuid';
import { ValueObject }            from '../../../../shared/domain/base/ValueObject';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

interface DisputeIdProps {
  readonly value: string;
}

/**
 * DisputeId — strongly typed identity for the Dispute aggregate.
 * Format: UUID v4.
 */
export class DisputeId extends ValueObject<DisputeIdProps> {
  static from(value: string): DisputeId {
    if (!value || !isUuid(value) || value[14] !== '4') {
      throw new DomainInvariantException(
        'DisputeId',
        `"${value}" is not a valid UUID v4`,
      );
    }
    return new DisputeId({ value });
  }

  static generate(): DisputeId {
    return new DisputeId({ value: uuidv4() });
  }

  get value(): string { return this.props.value; }
  toString(): string  { return this.props.value; }
}
