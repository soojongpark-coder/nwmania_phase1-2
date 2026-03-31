// ─── Domain base classes ───────────────────────────────────────────────────
export { Entity } from './domain/base/Entity';
export { AggregateRoot } from './domain/base/AggregateRoot';
export { ValueObject } from './domain/base/ValueObject';
export { BaseDomainEvent } from './domain/base/DomainEvent';
export type { IDomainEvent } from './domain/base/DomainEvent';

// ─── Result ───────────────────────────────────────────────────────────────
export { Result } from './domain/result/Result';

// ─── Exceptions (re-export from barrel for convenience) ───────────────────
export * from './domain/exceptions/index';

// ─── Application interfaces ───────────────────────────────────────────────
export type { IUseCase } from './application/interfaces/IUseCase';
export type { IQueryHandler } from './application/interfaces/IQueryHandler';
export type { IEventBus, IEventHandler } from './infrastructure/events/IEventBus';
export type { IRepository } from './infrastructure/persistence/IRepository';

// ─── HTTP ─────────────────────────────────────────────────────────────────
export { ApiResponse } from './http/ApiResponse';
export type {
  ApiSuccessResponse,
  ApiErrorResponse,
  PaginationMeta,
  ApiError,
} from './http/ApiResponse';
