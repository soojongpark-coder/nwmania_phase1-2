/**
 * Core auth guard logic — extracted for testability.
 *
 * The Express middleware wrappers (authGuard, roleGuard) skip in test
 * environment. These core functions contain the actual logic and are
 * tested directly.
 */

/**
 * Check if a userId is present (authenticated).
 * Returns null if OK, or an error code string if not.
 */
export function checkAuthenticated(userId: string | undefined): null | 'UNAUTHORIZED' {
  if (!userId) return 'UNAUTHORIZED';
  return null;
}

/**
 * Check if a user's role is in the allowed set.
 * Returns null if OK, or an error code string if not.
 */
export function checkRole(
  userId:       string | undefined,
  userRole:     string | undefined,
  allowedRoles: ReadonlySet<string>,
): null | 'UNAUTHORIZED' | 'FORBIDDEN' {
  if (!userId) return 'UNAUTHORIZED';
  if (!userRole || !allowedRoles.has(userRole)) return 'FORBIDDEN';
  return null;
}
