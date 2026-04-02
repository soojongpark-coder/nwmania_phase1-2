import { UserRole } from './UserRole.enum';

/**
 * IAuthUser — the authenticated user shape exposed to the application layer.
 *
 * This interface is the bridge between Better Auth's session/user model and
 * our domain code. Domain entities never import Better Auth types directly —
 * they only see this interface (if they need it at all).
 */
export interface IAuthUser {
  /** Better Auth user ID (UUID). Maps to buyerId/sellerId in domain code. */
  readonly id: string;

  /** User's email address. */
  readonly email: string;

  /** Display name. */
  readonly name: string;

  /** Platform role. Determines route-level access. */
  readonly role: UserRole;

  /** Whether the email has been verified. */
  readonly emailVerified: boolean;
}
