import { MigrationRuleEngine } from './MigrationRuleEngine';
import { MigrationContext }    from './MigrationContext';
import { MigrationDecision }   from './MigrationDecision';
import { ILogger }             from '../logging/Logger';
import { NULL_LOGGER }         from '../logging/NullLogger';

/**
 * MigrationPolicyService — application-level service that determines
 * the migration target for a given context.
 *
 * Wraps the MigrationRuleEngine with logging and provides the public
 * API that use cases call.
 *
 * @example
 * const decision = migrationService.evaluate({
 *   gameCode:    'maplestory',
 *   productType: 'GAME_ACCOUNT',
 *   userId:      'usr_123',
 *   userCohort:  'beta_tester',
 * });
 *
 * if (decision.target === MigrationTarget.NEW_PLATFORM) {
 *   // process on new platform
 * }
 */
export class MigrationPolicyService {
  constructor(
    private readonly _engine: MigrationRuleEngine,
    private readonly _logger: ILogger = NULL_LOGGER,
  ) {}

  /**
   * Evaluate migration rules and return the routing decision.
   */
  evaluate(context: MigrationContext): MigrationDecision {
    const decision = this._engine.evaluate(context);

    this._logger.info?.('Migration decision', {
      target:         decision.target,
      ruleId:         decision.ruleId ?? 'default',
      isDefault:      decision.isDefault,
      rulesEvaluated: decision.rulesEvaluated,
      gameCode:       context.gameCode,
      productType:    context.productType,
      userId:         context.userId,
      userCohort:     context.userCohort,
    });

    return decision;
  }

  /** Expose engine rules for inspection/admin dashboards. */
  get rules(): readonly { ruleId: string; description?: string }[] {
    return this._engine.rules.map((r) => ({
      ruleId:      r.ruleId,
      description: r.description,
    }));
  }
}
