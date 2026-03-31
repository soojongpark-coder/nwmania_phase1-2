import { ApplicationException } from '../../shared/domain/exceptions/ApplicationException';
import { RiskCheckTrigger } from '../../domains/risk/domain/enums/RiskCheckTrigger.enum';

/**
 * RiskBlockedException — thrown when IRiskCheckService returns BLOCK for an
 * operation.
 *
 * ─── HTTP status: 403 Forbidden ───────────────────────────────────────────────
 *
 *   403 is chosen over 422 because the request itself is structurally valid —
 *   the user is not permitted to perform this operation due to risk policy,
 *   not because of a business rule violation or input error.
 *
 *   Compare:
 *     409 — resource conflict (duplicate trade pair)
 *     422 — domain invariant (invalid state transition)
 *     403 — access denied by policy (risk block)
 *
 * ─── Caller usage ─────────────────────────────────────────────────────────────
 *
 *   if (riskDecision.type === RiskDecisionType.BLOCK) {
 *     return Result.fail(new RiskBlockedException(
 *       riskDecision.trigger,
 *       riskDecision.reason,
 *       riskDecision.ruleId,
 *     ));
 *   }
 *
 * ─── Client-facing message ──────────────────────────────────���─────────────────
 *
 *   The `message` field is returned in the API error response. Keep it
 *   informative but do not leak internal rule logic to the client.
 *   Phase 2: replace with a localised, user-friendly string.
 *
 * ─── Phase 2 additions ────────────────────────────────────────────────────────
 *
 *   - Add `retryAfter?: Date` for temporary blocks (rate-limit style).
 *   - Add `appealUrl?: string` for user-facing appeal workflow.
 */
export class RiskBlockedException extends ApplicationException {
  readonly code = 'RISK_BLOCKED';
  readonly httpStatus = 403;

  /** The lifecycle event that triggered the blocked risk check. */
  readonly trigger: RiskCheckTrigger;

  /**
   * Human-readable reason for the block, if provided by the risk service.
   * May be absent if the service chose not to surface the rule logic.
   */
  readonly reason: string | undefined;

  /**
   * Opaque identifier of the rule that produced the BLOCK decision.
   * Phase 2: correlate to the versioned rule registry for ops tooling.
   */
  readonly ruleId: string | undefined;

  constructor(
    trigger:  RiskCheckTrigger,
    reason?:  string,
    ruleId?:  string,
  ) {
    super(
      `Operation blocked by risk policy (trigger: ${trigger}` +
        (reason ? ` — ${reason}` : '') +
        `)`,
    );
    this.trigger = trigger;
    this.reason  = reason;
    this.ruleId  = ruleId;
  }
}
