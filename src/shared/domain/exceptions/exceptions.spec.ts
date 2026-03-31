/**
 * Exception hierarchy tests.
 *
 * Verifies that every exception class:
 *   1. Has the correct code, httpStatus, and message.
 *   2. Is an instanceof the correct base class (for error handler routing).
 *   3. Preserves the cause chain (stack trace linkage).
 *   4. Does not lose the prototype chain after transpilation.
 */
import { AppError } from './AppError';
import {
  DomainException,
  InvalidStateTransitionException,
  EntityNotOperableException,
  ConcurrencyConflictException,
  DomainInvariantException,
} from './DomainException';
import {
  ApplicationException,
  NotFoundException,
  ValidationException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
  FeatureDisabledException,
  RateLimitExceededException,
} from './ApplicationException';
import {
  InfrastructureException,
  DatabaseException,
  ExternalServiceException,
  EventBusException,
  SerializationException,
} from './InfrastructureException';

// ─── Helper ───────────────────────────────────────────────────────────────────

function assertAppError(
  err: unknown,
  expectedCode: string,
  expectedHttpStatus: number,
): void {
  expect(err).toBeInstanceOf(AppError);
  expect(err).toBeInstanceOf(Error);
  const e = err as AppError;
  expect(e.code).toBe(expectedCode);
  expect(e.httpStatus).toBe(expectedHttpStatus);
  expect(typeof e.message).toBe('string');
  expect(e.message.length).toBeGreaterThan(0);
  // Prototype chain must survive TypeScript transpilation.
  expect(e.name).toBe(e.constructor.name);
}

// ─── Domain exceptions ────────────────────────────────────────────────────────

describe('DomainException hierarchy', () => {
  describe('InvalidStateTransitionException', () => {
    it('should have correct code and HTTP status', () => {
      const err = new InvalidStateTransitionException('Trade', 'PENDING', 'COMPLETED');
      assertAppError(err, 'INVALID_STATE_TRANSITION', 422);
    });

    it('should be instanceof DomainException and AppError', () => {
      const err = new InvalidStateTransitionException('Trade', 'PENDING', 'COMPLETED');
      expect(err).toBeInstanceOf(DomainException);
      expect(err).toBeInstanceOf(AppError);
    });

    it('should expose fromState and toState fields', () => {
      const err = new InvalidStateTransitionException('Trade', 'PENDING', 'COMPLETED');
      expect(err.fromState).toBe('PENDING');
      expect(err.toState).toBe('COMPLETED');
    });

    it('should include entity and state names in the message', () => {
      const err = new InvalidStateTransitionException('Trade', 'PENDING', 'COMPLETED');
      expect(err.message).toContain('Trade');
      expect(err.message).toContain('PENDING');
      expect(err.message).toContain('COMPLETED');
    });
  });

  describe('EntityNotOperableException', () => {
    it('should have correct code and HTTP status', () => {
      const err = new EntityNotOperableException('Wallet', 'wallet is frozen');
      assertAppError(err, 'ENTITY_NOT_OPERABLE', 422);
    });

    it('should include entity name and reason in message', () => {
      const err = new EntityNotOperableException('Wallet', 'wallet is frozen');
      expect(err.message).toContain('Wallet');
      expect(err.message).toContain('wallet is frozen');
    });
  });

  describe('ConcurrencyConflictException', () => {
    it('should have HTTP status 409', () => {
      const err = new ConcurrencyConflictException('Wallet', 'wlt_abc');
      assertAppError(err, 'CONCURRENCY_CONFLICT', 409);
    });

    it('should be instanceof DomainException', () => {
      expect(new ConcurrencyConflictException('Wallet', 'wlt_abc')).toBeInstanceOf(DomainException);
    });
  });

  describe('DomainInvariantException', () => {
    it('should have correct code and HTTP status', () => {
      const err = new DomainInvariantException('Money', 'amount must be non-negative');
      assertAppError(err, 'DOMAIN_INVARIANT_VIOLATED', 422);
    });

    it('should include value object name and reason in message', () => {
      const err = new DomainInvariantException('Money', 'amount must be non-negative');
      expect(err.message).toContain('Money');
      expect(err.message).toContain('amount must be non-negative');
    });
  });
});

// ─── Application exceptions ───────────────────────────────────────────────────

