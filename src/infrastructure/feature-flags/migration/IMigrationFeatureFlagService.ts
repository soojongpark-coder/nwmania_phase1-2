import { MigrationFlagContext }  from './MigrationFlagContext';
import { MigrationFlagDecision } from './MigrationFlagDecision';

/**
 * IMigrationFeatureFlagService — answers whether a specific request is
 * eligible for the new platform flow based on dimensional context.
 *
 * ─── Motivation ───────────────────────────────────────────────────────────────
 *
 *   The existing `IFeatureFlagService` supports global boolean toggles (on/off
 *   for the whole platform). Migration requires more granularity: the new flow
 *   must be enabled for specific game codes, sellers, product types, or
 *   environments while staying on the legacy path for everything else.
 *
 *   This service encapsulates that per-dimension eligibility logic behind a
 *   single method so callers never need to know about the evaluation strategy,
 *   config format, or match mode.
 *
 * ─── Contract ─────────────────────────────────────────────────────────────────
 *
 *   `isNewFlowEnabled()`:
 *   - Is synchronous — eligibility checks must never block on I/O in Phase 1.
 *   - Never throws — always returns a valid `MigrationFlagDecision`.
 *   - Is pure — same context always produces the same decision for a given
 *     configuration. No side effects.
 *
 * ─── Relationship to IFeatureFlagService ──────────────────────────────────────
 *
 *   `IFeatureFlagService` controls whether a platform feature (escrow, wallet
 *   hold, Stripe payments, …) is active at all. `IMigrationFeatureFlagService`
 *   controls traffic routing during the migration period — it is orthogonal.
 *
 *   Both services may coexist: a controller might check `IFeatureFlagService`
 *   to gate a domain feature and separately check `IMigrationFeatureFlagService`
 *   to decide which platform handles the request.
 *
 * ─── Relationship to IRoutingPolicyService ────────────────────────────────────
 *
 *   `IMigrationFeatureFlagService` is a lightweight eligibility gate.
 *   `IRoutingPolicyService` is the full rule-based routing engine.
 *
 *   They can be used independently or together. A common pattern uses the
 *   migration flag decision to populate `RoutingContext.featureFlags` and
 *   then delegates the final routing decision to the routing policy:
 *
 *   @example
 *   const { enabled } = migrationFlagService.isNewFlowEnabled(flagCtx);
 *
 *   const routingCtx: RoutingContext = {
 *     gameCode:     flagCtx.gameCode,
 *     productType:  flagCtx.productType,
 *     environment:  flagCtx.environment,
 *     featureFlags: enabled ? new Set(['NEW_FLOW_ENABLED']) : new Set(),
 *   };
 *
 *   const decision = routingPolicyService.route(routingCtx);
 *
 * ─── Implementations ──────────────────────────────────────────────────────────
 *
 *   ConfigMigrationFeatureFlagService — pure in-memory evaluation from a
 *     `MigrationFeatureFlagConfig`. No external dependencies. Phase 1 default.
 *
 *   (Phase 2) DbMigrationFeatureFlagService — loads allowlists from a database
 *     table; refreshes on a TTL without redeployment.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 * @example
 * const ctx: MigrationFlagContext = {
 *   gameCode:    request.gameCode,
 *   sellerId:    request.sellerId,
 *   productType: request.productType,
 *   environment: process.env.NODE_ENV,
 * };
 *
 * const { enabled, reason, matchedDimension } =
 *   migrationFlagService.isNewFlowEnabled(ctx);
 *
 * logger.info({ enabled, reason, matchedDimension, ...ctx }, 'Migration flag');
 *
 * if (enabled) {
 *   return newPlatformHandler.handle(request);
 * }
 * return legacyHandler.handle(request);
 */
export interface IMigrationFeatureFlagService {
  /**
   * Evaluate whether a request described by `context` is eligible for the
   * new platform flow.
   *
   * @param context — Dimensional signals for the inbound request. All fields
   *                  are optional — provide only what is available.
   * @returns         A `MigrationFlagDecision` with `enabled`, `reason`, and
   *                  optional `matchedDimension`. Never throws.
   */
  isNewFlowEnabled(context: MigrationFlagContext): MigrationFlagDecision;
}
