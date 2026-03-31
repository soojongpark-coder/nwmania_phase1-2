import { RiskDecision } from '../model/RiskDecision';
import { RiskCheckRequest } from './RiskCheckRequest';

/**
 * IRiskCheckService — contract for evaluating a single trade operation against
 * risk rules and returning a typed decision.
 *
 * ─── Contract ─────────────────────────────────────────────────────────────────
 *
 *   - `check()` MUST return a RiskDecision for every call.
 *   - MUST NOT throw for ALLOW / FLAG / BLOCK outcomes. These are expected
 *     domain-level results, not exceptions.
 *   - Infrastructure errors (rule engine unreachable, DB timeout) MAY throw.
 *     The caller (use case) treats these as HTTP 500 and lets them bubble up.
 *   - Implementations are responsible for persisting the decision to
 *     IRiskLogRepository before returning. The caller does not log separately.
 *
 * ─── Caller contract ──────────────────────────────────────────────────────────
 *
 *   The calling use case inspects `decision.type` and:
 *     ALLOW → continue with normal flow.
 *     FLAG  → continue with normal flow (decision already logged by service).
 *     BLOCK → return Result.fail(new RiskBlockedException(...)).
 *
 *   Callers MUST NOT catch exceptions from `check()` and degrade to ALLOW.
 *   A misconfigured or unavailable risk engine should fail loudly.
 *
 * ─── Implementations ──────────────────────────────────────────────────────────
 *
 *   AllowAllRiskCheckService — Phase 1 stub. Always returns ALLOW and logs.
 *
 *   Phase 2 replacement options:
 *     - RuleEngineRiskCheckService  — evaluates a declarative rule set.
 *     - RemoteRiskCheckService      — delegates to an external risk microservice.
 *     - CompositeRiskCheckService   — chains multiple checks, returns the
 *                                     strictest outcome (BLOCK > FLAG > ALLOW).
 *
 * ─── Adding a new trigger (Phase 2) ──────────────────────────────────────────
 *
 *   1. Add the trigger to RiskCheckTrigger enum.
 *   2. Add optional context fields to RiskCheckRequest (backwards-compatible).
 *   3. Call check() at the new use-case integration point.
 *   4. No changes needed to this interface, RiskDecision, or IRiskLogRepository.
 */
export interface IRiskCheckService {
  /**
   * Evaluate the request against risk rules.
   *
   * @param request  Context about the operation being evaluated.
   * @returns        A typed RiskDecision (ALLOW / FLAG / BLOCK).
   *
   * @throws         Infrastructure errors only (rule engine down, DB timeout).
   *                 Never throws for ALLOW / FLAG / BLOCK outcomes.
   */
  check(request: RiskCheckRequest): Promise<RiskDecision>;
}
