import { IMigrationRule, MigrationRuleResult } from '../IMigrationRule';
import { MigrationContext }  from '../MigrationContext';
import { MigrationTarget }   from '../MigrationTarget.enum';

/**
 * FeatureFlagMigrationRule — routes based on active feature flags.
 *
 * If the specified flag is present in the context's feature flag set,
 * routes to the configured target.
 */
export class FeatureFlagMigrationRule implements IMigrationRule {
  readonly ruleId: string;
  readonly description: string;

  constructor(
    private readonly _flagName: string,
    private readonly _target: MigrationTarget = MigrationTarget.NEW_PLATFORM,
  ) {
    this.ruleId      = `migration-flag-${_flagName}`;
    this.description = `Route when flag "${_flagName}" is active → ${_target}`;
  }

  evaluate(context: MigrationContext): MigrationRuleResult {
    if (!context.featureFlags) return MigrationRuleResult.skip();

    if (context.featureFlags.has(this._flagName)) {
      return MigrationRuleResult.routeTo(
        this._target,
        `Feature flag "${this._flagName}" is active → ${this._target}`,
      );
    }

    return MigrationRuleResult.skip();
  }
}
