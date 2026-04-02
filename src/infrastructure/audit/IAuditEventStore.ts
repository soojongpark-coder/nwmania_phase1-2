/**
 * IAuditEventStore — queryable store for security-relevant audit events.
 *
 * The auditLogMiddleware in security.ts logs every request to Pino (structured
 * JSON). This store captures a subset of those events — specifically auth
 * failures (401/403) — so the pilot dashboard can display them without
 * parsing log files.
 *
 * Append-only. No updates or deletes.
 */

export interface AuditEvent {
  /** Unique event ID. */
  readonly eventId: string;

  /** ISO 8601 timestamp. */
  readonly timestamp: string;

  /** HTTP method (GET, POST, etc.). */
  readonly method: string;

  /** Request path. */
  readonly path: string;

  /** HTTP status code. */
  readonly statusCode: number;

  /** Authenticated user ID (or 'anonymous' if no session). */
  readonly userId: string;

  /** Client IP address. */
  readonly ip: string;

  /** User agent string. */
  readonly userAgent: string;

  /** Request duration in milliseconds. */
  readonly durationMs: number;

  /** Correlation ID from RequestContext. */
  readonly correlationId: string;
}

export interface IAuditEventStore {
  /** Append an event. */
  append(event: AuditEvent): void;

  /** Find recent events matching a status code filter. Ordered by timestamp DESC. */
  findByStatusCode(statusCode: number, limit: number): AuditEvent[];

  /** Find recent events matching multiple status codes. Ordered by timestamp DESC. */
  findByStatusCodes(statusCodes: number[], limit: number): AuditEvent[];

  /** Find recent events for a specific user. Ordered by timestamp DESC. */
  findByUserId(userId: string, limit: number): AuditEvent[];

  /** Total count of events matching a status code. */
  countByStatusCode(statusCode: number): number;

  /** Total events stored. */
  readonly size: number;
}
