import { IMigrationRule, MigrationRuleResult } from '../IMigrationRule';
import { MigrationContext }  from '../MigrationContext';
import { MigrationTarget }   from '../MigrationTarget.enum';

/**
 * ProductTypeMigrationRule — routes based on product type.
 *
 * Product types in the match set go to the configured target.
 */
export class ProductTypeMigrationRule implements IMigrationRule {
  readonly ruleId = 'migration-product-type';
  readonly description: string;

  constructor(
    private readonly _matchTypes: ReadonlySet<string>,
    private readonly _target: MigrationTarget = MigrationTarget.NEW_PLATFORM,
  ) {
    this.description = `Route product types [${[..._matchTypes].join(', ')}] → ${_target}`;
  }

  evaluate(context: MigrationContext): MigrationRuleResult {
    if (!context.productType) return MigrationRuleResult.skip();

    if (this._matchTypes.has(context.productType)) {
      return MigrationRuleResult.routeTo(
        this._target,
        `Product type "${context.productType}" is in the migration set → ${this._target}`,
      );
    }

    return MigrationRuleResult.skip();
  }
}
