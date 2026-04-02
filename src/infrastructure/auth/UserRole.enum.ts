/**
 * UserRole — platform-wide role classification.
 *
 * Roles determine what API routes a user can access (via roleGuard middleware).
 * Business-level authorization (e.g. "is this user the trade's buyer?") stays
 * in the application layer — roles only gate route access.
 *
 * Stored as Better Auth user metadata (`user.role`).
 */
export enum UserRole {
  /** Regular marketplace buyer. */
  CUSTOMER         = 'customer',

  /** Marketplace seller with listing management access. */
  SELLER           = 'seller',

  /** Full administrative access. */
  ADMIN            = 'admin',

  /** Customer support — can view trades, disputes, and user history. */
  CS_OPERATOR      = 'cs_operator',

  /** Fraud/risk team — can view risk logs, flag users, manage disputes. */
  FRAUD_REVIEWER   = 'fraud_reviewer',

  /** Finance team — can view wallets, ledger, reservations. */
  FINANCE_OPERATOR = 'finance_operator',
}

/** Roles with admin-level access (can access /api/v1/admin routes). */
export const ADMIN_ROLES: ReadonlySet<UserRole> = new Set([
  UserRole.ADMIN,
  UserRole.CS_OPERATOR,
  UserRole.FRAUD_REVIEWER,
  UserRole.FINANCE_OPERATOR,
]);
