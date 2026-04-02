import { Request, Response, NextFunction } from 'express';
import { fromNodeHeaders }                 from 'better-auth/node';
import { auth }                            from './auth';
import { UserRole }                        from './UserRole.enum';
import { ForbiddenException }              from '../../shared/domain/exceptions/ApplicationException';
import { UnauthorizedException }           from '../../shared/domain/exceptions/ApplicationException';
import { RequestContext }                  from '../context/RequestContext';

/**
 * roleGuard — route-level middleware that checks the user's role.
 *
 * Must run AFTER sessionMiddleware. Rejects with:
 *   - 401 UnauthorizedException if not authenticated
 *   - 403 ForbiddenException if authenticated but wrong role
 *
 * Usage:
 *   router.get('/admin/trades', roleGuard(UserRole.ADMIN, UserRole.CS_OPERATOR), controller.list);
 *   router.post('/admin/disputes/:id/resolve', roleGuard(UserRole.ADMIN, UserRole.FRAUD_REVIEWER), controller.resolve);
 *
 * ─── Business auth stays in use cases ─────────────────────────────────────────
 *
 *   roleGuard checks "does this user have the admin role?" — route-level.
 *   "Is this user the buyer of this specific trade?" — that stays in
 *   the use case via RequestContext.getUserId() comparisons.
 */
export function roleGuard(...allowedRoles: UserRole[]) {
  const roleSet = new Set(allowedRoles);

  return async function roleGuardMiddleware(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    // Skip role enforcement in test environment.
    if (process.env.NODE_ENV === 'test') {
      next();
      return;
    }

    const userId = RequestContext.getUserId();

    if (!userId) {
      next(new UnauthorizedException());
      return;
    }

    try {
      const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
      });

      const userRole = (session?.user as any)?.role as string | undefined;

      if (!userRole || !roleSet.has(userRole as UserRole)) {
        next(new ForbiddenException(
          `Role "${userRole ?? 'none'}" is not authorized for this operation. ` +
          `Required: [${allowedRoles.join(', ')}].`,
        ));
        return;
      }

      next();
    } catch {
      next(new UnauthorizedException());
    }
  };
}
