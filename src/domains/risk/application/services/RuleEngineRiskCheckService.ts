import { randomUUID } from 'crypto';
import { IRiskRule }           from '../../domain/rules/IRiskRule';
import { IRiskLogRepository }  from '../../domain/repository/IRiskLogRepository';
import { IRiskCheckService }   from '../../domain/service/IRiskCheckService';
import { RiskCheckRequest }    from '../../domain/service/RiskCheckRequest';
import { RiskDecision }        from '../../domain/model/RiskDecision';
import { RiskRuleEngine }      from '../../domain/engine/RiskRuleEngine';
import { RiskRuleEngineResult } from '../../domain/engine/RiskRuleEngineResult';

/**
 * RuleEngineRiskCheckService — evaluates an ordered list of `IRiskRule`
 * instances and produces a single logged `RiskDecision`.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   This service is the thin integration shell between the pure `RiskRuleEngine`
 *   and the persistence layer:
 *
 *   1. Delegates evaluation to `RiskRuleEngine.run()` (no logic here).
 *   2. Stamps the result with identity fields (`decisionId`, `decidedAt`,
 *      `correlationId`) drawn from the request context.
 *   3. Persists the `RiskDecision` via `IRiskLogRepository`.
 *
 *   All evaluation logic — rule ordering, short-circuiting, flag collection —
 *   lives in `RiskRuleEngine`. That class is independently testable without
 *   this service or any repository.
 *
 * ─── Adding a new rule ────────────────────────────────────────────────────────
 *
 *   1. Implement `IRiskRule` in a new file under `domain/rules/`.
 *   2. Register it in the constructor's `rules` array (AppContainer).
 *   3. No changes to this class are required.
 *
 * ─── Phase 2 ──────────────────────────────────────────────────────────────────
 *
 *   If rules need async evaluation (e.g. velocity checks from DB), change
 *   `IRiskRule.evaluate()` to return `Promise<RiskRuleResult>`, update
 *   `RiskRuleEngine.run()` to `async`, and add `await` to the call below.
 *   All existing synchronous rules remain valid — they wrap trivially.
 */
export class RuleEngineRiskCheckService implements IRiskCheckService {
  private readonly _engine: RiskRuleEngine;

  constructor(
    rules:    readonly IRiskRule[],
    private readonly _logRepo: IRiskLogRepository,
  ) {
    this._engine = new RiskRuleEngine(rules);
  }

  async check(request: RiskCheckRequest): Promise<RiskDecision> {
    // 1. Pure evaluation — no I/O.
    const engineResult = this._engine.run(request);

    // 2. Stamp with identity and persist.
    const decision = this._buildDecision(request, engineResult);
    await this._logRepo.save(decision);

    return decision;
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  private _buildDecision(
    request:      RiskCheckRequest,
    engineResult: RiskRuleEngineResult,
  ): RiskDecision {
    return {
      decisionId:    randomUUID(),
      tradeId:       request.tradeId,
      buyerId:       request.buyerId,
      sellerId:      request.sellerId,
      trigger:       request.trigger,
      type:          engineResult.decision,
      reason:        engineResult.reason,
      ruleId:        engineResult.ruleId,
      decidedAt:     new Date(),
      correlationId: request.correlationId,
    };
  }
}
