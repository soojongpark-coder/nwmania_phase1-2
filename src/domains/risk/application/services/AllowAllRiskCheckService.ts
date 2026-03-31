import { v4 as uuidv4 } from 'uuid';
import { IRiskCheckService } from '../../domain/service/IRiskCheckService';
import { RiskCheckRequest } from '../../domain/service/RiskCheckRequest';
import { RiskDecision } from '../../domain/model/RiskDecision';
import { RiskDecisionType } from '../../domain/enums/RiskDecisionType.enum';
import { IRiskLogRepository } from '../../domain/repository/IRiskLogRepository';

/**
 * AllowAllRiskCheckService — Phase 1 stub implementation of IRiskCheckService.
 *
 * Always returns ALLOW. Every decision is logged to IRiskLogRepository so the
 * audit trail is populated from day one, enabling retrospective analysis when
 * real rules are introduced in Phase 2.
 *
 * ─── Why "allow all" is safe for Phase 1 ─────────────────────────────────────
 *
 *   Phase 1 is an internal marketplace with known, trusted users. The main
 *   value of wiring the Risk interface now is:
 *     a) Integration points exist in the code → Phase 2 just swaps the impl.
 *     b) Every initiation is logged → risk team can analyse patterns before
 *        rules are written.
 *     c) Tests can verify the call contract is honoured.
 *
 * ─── Phase 2: replacing this stub ────────────────────────────────────────────
 *
 *   Option A — Rule engine implementation:
 *     Replace with a RuleEngineRiskCheckService that evaluates a declarative
 *     rule set (amount thresholds, velocity limits, user history). Inject the
 *     rule repository alongside the log repository.
 *
 *   Option B — Remote risk service:
 *     Replace with a RemoteRiskCheckService that calls an external fraud/risk
 *     microservice. Inject an HTTP client port. Map the remote response to
 *     RiskDecision.
 *
 *   Option C — Composite:
 *     Chain multiple implementations and return the strictest outcome
 *     (BLOCK > FLAG > ALLOW). Useful when combining in-process rules with a
 *     remote service.
 *
 *   In all cases the interface, RiskDecision model, and caller code in
 *   InitiateBuyRequestUseCase need no changes.
 *
 * ─── Log failure handling ─────────────────────────────────────────────────────
 *
 *   Phase 1: InMemoryRiskLogRepository.save() never throws. The decision is
 *   returned regardless.
 *
 *   Phase 2: If the DB log write fails, decide whether to:
 *     - Throw (strict audit — every decision must be persisted before proceeding).
 *     - Swallow and log to stderr (best-effort audit — never block on log write).
 *   This policy is configured per environment, not hard-coded here.
 */
export class AllowAllRiskCheckService implements IRiskCheckService {
  constructor(
    private readonly _logRepo: IRiskLogRepository,
  ) {}

  async check(request: RiskCheckRequest): Promise<RiskDecision> {
    const decision: RiskDecision = {
      decisionId:    uuidv4(),
      tradeId:       request.tradeId,       // may be undefined for TRADE_INITIATION
      buyerId:       request.buyerId,
      sellerId:      request.sellerId,
      trigger:       request.trigger,
      type:          RiskDecisionType.ALLOW,
      // reason and ruleId are absent for ALLOW decisions
      decidedAt:     new Date(),
      correlationId: request.correlationId,
    };

    // Log before returning so the audit trail is always up-to-date.
    // Phase 2: if log failure should be blocking, let the throw propagate.
    // If best-effort, wrap in try/catch and emit to error logger instead.
    await this._logRepo.save(decision);

    return decision;
  }
}