describe('ApplicationException hierarchy', () => {
  describe('NotFoundException', () => {
    it('should have HTTP status 404', () => {
      const err = new NotFoundException('Trade', 'trd_123');
      assertAppError(err, 'NOT_FOUND', 404);
    });

    it('should be instanceof ApplicationException', () => {
      expect(new NotFoundException('Trade', 'trd_123')).toBeInstanceOf(ApplicationException);
    });

    it('should include resource and identifier in message', () => {
      const err = new NotFoundException('Trade', 'trd_123');
      expect(err.message).toContain('Trade');
      expect(err.message).toContain('trd_123');
    });
  });

  describe('ValidationException', () => {
    it('should have HTTP status 400 and expose details', () => {
      const details = { amount: ['must be positive'], currency: ['required'] };
      const err = new ValidationException('Invalid input', details);
      assertAppError(err, 'VALIDATION_ERROR', 400);
      expect(err.details).toEqual(details);
    });

    it('should default details to empty object when not provided', () => {
      const err = new ValidationException('Invalid input');
      expect(err.details).toEqual({});
    });
  });

  describe('ConflictException', () => {
    it('should have HTTP status 409', () => {
      const err = new ConflictException('Wallet', 'usr_999');
      assertAppError(err, 'CONFLICT', 409);
    });

    it('should be instanceof ApplicationException', () => {
      expect(new ConflictException('Wallet', 'usr_999')).toBeInstanceOf(ApplicationException);
    });

    it('should NOT be instanceof DomainException', () => {
      // ConflictException is application-level; ConcurrencyConflictException is domain-level.
      expect(new ConflictException('Wallet', 'usr_999')).not.toBeInstanceOf(DomainException);
    });

    it('should include resource and identifier in message', () => {
      const err = new ConflictException('Wallet', 'usr_999');
      expect(err.message).toContain('Wallet');
      expect(err.message).toContain('usr_999');
    });
  });

  describe('ForbiddenException', () => {
    it('should have HTTP status 403 with default message', () => {
      const err = new ForbiddenException();
      assertAppError(err, 'FORBIDDEN', 403);
    });

    it('should accept a custom reason', () => {
      const err = new ForbiddenException('Only the seller can do this.');
      expect(err.message).toBe('Only the seller can do this.');
    });
  });

  describe('UnauthorizedException', () => {
    it('should have HTTP status 401', () => {
      assertAppError(new UnauthorizedException(), 'UNAUTHORIZED', 401);
    });
  });

  describe('FeatureDisabledException', () => {
    it('should have HTTP status 503', () => {
      const err = new FeatureDisabledException('Trade escrow');
      assertAppError(err, 'FEATURE_DISABLED', 503);
      expect(err.message).toContain('Trade escrow');
    });
  });

  describe('RateLimitExceededException', () => {
    it('should have HTTP status 429 and expose retryAfterSeconds', () => {
      const err = new RateLimitExceededException('payment-initiation', 60);
      assertAppError(err, 'RATE_LIMIT_EXCEEDED', 429);
      expect(err.retryAfterSeconds).toBe(60);
    });

    it('should include the operation name and retry seconds in message', () => {
      const err = new RateLimitExceededException('payment-initiation', 60);
      expect(err.message).toContain('payment-initiation');
      expect(err.message).toContain('60');
    });
  });
});

// ─── Infrastructure exceptions ────────────────────────────────────────────────

describe('InfrastructureException hierarchy', () => {
  describe('DatabaseException', () => {
    it('should have HTTP status 500', () => {
      const err = new DatabaseException('wallets.insert');
      assertAppError(err, 'DATABASE_ERROR', 500);
    });

    it('should be instanceof InfrastructureException', () => {
      expect(new DatabaseException('wallets.insert')).toBeInstanceOf(InfrastructureException);
    });

    it('should chain the cause stack trace', () => {
      const cause = new Error('connection refused');
      const err = new DatabaseException('wallets.insert', cause);
      // The stack should reference both the wrapper and the cause.
      expect(err.stack).toContain('Caused by:');
      expect(err.stack).toContain('connection refused');
    });
  });

  describe('ExternalServiceException', () => {
    it('should have HTTP status 500 and reference the service name', () => {
      const err = new ExternalServiceException('Stripe');
      assertAppError(err, 'EXTERNAL_SERVICE_ERROR', 500);
      expect(err.message).toContain('Stripe');
    });
  });

  describe('EventBusException', () => {
    it('should have HTTP status 500 and reference the event type', () => {
      const err = new EventBusException('trade.trade.completed');
      assertAppError(err, 'EVENT_BUS_ERROR', 500);
      expect(err.message).toContain('trade.trade.completed');
    });
  });

  describe('SerializationException', () => {
    it('should have HTTP status 500 and include context + detail', () => {
      const err = new SerializationException('WalletMapper.toDomain', 'missing id');
      assertAppError(err, 'SERIALIZATION_ERROR', 500);
      expect(err.message).toContain('WalletMapper.toDomain');
      expect(err.message).toContain('missing id');
    });
  });
});

// ─── instanceof discrimination ────────────────────────────────────────────────

describe('instanceof discrimination for error handler routing', () => {
  it('should correctly identify DomainException but not ApplicationException', () => {
    const err = new InvalidStateTransitionException('Trade', 'A', 'B');
    expect(err).toBeInstanceOf(DomainException);
    expect(err).not.toBeInstanceOf(ApplicationException);
    expect(err).not.toBeInstanceOf(InfrastructureException);
  });

  it('should correctly identify ApplicationException but not DomainException', () => {
    const err = new NotFoundException('Trade', 'trd_1');
    expect(err).toBeInstanceOf(ApplicationException);
    expect(err).not.toBeInstanceOf(DomainException);
    expect(err).not.toBeInstanceOf(InfrastructureException);
  });

  it('should correctly identify InfrastructureException', () => {
    const err = new DatabaseException('trades.select');
    expect(err).toBeInstanceOf(InfrastructureException);
    expect(err).not.toBeInstanceOf(DomainException);
    expect(err).not.toBeInstanceOf(ApplicationException);
  });

  it('all concrete exceptions should be instanceof AppError and Error', () => {
    const errors: AppError[] = [
      new InvalidStateTransitionException('Trade', 'A', 'B'),
      new ConcurrencyConflictException('Wallet', '1'),
      new NotFoundException('Trade', '1'),
      new ConflictException('Wallet', 'usr_1'),
      new ValidationException('bad input'),
      new DatabaseException('trades.insert'),
    ];

    for (const err of errors) {
      expect(err).toBeInstanceOf(AppError);
      expect(err).toBeInstanceOf(Error);
    }
  });
});
