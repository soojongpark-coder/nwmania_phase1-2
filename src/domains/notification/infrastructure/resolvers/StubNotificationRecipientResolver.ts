import { INotificationRecipientResolver } from '../../domain/service/INotificationRecipientResolver';

/**
 * StubNotificationRecipientResolver — Phase 1 no-op implementation of
 * INotificationRecipientResolver.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Returns the supplied userId as the recipient value. Since Phase 1 stub
 *   senders (StubSmsSender, StubBiztalkSender) do not make real API calls or
 *   validate the recipient format, any non-empty string is acceptable.
 *
 *   This allows notification handlers and their tests to run end-to-end without
 *   a user/profile service dependency.
 *
 * ─── Phase 2 replacement ──────────────────────────────────────────────────────
 *
 *   Replace with a concrete resolver that queries the verified phone number
 *   from the user service or profile DB table:
 *
 *   @example
 *   export class UserProfileRecipientResolver implements INotificationRecipientResolver {
 *     constructor(private readonly _userRepo: IUserRepository) {}
 *
 *     async resolve(userId: string): Promise<string> {
 *       const user = await this._userRepo.findById(userId);
 *       if (!user?.verifiedPhone) {
 *         throw new Error(`User ${userId} has no verified phone number.`);
 *       }
 *       return user.verifiedPhone; // e.g. '+821012345678'
 *     }
 *   }
 *
 *   Then register UserProfileRecipientResolver instead of StubNotificationRecipientResolver
 *   in the DI container. No changes to handlers or INotificationRecipientResolver are needed.
 *
 * ─── Behaviour ────────────────────────────────────────────────────────────────
 *
 *   Returns the userId string unchanged. Never throws. O(1).
 */
export class StubNotificationRecipientResolver implements INotificationRecipientResolver {
  async resolve(userId: string): Promise<string> {
    // Phase 1: userId is used as a phone number placeholder.
    // Phase 2: look up the verified phone number from the user/profile service.
    return userId;
  }
}
