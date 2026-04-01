import { IMigrationRule, MigrationRuleResult } from '../IMigrationRule';
import { MigrationContext }  from '../MigrationContext';
import { MigrationTarget }   from '../MigrationTarget.enum';

/**
 * GameCodeMigrationRule — routes based on game code.
 *
 * Games in the match set go to the configured target (default: NEW_PLATFORM).
 * Games not in the set are SKIPped (evaluated by subsequent rules).
 */
export class GameCodeMigrationRule implements IMigrationRule {
  readonly ruleId = 'migration-game-code';
  readonly description: string;

  constructor(
    private readonly _matchGameCodes: ReadonlySet<string>,
    private readonly _target: MigrationTarget = MigrationTarget.NEW_PLATFORM,
  ) {
    this.description = `Route games [${[..._matchGameCodes].join(', ')}] → ${_target}`;
  }

  evaluate(context: MigrationContext): MigrationRuleResult {
    if (!context.gameCode) return MigrationRuleResult.skip();

    const normalized = context.gameCode.toLowerCase();
    if (this._matchGameCodes.has(normalized)) {
      return MigrationRuleResult.routeTo(
        this._target,
        `Game "${context.gameCode}" is in the migration set → ${this._target}`,
      );
    }

    return MigrationRuleResult.skip();
  }
}
