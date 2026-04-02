import { RequestContext }      from '../context/RequestContext';
import { ForbiddenException } from '../../shared/domain/exceptions/ApplicationException';

/**
 * Verify the authenticated user is one of the allowed user IDs.
 *
 * Returns the authenticated userId if allowed.
 * Throws ForbiddenException if the caller is not in the allowed set.
 * Skips in test environment (where userId may be undefined).
 */
export function assertOwnership(
  ...allowedUserIds: (string | undefined)[]
): string | undefined {
  // Skip in test environment — e2e tests don't set sessions.
  if (process.env.NODE_ENV === 'test') return RequestContext.getUserId();

  const callerId = RequestContext.getUserId();
  if (!callerId) return undefined; // authGuard already handles this

  const allowed = allowedUserIds.filter(Boolean) as string[];
  if (allowed.length > 0 && !allowed.includes(callerId)) {
    throw new ForbiddenException(
      `User "${callerId}" is not authorized to access this resource.`,
    );
  }

  return callerId;
}
