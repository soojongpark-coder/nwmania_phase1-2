/**
 * Exceptions barrel.
 *
 * Import from this barrel inside the shared kernel and tests.
 * Domain-specific code should import directly from the concrete file to
 * keep import graphs explicit and prevent accidental cross-domain coupling.
 *
 * @example
 * // In shared / application layer code:
 * import { NotFoundException, ConflictException } from '@shared/domain/exceptions';
 *
 * // In domain layer code (prefer explicit imports):
 * import { DomainInvariantException } from '@shared/domain/exceptions/DomainException';
 */

// ─── Root ────────────────────────────────────────────────────────────────────
export { AppError } from './AppError';

// ─── Domain exceptions ────────────────────────────────────────────────────────
export {
  DomainException,
  InvalidStateTransitionException,
  EntityNotOperableException,
  ConcurrencyConflictException,
  DomainInvariantException,
} from './DomainException';

// ─── Application exceptions ───────────────────────────────────────────────────
export {
  ApplicationException,
  NotFoundException,
  ValidationException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
  FeatureDisabledException,
  RateLimitExceededException,
} from './ApplicationException';

// ─── Infrastructure exceptions ────────────────────────────────────────────────
export {
  InfrastructureException,
  DatabaseException,
  ExternalServiceException,
  EventBusException,
  SerializationException,
} from './InfrastructureException';
