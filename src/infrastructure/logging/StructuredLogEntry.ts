import { OperationTraceContext } from './OperationTraceContext';

/**
 * Log level string for structured entries.
 */
export type LogLevel = 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL';

/**
 * StructuredLogEntry — operator-friendly log record that can be
 * queried, filtered, and aggregated in log management systems.
 *
 * Designed for:
 *   - JSON ingestion into Elasticsearch / CloudWatch / Datadog
 *   - Admin dashboard log viewers
 *   - Incident investigation (search by any trace ID)
 *
 * Every log entry carries the full trace context so a single query
 * on any domain ID returns all related log entries across the operation.
 */
export interface StructuredLogEntry {
  // ─── Metadata ───────────────────────────────────────────────────────
  readonly timestamp:  string;   // ISO 8601
  readonly level:      LogLevel;
  readonly service:    string;   // e.g. 'itemmania-backend'
  readonly version:    string;   // app version
  readonly env:        string;   // e.g. 'production', 'staging'

  // ─── Operation ──────────────────────────────────────────────────────
  readonly operation:  string;   // e.g. 'trade.initiate'
  readonly step?:      string;   // e.g. 'risk-check', 'payment-created'
  readonly message:    string;   // human-readable description

  // ─── Trace context (all domain IDs) ─────────────────────────────────
  readonly trace:      OperationTraceContext;

  // ─── Outcome ────────────────────────────────────────────────────────
  readonly outcome?:   'SUCCESS' | 'FAILURE' | 'SKIPPED' | 'PARTIAL';

  // ─── Additional data ────────────────────────────────────────────────
  readonly data?:      Readonly<Record<string, unknown>>;

  // ─── Error (present on WARN/ERROR/FATAL) ────────────────────────────
  readonly error?: {
    readonly code:     string;
    readonly message:  string;
    readonly stack?:   string;
  };

  // ─── Duration (present on operation completion) ─────────────────────
  readonly durationMs?: number;
}

/**
 * Build a structured log entry.
 * Use in application services that need richer log output than
 * OperationLogger provides (e.g. operation summary records).
 */
export function createStructuredLogEntry(params: {
  level:     LogLevel;
  operation: string;
  message:   string;
  trace:     OperationTraceContext;
  step?:     string;
  outcome?:  'SUCCESS' | 'FAILURE' | 'SKIPPED' | 'PARTIAL';
  data?:     Record<string, unknown>;
  error?:    { code: string; message: string; stack?: string };
  durationMs?: number;
  service?:  string;
  version?:  string;
  env?:      string;
}): StructuredLogEntry {
  return {
    timestamp:  new Date().toISOString(),
    level:      params.level,
    service:    params.service  ?? 'itemmania-backend',
    version:    params.version  ?? '0.1.0',
    env:        params.env      ?? process.env.NODE_ENV ?? 'development',
    operation:  params.operation,
    step:       params.step,
    message:    params.message,
    trace:      params.trace,
    outcome:    params.outcome,
    data:       params.data,
    error:      params.error,
    durationMs: params.durationMs,
  };
}
