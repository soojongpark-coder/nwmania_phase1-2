import { ValueObject } from '../../../../shared/domain/base/ValueObject';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

interface IdempotencyKeyProps {
  value: string;
}

/**
 * IdempotencyKey — a strongly typed, validated idempotency key for PaymentRequests.
 *
 * Idempotency keys are opaque strings supplied by the caller (e.g. from an
 * `X-Idempotency-Key` HTTP header). They guard PaymentRequest creation against
 * duplicate submissions — if two requests arrive with the same key, only the
 * first creates a PaymentRequest; the second receives the cached response.
 *
 * ─── Constraints ──────────────────────────────────────────────────────────────
 *
 *   - 1 to 255 characters (fits in a varchar(255) primary key column).
 *   - No leading or trailing whitespace (prevents accidental mismatches).
 *   - Callers are responsible for generating unique keys per distinct intent.
 *     UUID v4 is the recommended format; arbitrary strings are also accepted.
 *
 * ─── Scope ────────────────────────────────────────────────────────────────────
 *
 *   This value object lives in the Payment domain. If other domains later need
 *   idempotency key enforcement, extract this to `shared/domain/value-objects/`.
 *
 * @example
 * // Parse from an HTTP header:
 * const key = IdempotencyKey.from(req.headers['x-idempotency-key'] ?? '');
 *
 * // Use in the idempotency service:
 * const checkResult = await idempotencyService.check(key);
 * if (checkResult.type === 'COMPLETED') return Result.ok(JSON.parse(checkResult.cachedPayload));
 */
export class IdempotencyKey extends ValueObject<IdempotencyKeyProps> {
  static readonly MAX_LENGTH = 255;

  /**
   * Construct an IdempotencyKey from a raw string.
   *
   * @throws DomainInvariantException if the value is empty, exceeds 255 characters,
   *                                   or has leading/trailing whitespace.
   */
  static from(value: string): IdempotencyKey {
    if (!value || value.trim().length === 0) {
      throw new DomainInvariantException('IdempotencyKey', 'key must not be empty');
    }
    if (value.length > IdempotencyKey.MAX_LENGTH) {
      throw new DomainInvariantException(
        'IdempotencyKey',
        `key must not exceed ${IdempotencyKey.MAX_LENGTH} characters, got ${value.length}`,
      );
    }
    if (value !== value.trim()) {
      throw new DomainInvariantException(
        'IdempotencyKey',
        'key must not have leading or trailing whitespace',
      );
    }
    return new IdempotencyKey({ value });
  }

  get value(): string {
    return this.props.value;
  }

  /** Allows `String(key)` and template literals. */
  toString(): string {
    return this.props.value;
  }
}
