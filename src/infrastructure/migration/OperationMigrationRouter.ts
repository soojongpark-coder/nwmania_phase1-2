import { MigrationRuleEngine }    from './MigrationRuleEngine';
import { MigrationContext }       from './MigrationContext';
import { MigrationTarget }        from './MigrationTarget.enum';
import { MigrationOperation }     from './MigrationOperation.enum';
import {
  OperationRoutingDecision,
  RoutingExplanation,
}                                 from './OperationRoutingDecision';
import { ILogger }                from '../logging/Logger';
import { NULL_LOGGER }            from '../logging/NullLogger';

/**
 * Configuration for a single operation's routing.
 */
export interface OperationRouteConfig {
  /** The operation this config applies to. */
  readonly operation: MigrationOperation;

  /** The rule engine for this operation. */
  readonly engine: MigrationRuleEngine;
}

/**
 * OperationMigrationRouter — routes different operations through
 * different migration rule engines.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   Each operation (listing creation, trade initiation, account trading)
 *   can have its own rule engine with operation-specific rules, priorities,
 *   and default targets. This enables gradual migration:
 *
 *     - Phase 3a: listing creation → NEW_PLATFORM (for select games)
 *     - Phase 3b: trade initiation → NEW_PLATFORM (for select games)
 *     - Phase 3c: account trading  → NEW_PLATFORM (after verification)
 *     - Phase 4:  all operations   → NEW_PLATFORM
 *
 *   When no operation-specific engine is configured, the router falls
 *   back to a global engine (typically defaulting to LEGACY_PLATFORM).
 *
 * ─── Explainability ───────────────────────────────────────────────────────────
 *
 *   Every routing decision includes a structured RoutingExplanation
 *   suitable for JSON logging and admin dashboards. The explanation
 *   captures which engine was used, how many rules were evaluated,
 *   and a context snapshot.
 *
 * @example
 * const router = new OperationMigrationRouter(
 *   [
 *     { operation: MigrationOperation.LISTING_CREATION, engine: listingEngine },
 *     { operation: MigrationOperation.TRADE_INITIATION, engine: tradeEngine },
 *     { operation: MigrationOperation.ACCOUNT_TRADING,  engine: accountEngine },
 *   ],
 *   globalFallbackEngine,
 * );
 *
 * const decision = router.route(MigrationOperation.LISTING_CREATION, {
 *   gameCode: 'maplestory',
 *   userId:   'usr_123',
 * });
 *
 * if (decision.isNewPlatform) { ... }
 * logger.info(decision.explanation.summary, decision.explanation);
 */
export class OperationMigrationRouter {
  private readonly _engines:  ReadonlyMap<MigrationOperation, MigrationRuleEngine>;
  private readonly _fallback: MigrationRuleEngine;
  private readonly _logger:   ILogger;

  constructor(
    configs:  readonly OperationRouteConfig[],
    fallback: MigrationRuleEngine,
    logger:   ILogger = NULL_LOGGER,
  ) {
    const map = new Map<MigrationOperation, MigrationRuleEngine>();
    for (const c of configs) {
      map.set(c.operation, c.engine);
    }
    this._engines  = map;
    this._fallback = fallback;
    this._logger   = logger;
  }

  /**
   * Route an operation based on the migration context.
   */
  route(
    operation: MigrationOperation,
    context:   MigrationContext,
  ): OperationRoutingDecision {
    const engine      = this._engines.get(operation);
    const isFallback  = !engine;
    const activeEngine = engine ?? this._fallback;
    const engineLabel  = isFallback ? 'global-fallback' : `operation:${operation}`;

    // Evaluate.
    const rawDecision = activeEngine.evaluate(context);

    // Build explanation.
    const matchedRule = !rawDecision.isDefault
      ? activeEngine.rules.find((r) => r.ruleId === rawDecision.ruleId)
      : undefined;

    const explanation: RoutingExplanation = {
      summary: `[${operation}] → ${rawDecision.target} via ${isFallback ? 'fallback' : rawDecision.ruleId ?? 'default'}: ${rawDecision.reason}`,
      engineUsed:      engineLabel,
      rulesEvaluated:  rawDecision.rulesEvaluated,
      source:          isFallback ? 'FALLBACK' : (rawDecision.isDefault ? 'DEFAULT' : 'RULE'),
      ruleDescription: matchedRule?.description,
      contextSnapshot: {
        gameCode:    context.gameCode,
        productType: context.productType,
        userId:      context.userId,
        userCohort:  context.userCohort,
        environment: context.environment,
      },
    };

    const decision: OperationRoutingDecision = {
      operation,
      target:        rawDecision.target,
      isNewPlatform: rawDecision.target === MigrationTarget.NEW_PLATFORM,
      isLegacy:      rawDecision.target === MigrationTarget.LEGACY_PLATFORM,
      isDualWrite:   rawDecision.target === MigrationTarget.DUAL_WRITE,
      isFallback,
      ruleId:        rawDecision.ruleId,
      explanation,
      rawDecision,
    };

    this._logger.info?.(explanation.summary, explanation as unknown as Record<string, unknown>);

    return decision;
  }

  /** List all configured operations and their engine details. */
  get operationConfigs(): readonly {
    operation:     MigrationOperation;
    ruleCount:     number;
    defaultTarget: MigrationTarget;
  }[] {
    return [...this._engines.entries()].map(([op, engine]) => ({
      operation:     op,
      ruleCount:     engine.rules.length,
      defaultTarget: engine.defaultTarget,
    }));
  }

  /** Check if a specific operation has a dedicated engine. */
  hasEngine(operation: MigrationOperation): boolean {
    return this._engines.has(operation);
  }
}
