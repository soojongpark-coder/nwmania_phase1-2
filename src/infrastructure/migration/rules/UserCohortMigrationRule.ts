import { IMigrationRule, MigrationRuleResult } from '../IMigrationRule';
import { MigrationContext }  from '../MigrationContext';
import { MigrationTarget }   from '../MigrationTarget.enum';

/**
 * UserCohortMigrationRule — routes based on user cohort tags.
 *
 * Users in specified cohorts (e.g. 'beta_tester', 'power_seller')
 * go to the configured target.
 */
export class UserCohortMigrationRule implements IMigrationRule {
  readonly ruleId = 'migration-user-cohort';
  readonly description: string;

  constructor(
    private readonly _matchCohorts: ReadonlySet<string>,
    private readonly _target: MigrationTarget = MigrationTarget.NEW_PLATFORM,
  ) {
    this.description = `Route user cohorts [${[..._matchCohorts].join(', ')}] → ${_target}`;
  }

  evaluate(context: MigrationContext): MigrationRuleResult {
    if (!context.userCohort) return MigrationRuleResult.skip();

    if (this._matchCohorts.has(context.userCohort)) {
      return MigrationRuleResult.routeTo(
        this._target,
        `User cohort "${context.userCohort}" is in the migration set → ${this._target}`,
      );
    }

    return MigrationRuleResult.skip();
  }
}
