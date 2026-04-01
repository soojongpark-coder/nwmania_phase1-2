import { IMigrationRule, MigrationRuleResult } from '../IMigrationRule';
import { MigrationContext }  from '../MigrationContext';
import { MigrationTarget }   from '../MigrationTarget.enum';

/**
 * PercentageRolloutMigrationRule — routes a configurable percentage
 * of traffic to the new platform.
 *
 * Uses `rolloutPercentileSeed` (0–99) from the context, which should
 * be a stable hash of userId (so the same user always gets the same
 * routing decision).
 *
 * Example: percentage = 25 → seeds 0–24 route to NEW_PLATFORM,
 *          seeds 25–99 SKIP.
 */
export class PercentageRolloutMigrationRule implements IMigrationRule {
  readonly ruleId = 'migration-percentage-rollout';
  readonly description: string;

  private readonly _percentage: number;
  private readonly _target: MigrationTarget;

  /**
   * @param percentage 0–100. 0 = nobody, 100 = everybody.
   */
  constructor(
    percentage: number,
    target: MigrationTarget = MigrationTarget.NEW_PLATFORM,
  ) {
    if (percentage < 0 || percentage > 100) {
      throw new Error(`PercentageRolloutMigrationRule: percentage must be 0–100, got ${percentage}`);
    }
    this._percentage = percentage;
    this._target     = target;
    this.description = `Route ${percentage}% of traffic → ${target}`;
  }

  get percentage(): number { return this._percentage; }

  evaluate(context: MigrationContext): MigrationRuleResult {
    if (context.rolloutPercentileSeed === undefined) return MigrationRuleResult.skip();

    const seed = context.rolloutPercentileSeed;

    if (seed < this._percentage) {
      return MigrationRuleResult.routeTo(
        this._target,
        `Percentile seed ${seed} is within ${this._percentage}% rollout → ${this._target}`,
      );
    }

    return MigrationRuleResult.skip();
  }
}
