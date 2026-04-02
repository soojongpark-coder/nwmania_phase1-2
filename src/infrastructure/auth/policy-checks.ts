import { UserRole } from './UserRole.enum';

/**
 * Business authorization policy checks — pure functions for testability.
 *
 * These mirror the runtime checks in controllers and use cases but
 * are decoupled from RequestContext/process.env so they can be tested
 * in isolation.
 */

// ─── Ownership ──────────────────────────────────────────────────────────────

export type OwnershipResult = 'ALLOWED' | 'FORBIDDEN';

/**
 * Check if the caller is one of the allowed owners.
 */
export function checkOwnership(
  callerId:     string,
  allowedOwners: readonly string[],
): OwnershipResult {
  if (allowedOwners.includes(callerId)) return 'ALLOWED';
  return 'FORBIDDEN';
}

// ─── WalletOwnershipPolicy ──────────────────────────────────────────────────

/**
 * A user may only access their own wallet.
 */
export function checkWalletOwnership(
  callerId:      string,
  walletOwnerId: string,
): OwnershipResult {
  return checkOwnership(callerId, [walletOwnerId]);
}

// ─── ListingOwnershipPolicy ─────────────────────────────────────────────────

/**
 * A seller may only modify their own listings.
 */
export function checkListingOwnership(
  callerId: string,
  sellerId: string,
): OwnershipResult {
  return checkOwnership(callerId, [sellerId]);
}

// ─── TradeAccessPolicy ──────────────────────────────────────────────────────

/**
 * Only the buyer and seller of a trade may access it.
 */
export function checkTradeAccess(
  callerId: string,
  buyerId:  string,
  sellerId: string,
): OwnershipResult {
  return checkOwnership(callerId, [buyerId, sellerId]);
}

// ─── DisputeResolutionPolicy ────────────────────────────────────────────────

/** Roles authorized to resolve disputes. */
export const DISPUTE_RESOLUTION_ROLES: ReadonlySet<string> = new Set([
  UserRole.ADMIN,
  UserRole.FRAUD_REVIEWER,
  UserRole.CS_OPERATOR,
]);

export type DisputeResolutionResult = 'ALLOWED' | 'UNAUTHORIZED' | 'FORBIDDEN';

/**
 * Check if a user may resolve a dispute.
 */
export function checkDisputeResolutionPolicy(
  callerId: string | undefined,
  callerRole: string | undefined,
): DisputeResolutionResult {
  if (!callerId) return 'UNAUTHORIZED';
  if (!callerRole || !DISPUTE_RESOLUTION_ROLES.has(callerRole)) return 'FORBIDDEN';
  return 'ALLOWED';
}

// ─── AdminCorrectionPolicy ──────────────────────────────────────────────────

/** Roles authorized to execute admin corrections. */
export const CORRECTION_AUTHORIZED_ROLES: ReadonlySet<string> = new Set([
  UserRole.ADMIN,
]);

/** Roles authorized to execute finance corrections (reconciliation). */
export const FINANCE_CORRECTION_ROLES: ReadonlySet<string> = new Set([
  UserRole.ADMIN,
  UserRole.FINANCE_OPERATOR,
]);

export function checkCorrectionPolicy(
  callerId:    string | undefined,
  callerRole:  string | undefined,
  actionType:  string,
): DisputeResolutionResult {
  if (!callerId) return 'UNAUTHORIZED';

  // Reconciliation requires admin or finance role.
  if (actionType === 'REQUEST_RECONCILIATION') {
    if (!callerRole || !FINANCE_CORRECTION_ROLES.has(callerRole)) return 'FORBIDDEN';
    return 'ALLOWED';
  }

  // All other corrections require admin role.
  if (!callerRole || !CORRECTION_AUTHORIZED_ROLES.has(callerRole)) return 'FORBIDDEN';
  return 'ALLOWED';
}
