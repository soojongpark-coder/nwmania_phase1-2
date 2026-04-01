/**
 * ┌────────────────────────────────────────────────────────────────────────────┐
 * │                                                                            │
 * │   ⚠️  WARNING: DUAL-WRITE IS INHERENTLY DANGEROUS                         │
 * │                                                                            │
 * │   Dual-writing to two systems creates distributed consistency risks:       │
 * │                                                                            │
 * │     1. Partial failure — one write succeeds, the other fails.              │
 * │        There is NO distributed transaction. You WILL have inconsistency.   │
 * │                                                                            │
 * │     2. Ordering — writes may arrive in different order at each system.     │
 * │        Last-write-wins can silently discard data.                          │
 * │                                                                            │
 * │     3. Hidden coupling — code that depends on both writes succeeding       │
 * │        creates invisible dependencies between systems.                     │
 * │                                                                            │
 * │   USE THIS ONLY:                                                           │
 * │     - During short migration windows with explicit cutover dates.          │
 * │     - Behind a feature flag that is OFF by default.                        │
 * │     - With full logging of every write attempt and outcome.                │
 * │     - When you have a reconciliation process to detect inconsistencies.    │
 * │     - When the primary system is the new platform (not legacy).            │
 * │                                                                            │
 * │   NEVER:                                                                   │
 * │     - Enable dual-write in production without monitoring.                  │
 * │     - Use dual-write as a permanent architecture.                          │
 * │     - Skip logging because "it's temporary".                               │
 * │     - Assume both writes will always succeed.                              │
 * │                                                                            │
 * └────────────────────────────────────────────────────────────────────────────┘
 */

// ─── Which system is being written to ───────────────────────────────────────

export enum DualWriteTarget {
  /** The new Itemmania platform (source of truth during dual-write). */
  PRIMARY   = 'PRIMARY',
  /** The legacy system (secondary, best-effort during dual-write). */
  SECONDARY = 'SECONDARY',
}

// ─── Outcome of a single write attempt ──────────────────────────────────────

export type DualWriteStatus = 'SUCCESS' | 'FAILED' | 'SKIPPED';

export interface DualWriteAttempt {
  readonly target:  DualWriteTarget;
  readonly status:  DualWriteStatus;
  readonly durationMs: number;
  /** Error message if FAILED. */
  readonly error?: string;
}

// ─── Overall outcome of a dual-write operation ──────────────────────────────

export interface DualWriteOutcome<T = unknown> {
  /** Whether dual-write mode was active for this operation. */
  readonly dualWriteActive: boolean;

  /** The primary write result (always attempted). */
  readonly primary: DualWriteAttempt;

  /** The secondary write result (only attempted when dual-write is active). */
  readonly secondary: DualWriteAttempt;

  /**
   * The primary write's return value (if successful).
   * Use cases should ONLY use this value — never the secondary's.
   */
  readonly primaryResult?: T;

  /** True when both writes succeeded. */
  readonly bothSucceeded: boolean;

  /** True when the primary succeeded regardless of secondary. */
  readonly primarySucceeded: boolean;

  /** Unique operation ID for log correlation. */
  readonly operationId: string;

  /** ISO 8601 timestamp. */
  readonly completedAt: string;
}

// ─── Operation descriptor ───────────────────────────────────────────────────

/**
 * Describes a dual-write operation for logging and audit purposes.
 */
export interface DualWriteOperationDescriptor {
  /** Human-readable operation name (e.g. 'trade.create', 'listing.publish'). */
  readonly operationName: string;

  /** The entity type being written (e.g. 'trade', 'listing'). */
  readonly entityType: string;

  /** The entity ID being written. */
  readonly entityId: string;

  /** Correlation ID from the originating request. */
  readonly correlationId: string;
}
