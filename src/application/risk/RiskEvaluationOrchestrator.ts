import { RiskCheckRequest }           from '../../domains/risk/domain/service/RiskCheckRequest';
import { RiskScoringService }         from '../../domains/risk/application/services/RiskScoringService';
import { GroupedRiskScoringService }  from '../../domains/risk/application/services/GroupedRiskScoringService';
import { IRiskDecisionLogRepository } from '../../domains/risk/domain/repository/IRiskDecisionLogRepository';
import { createRiskDecisionLog }      from '../../domains/risk/domain/model/RiskDecisionLog';
import { RiskEvaluationResult }       from './RiskEvaluationResult';
import { ILogger }                    from '../../infrastructure/logging/Logger';
import { NULL_LOGGER }                from '../../infrastructure/logging/NullLogger';

/**
 * The scoring backend can be either the flat RiskScoringService or the
 * GroupedRiskScoringService. Both produce a RiskScore with contributions.
 */
type ScoringBackend =
  | { type: 'flat';    service: RiskScoringService }
  | { type: 'grouped'; service: GroupedRiskScoringService };

/**
 * RiskEvaluationOrchestrator — the single integration point for all
 * application flows that need risk evaluation.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Eliminates duplication across use cases by encapsulating:
 *     1. Score evaluation (via flat or grouped scoring service)
 *     2. Decision log creation (from scoring result)
 *     3. Decision log persistence (via IRiskDecisionLogRepository)
 *     4. Result wrapping (into RiskEvaluationResult)
 *
 * ─── Usage in use cases ───────────────────────────────────────────────────────
 *
 *   // In any use case that needs risk evaluation:
 *   const riskResult = await this._riskOrchestrator.evaluate(request);
 *
 *   if (riskResult.isBlocked) {
 *     return Result.fail(new RiskBlockedException(riskResult.reason, riskResult.riskLogId));
 *   }
 *
 *   if (riskResult.isFlagged) {
 *     log.warn('risk-flagged', { riskLogId: riskResult.riskLogId, score: riskResult.score });
 *   }
 *
 *   // Continue with the operation...
 *
 * ─── What this service does NOT do ────────────────────────────────────────────
 *
 *   - Mutate Trade, Wallet, Payment, or Listing aggregates
 *   - Send notifications
 *   - Make policy decisions about what to do on FLAG (caller decides)
 */
export class RiskEvaluationOrchestrator {
  private readonly _backend:  ScoringBackend;
  private readonly _logRepo:  IRiskDecisionLogRepository;
  private readonly _logger:   ILogger;

  /**
   * Construct with a flat scoring service.
   */
  static withFlatScoring(
    scoringService: RiskScoringService,
    logRepo:        IRiskDecisionLogRepository,
    logger:         ILogger = NULL_LOGGER,
  ): RiskEvaluationOrchestrator {
    return new RiskEvaluationOrchestrator(
      { type: 'flat', service: scoringService },
      logRepo,
      logger,
    );
  }

  /**
   * Construct with a grouped scoring service.
   */
  static withGroupedScoring(
    groupedService: GroupedRiskScoringService,
    logRepo:        IRiskDecisionLogRepository,
    logger:         ILogger = NULL_LOGGER,
  ): RiskEvaluationOrchestrator {
    return new RiskEvaluationOrchestrator(
      { type: 'grouped', service: groupedService },
      logRepo,
      logger,
    );
  }

  private constructor(
    backend: ScoringBackend,
    logRepo: IRiskDecisionLogRepository,
    logger:  ILogger,
  ) {
    this._backend = backend;
    this._logRepo = logRepo;
    this._logger  = logger;
  }

  /**
   * Evaluate risk for a request, log the decision, and return the result.
   *
   * This is the single method all use cases call. The orchestrator:
   *   1. Runs the scoring backend (all rules evaluated, no short-circuit)
   *   2. Creates a RiskDecisionLog from the scoring result
   *   3. Persists the log entry
   *   4. Returns a RiskEvaluationResult for the caller to inspect
   */
  async evaluate(request: RiskCheckRequest): Promise<RiskEvaluationResult> {
    // ─── 1. Score ───────────────────────────────────────────────────────

    let score;
    let groupSummaries;

    if (this._backend.type === 'grouped') {
      const groupedResult = this._backend.service.evaluate(request);
      score = groupedResult.score;
      groupSummaries = groupedResult.groupResults.map((gr) => ({
        groupId:     gr.groupId,
        displayName: gr.displayName,
        evaluated:   gr.evaluated,
        weight:      gr.weight,
        flags:       gr.summary.flags,
        blocks:      gr.summary.blocks,
      }));
    } else {
      score = this._backend.service.evaluate(request);
      groupSummaries = undefined;
    }

    // ─── 2. Create decision log ─────────────────────────────────────────

    const decisionLog = createRiskDecisionLog({
      correlationId:  request.correlationId,
      tradeId:        request.tradeId,
      buyerId:        request.buyerId,
      sellerId:       request.sellerId,
      trigger:        request.trigger,
      score:          score.score,
      level:          score.level,
      contributions:  score.contributions,
      groups:         groupSummaries,
    });

    // ─── 3. Persist ─────────────────────────────────────────────────────

    try {
      await this._logRepo.save(decisionLog);
    } catch (err) {
      // Log persistence failure is non-blocking — the risk decision
      // has already been computed and must still be enforced.
      this._logger.error?.('Risk decision log persistence failed', {
        logId: decisionLog.logId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // ─── 4. Log summary ─────────────────────────────────────────────────

    this._logger.info?.('Risk evaluation completed', {
      logId:    decisionLog.logId,
      decision: decisionLog.decision,
      score:    decisionLog.score,
      level:    decisionLog.level,
      trigger:  decisionLog.trigger,
      buyerId:  decisionLog.buyerId,
      tradeId:  decisionLog.tradeId,
    });

    return RiskEvaluationResult.from(decisionLog);
  }
}
