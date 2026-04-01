/**
 * DisputeState — lifecycle state of a dispute.
 *
 * ─── Values ───────────────────────────────────────────────────────────────────
 *
 *   RAISED              — dispute filed by buyer or seller; awaiting review
 *   UNDER_REVIEW        — assigned to a reviewer; investigation in progress
 *   EVIDENCE_REQUESTED  — reviewer asked one or both parties for evidence
 *   RESOLVED_BUYER      — resolved in favour of the buyer (terminal)
 *   RESOLVED_SELLER     — resolved in favour of the seller (terminal)
 *   CANCELLED           — raiser withdrew the dispute before resolution (terminal)
 *
 * ─── Transition table ─────────────────────────────────────────────────────────
 *
 *   RAISED              → UNDER_REVIEW, CANCELLED
 *   UNDER_REVIEW        → EVIDENCE_REQUESTED, RESOLVED_BUYER, RESOLVED_SELLER
 *   EVIDENCE_REQUESTED  → UNDER_REVIEW
 *   RESOLVED_BUYER      → (terminal)
 *   RESOLVED_SELLER     → (terminal)
 *   CANCELLED           → (terminal)
 */
export enum DisputeState {
  RAISED              = 'RAISED',
  UNDER_REVIEW        = 'UNDER_REVIEW',
  EVIDENCE_REQUESTED  = 'EVIDENCE_REQUESTED',
  RESOLVED_BUYER      = 'RESOLVED_BUYER',
  RESOLVED_SELLER     = 'RESOLVED_SELLER',
  CANCELLED           = 'CANCELLED',
}

/** Terminal states — no outgoing transitions. */
export const TERMINAL_DISPUTE_STATES: ReadonlySet<DisputeState> = new Set([
  DisputeState.RESOLVED_BUYER,
  DisputeState.RESOLVED_SELLER,
  DisputeState.CANCELLED,
]);

/** Declarative transition table for DisputeState. */
export const ALLOWED_DISPUTE_TRANSITIONS: ReadonlyMap<DisputeState, ReadonlySet<DisputeState>> =
  new Map([
    [
      DisputeState.RAISED,
      new Set([DisputeState.UNDER_REVIEW, DisputeState.CANCELLED]),
    ],
    [
      DisputeState.UNDER_REVIEW,
      new Set([
        DisputeState.EVIDENCE_REQUESTED,
        DisputeState.RESOLVED_BUYER,
        DisputeState.RESOLVED_SELLER,
      ]),
    ],
    [
      DisputeState.EVIDENCE_REQUESTED,
      new Set([DisputeState.UNDER_REVIEW]),
    ],
    [DisputeState.RESOLVED_BUYER,  new Set()],
    [DisputeState.RESOLVED_SELLER, new Set()],
    [DisputeState.CANCELLED,       new Set()],
  ]);
