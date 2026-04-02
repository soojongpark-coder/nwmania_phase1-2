import { Request, Response, NextFunction } from 'express';
import { fromNodeHeaders }                 from 'better-auth/node';
import { auth }                            from './auth';
import { RequestContext }                  from '../context/RequestContext';

/**
 * sessionMiddleware — extracts the authenticated user from the Better Auth
 * session and attaches it to the RequestContext.
 *
 * ─── Behavior ─────────────────────────────────────────────────────────────────
 *
 *   - Runs on EVERY request (except /api/auth/* which is handled by Better Auth)
 *   - If a valid session exists: sets RequestContext.setUserId(user.id)
 *   - If no session or expired: does nothing (userId stays undefined)
 *   - NEVER blocks the request — unauthenticated requests pass through
 *   - Route-level protection is done by authGuard (separate middleware)
 *
 * ─── Why it doesn't block ────────────────────────────────────────────────────
 *
 *   Some routes (health, public listings) don't require auth. The session
 *   middleware only identifies the user — it doesn't enforce authentication.
 *   Use authGuard on routes that require a logged-in user.
 */
export async function sessionMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (session?.user?.id) {
      RequestContext.setUserId(session.user.id);
    }
  } catch {
    // Session check failed — treat as unauthenticated.
    // Do NOT block the request.
  }

  next();
}
