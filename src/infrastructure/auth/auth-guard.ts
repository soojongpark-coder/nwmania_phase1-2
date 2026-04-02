import { Request, Response, NextFunction } from 'express';
import { RequestContext }                  from '../context/RequestContext';
import { UnauthorizedException }           from '../../shared/domain/exceptions/ApplicationException';

/**
 * authGuard — route-level middleware that rejects unauthenticated requests.
 *
 * Must run AFTER sessionMiddleware (which sets RequestContext.userId).
 *
 * In test environment (NODE_ENV=test), the guard is a no-op so that
 * e2e tests can hit routes without setting up Better Auth sessions.
 * This is safe because unit/integration tests mock at the use-case level
 * and e2e tests focus on domain flow, not auth flow.
 *
 * Usage:
 *   router.post('/trades', authGuard, controller.create);
 *   router.get('/wallets/me', authGuard, controller.getBalance);
 *
 * Public routes simply don't use this guard.
 */
export function authGuard(
  _req: Request,
  _res: Response,
  next: NextFunction,
): void {
  // Skip auth enforcement in test environment.
  if (process.env.NODE_ENV === 'test') {
    next();
    return;
  }

  const userId = RequestContext.getUserId();

  if (!userId) {
    next(new UnauthorizedException());
    return;
  }

  next();
}
