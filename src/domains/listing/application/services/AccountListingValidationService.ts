import { AccountListing }                  from '../../domain/entities/AccountListing.entity';
import { AccountStatus }                   from '../../domain/enums/AccountStatus.enum';
import { ProductAttributeCollection }      from '../../domain/models/ProductAttributeCollection';
import { AttributeValidationError }        from './IAttributeSchema';
import { AttributeValidationResult }       from './AttributeValidationResult';
import { ProductAttributeValidationService } from './ProductAttributeValidationService';

// ─── Business rule error codes ──────────────────────────────────────────────

/**
 * Account-level business rule error codes.
 *
 * These extend the schema-level codes (REQUIRED_MISSING, TYPE_MISMATCH, etc.)
 * with rules that are specific to account listings as a whole, not to
 * individual attributes.
 */
type AccountRuleCode =
  | 'ACCOUNT_ATTRIBUTES_EMPTY'
  | 'ACCOUNT_SCHEMA_NOT_FOUND'
  | 'ACCOUNT_STATUS_NOT_EDITABLE';

/** Extended error type that includes both schema errors and account rules. */
export interface AccountValidationError {
  readonly key:     string;
  readonly code:    AttributeValidationError['code'] | AccountRuleCode;
  readonly message: string;
}

// ─── Validation result ──────────────────────────────────────────────────────

/**
 * Structured result of account listing validation.
 *
 * Combines attribute schema validation with account-level business rules.
 */
export class AccountListingValidationResult {
  readonly gameCode:      string;
  readonly schemaApplied: boolean;
  readonly errors:        readonly AccountValidationError[];

  private constructor(
    gameCode: string,
    schemaApplied: boolean,
    errors: readonly AccountValidationError[],
  ) {
    this.gameCode      = gameCode;
    this.schemaApplied = schemaApplied;
    this.errors        = errors;
  }

  static valid(gameCode: string, schemaApplied: boolean): AccountListingValidationResult {
    return new AccountListingValidationResult(gameCode, schemaApplied, []);
  }

  static invalid(
    gameCode: string,
    schemaApplied: boolean,
    errors: readonly AccountValidationError[],
  ): AccountListingValidationResult {
    return new AccountListingValidationResult(gameCode, schemaApplied, errors);
  }

  get isValid(): boolean {
    return this.errors.length === 0;
  }

  get errorCount(): number {
    return this.errors.length;
  }

  /** Errors grouped by key for HTTP response compatibility. */
  get errorsByKey(): Record<string, string[]> {
    const grouped: Record<string, string[]> = {};
    for (const err of this.errors) {
      if (!grouped[err.key]) grouped[err.key] = [];
      grouped[err.key].push(err.message);
    }
    return grouped;
  }
}

// ─── Service ────────────────────────────────────────────────────────────────

/**
 * AccountListingValidationService — application-layer service that validates
 * an AccountListing's attributes against both:
 *
 *   1. Game-specific attribute schema (delegated to ProductAttributeValidationService)
 *   2. Account-level business rules:
 *      - Account must have at least one attribute
 *      - A game schema must be registered (account trades require known games)
 *      - Account must be in an editable status for attribute validation to apply
 *
 * All checks run to completion — errors from both layers are merged into a
 * single AccountListingValidationResult.
 *
 * No Trade integration — this is purely a Listing + AccountListing concern.
 *
 * @example
 * const service = new AccountListingValidationService(attrValidationService);
 *
 * const result = service.validateAccountListing(accountListing);
 * if (!result.isValid) {
 *   return Result.fail(...);
 * }
 */
export class AccountListingValidationService {
  private readonly _attributeValidator: ProductAttributeValidationService;

  constructor(attributeValidator: ProductAttributeValidationService) {
    this._attributeValidator = attributeValidator;
  }

  /**
   * Validate an AccountListing's attributes and business rules.
   *
   * Extracts gameCode and attributes from the account listing aggregate.
   */
  validateAccountListing(accountListing: AccountListing): AccountListingValidationResult {
    return this.validate(
      accountListing.gameCode,
      accountListing.attributes,
      accountListing.accountStatus,
    );
  }

  /**
   * Validate account attributes and business rules from raw inputs.
   *
   * Useful when validating before an AccountListing is created.
   */
  validate(
    gameCode: string,
    attributes: ProductAttributeCollection,
    accountStatus?: AccountStatus,
  ): AccountListingValidationResult {
    const errors: AccountValidationError[] = [];

    // ─── Business rule: editable status ────────────────────────────────
    if (accountStatus !== undefined) {
      const editableStatuses = new Set([
        AccountStatus.PENDING_VERIFICATION,
        AccountStatus.VERIFIED,
      ]);
      if (!editableStatuses.has(accountStatus)) {
        errors.push({
          key:     '_accountStatus',
          code:    'ACCOUNT_STATUS_NOT_EDITABLE',
          message: `Account listing cannot be validated in status ${accountStatus}.`,
        });
        // Return early — no point checking attributes on a non-editable account.
        return AccountListingValidationResult.invalid(gameCode, false, errors);
      }
    }

    // ─── Business rule: must have at least one attribute ───────────────
    if (attributes.isEmpty) {
      errors.push({
        key:     '_attributes',
        code:    'ACCOUNT_ATTRIBUTES_EMPTY',
        message: 'Account listing must have at least one attribute.',
      });
    }

    // ─── Schema validation ────────────────────────────────────────────
    const schemaResult = this._attributeValidator.validate(gameCode, attributes);

    // ─── Business rule: schema must exist for account trades ──────────
    if (!schemaResult.schemaApplied) {
      errors.push({
        key:     '_schema',
        code:    'ACCOUNT_SCHEMA_NOT_FOUND',
        message: `No attribute schema registered for game "${gameCode}". Account listings require a known game schema.`,
      });
      return AccountListingValidationResult.invalid(gameCode, false, errors);
    }

    // ─── Merge schema errors into our error list ──────────────────────
    if (!schemaResult.isValid) {
      for (const schemaError of schemaResult.errors) {
        errors.push(schemaError);
      }
    }

    if (errors.length > 0) {
      return AccountListingValidationResult.invalid(gameCode, true, errors);
    }

    return AccountListingValidationResult.valid(gameCode, true);
  }
}
