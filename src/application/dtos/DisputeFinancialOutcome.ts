/**
 * FinancialOutcome — explicit financial action that follows dispute resolution.
 *
 * Every dispute resolution MUST specify exactly one financial outcome.
 * This eliminates ambiguity about what happens to escrowed funds.
 *
 *   FULL_REFUND         — return all escrowed funds to buyer
 *   RELEASE_TO_SELLER   — release all escrowed funds to seller
 *   PARTIAL_REFUND      — return a specified portion to buyer, rest to seller
 *   NO_FINANCIAL_ACTION — no fund movement (informational resolution)
 */
export enum FinancialOutcome {
  FULL_REFUND         = 'FULL_REFUND',
  RELEASE_TO_SELLER   = 'RELEASE_TO_SELLER',
  PARTIAL_REFUND      = 'PARTIAL_REFUND',
  NO_FINANCIAL_ACTION = 'NO_FINANCIAL_ACTION',
}

/**
 * DisputeResolutionAuditEntry — immutable audit record created for every
 * dispute resolution attempt (successful or rejected).
 *
 * Stored separately from the Dispute aggregate timeline so it can be
 * queried independently for compliance and financial audit.
 */
export interface DisputeResolutionAuditEntry {
  /** Unique audit entry ID. */
  readonly auditId: string;

  readonly disputeId: string;
  readonly tradeId:   string;

  /** Who attempted the resolution. */
  readonly resolvedBy: string;

  /** Role of the resolver (verified at use case level). */
  readonly resolverRole: string;

  /** The resolution outcome. */
  readonly outcome: string;

  /** Explicit financial action. */
  readonly financialOutcome: FinancialOutcome;

  /** For PARTIAL_REFUND: the amount to refund. Null otherwise. */
  readonly partialRefundAmount: number | null;

  /** Reason for the resolution. */
  readonly reason: string;

  /** Whether the resolution was accepted or rejected. */
  readonly status: 'ACCEPTED' | 'REJECTED';

  /** Rejection reason (if rejected). */
  readonly rejectionReason?: string;

  /** ISO 8601 timestamp. */
  readonly resolvedAt: string;

  /** Correlation ID for tracing. */
  readonly correlationId: string;
}
