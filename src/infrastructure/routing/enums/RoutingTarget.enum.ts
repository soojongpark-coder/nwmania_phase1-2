/**
 * RoutingTarget — the canonical set of platform destinations for a request.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   During the migration period, traffic must be split between the legacy
 *   platform and the new Itemmania platform. `RoutingTarget` is the single
 *   vocabulary used across all routing rules, the policy engine, and callers
 *   so that the destination is never expressed as a raw string.
 *
 * ─── Values ───────────────────────────────────────────────────────────────────
 *
 *   NEW_PLATFORM    — Handle the request inside the new Itemmania platform.
 *                     Use this for game codes, product types, feature flags,
 *                     or environments that have been migrated and validated.
 *
 *   LEGACY_PLATFORM — Delegate the request to the legacy platform.
 *                     This is the safe default: when no rule explicitly
 *                     assigns a target, the engine falls back here so that
 *                     un-migrated traffic is never accidentally sent to the
 *                     new platform.
 *
 * ─── Extending targets ────────────────────────────────────────────────────────
 *
 *   Phase 2: if a canary / shadow-copy / A-B target is required, add it here
 *   and update `RoutingDecision` accordingly. All existing rules stay valid —
 *   new rules or constructor overrides select the new target.
 */
export enum RoutingTarget {
  NEW_PLATFORM    = 'NEW_PLATFORM',
  LEGACY_PLATFORM = 'LEGACY_PLATFORM',
}
