import { PilotDashboardReadModel } from './PilotDashboardReadModel';

// ─── Score item ─────────────────────────────────────────────────────────────

export type GoNoGoVerdict = 'GO' | 'NO_GO' | 'CONDITIONAL';

export interface GoNoGoItem {
  /** Unique check ID. */
  readonly id: string;

  /** Human-readable label for the scoreboard row. */
  readonly label: string;

  /** Which readiness category this belongs to. */
  readonly category: 'DOMAIN_LOGIC' | 'AUTH_SECURITY' | 'INFRASTRUCTURE' | 'OPERATIONS' | 'RUNTIME_HEALTH';

  /** GO = passed, NO_GO = failed, CONDITIONAL = passed with caveats. */
  readonly verdict: GoNoGoVerdict;

  /** Explanation of the verdict. */
  readonly reason: string;

  /** Whether this item blocks pilot launch. */
  readonly blocking: boolean;
}

// ─── Full scoreboard ────────────────────────────────────────────────────────

export interface PilotGoNoGoScoreboard {
  /** Overall decision. NO_GO if ANY blocking item is NO_GO. */
  readonly overallVerdict: GoNoGoVerdict;

  /** All scored items. */
  readonly items: readonly GoNoGoItem[];

  /** Summary counts. */
  readonly summary: {
    readonly go:          number;
    readonly noGo:        number;
    readonly conditional: number;
    readonly total:       number;
    readonly blockingNoGo: number;
  };

  /** ISO 8601 timestamp. */
  readonly evaluatedAt: string;
}

// ─── Static checks (code/config level) ──────────────────────────────────────

/**
 * StaticCheckInputs — configuration/deployment facts that can't be
 * detected at runtime from the dashboard alone.
 *
 * The operator fills these in or they're read from environment/config.
 */
export interface StaticCheckInputs {
  readonly hasRealDatabase:     boolean;
  readonly hasAuthMigrated:     boolean;
  readonly hasTlsTermination:   boolean;
  readonly hasProductionSecret: boolean;
  readonly hasSmtpConfigured:   boolean;
  readonly esmBuildOrTsx:       boolean;
  readonly listingRoutesMounted: boolean;
  readonly disputeRoutesMounted: boolean;
}

// ─── Evaluator ──────────────────────────────────────────────────────────────

/**
 * Evaluate the go/no-go scoreboard from static inputs + live dashboard data.
 */
export function evaluateGoNoGo(
  statics:   StaticCheckInputs,
  dashboard: PilotDashboardReadModel,
): PilotGoNoGoScoreboard {
  const items: GoNoGoItem[] = [];

  const go = (id: string, label: string, category: GoNoGoItem['category'], reason: string, blocking = false) =>
    items.push({ id, label, category, verdict: 'GO', reason, blocking });

  const noGo = (id: string, label: string, category: GoNoGoItem['category'], reason: string, blocking = true) =>
    items.push({ id, label, category, verdict: 'NO_GO', reason, blocking });

  const cond = (id: string, label: string, category: GoNoGoItem['category'], reason: string, blocking = false) =>
    items.push({ id, label, category, verdict: 'CONDITIONAL', reason, blocking });

  // ─── Domain logic (all implemented — always GO) ───────────────────

  go('DOMAIN_TRADE',    'Trade lifecycle (10 states)',       'DOMAIN_LOGIC', 'Implemented and tested.');
  go('DOMAIN_WALLET',   'Wallet balance + reservations',     'DOMAIN_LOGIC', 'Implemented with invariant validation.');
  go('DOMAIN_PAYMENT',  'Payment processing + idempotency',  'DOMAIN_LOGIC', 'Idempotency guard active.');
  go('DOMAIN_LISTING',  'Listing domain + attributes',       'DOMAIN_LOGIC', 'Implemented and tested.');
  go('DOMAIN_DISPUTE',  'Dispute domain + resolution',       'DOMAIN_LOGIC', 'Full lifecycle with audit.');
  go('DOMAIN_RISK',     'Risk engine + scoring',             'DOMAIN_LOGIC', 'Rule groups + 3 advanced rules.');

  // ─── Auth & security ──────────────────────────────────────────────

  go('AUTH_BETTER_AUTH', 'Better Auth integrated',           'AUTH_SECURITY', 'Session middleware + auth guards active.');
  go('AUTH_GUARDS',      'Route protection (authGuard + roleGuard)', 'AUTH_SECURITY', 'All routes protected per matrix.');
  go('AUTH_IDENTITY',    'Controllers use RequestContext.getUserId()', 'AUTH_SECURITY', 'Client-supplied IDs overridden.');
  go('SEC_HELMET',       'Helmet security headers',          'AUTH_SECURITY', 'Active on all responses.');
  go('SEC_CORS',         'CORS allowlist',                   'AUTH_SECURITY', 'Configurable via env.');
  go('SEC_RATE_LIMIT',   'Rate limiting',                    'AUTH_SECURITY', 'Per-IP active, per-user recommended.');
  go('SEC_AUDIT_LOG',    'Audit logging',                    'AUTH_SECURITY', 'Every request logged with userId, IP, duration.');

  if (statics.hasProductionSecret) {
    go('SEC_AUTH_SECRET', 'Production auth secret',          'AUTH_SECURITY', 'BETTER_AUTH_SECRET set.');
  } else {
    noGo('SEC_AUTH_SECRET', 'Production auth secret',        'AUTH_SECURITY', 'BETTER_AUTH_SECRET is dev default — sessions can be forged.');
  }

  if (statics.hasTlsTermination) {
    go('SEC_TLS', 'TLS termination',                         'AUTH_SECURITY', 'HTTPS active.');
  } else {
    noGo('SEC_TLS', 'TLS termination',                       'AUTH_SECURITY', 'No HTTPS — session cookies sent in cleartext.');
  }

  // ─── Infrastructure ───────────────────────────────────────────────

  if (statics.hasRealDatabase) {
    go('INFRA_DB', 'Real database (PostgreSQL)',             'INFRASTRUCTURE', 'Knex-backed repos active.');
  } else {
    noGo('INFRA_DB', 'Real database (PostgreSQL)',           'INFRASTRUCTURE', 'In-memory repos — data lost on restart.');
  }

  if (statics.hasAuthMigrated) {
    go('INFRA_AUTH_TABLES', 'Better Auth DB tables migrated', 'INFRASTRUCTURE', 'Auth tables created.');
  } else {
    noGo('INFRA_AUTH_TABLES', 'Better Auth DB tables migrated', 'INFRASTRUCTURE', 'Run npx @better-auth/cli migrate.');
  }

  if (statics.esmBuildOrTsx) {
    go('INFRA_BUILD', 'ESM build or tsx deploy',             'INFRASTRUCTURE', 'Production deploy method configured.');
  } else {
    noGo('INFRA_BUILD', 'ESM build or tsx deploy',           'INFRASTRUCTURE', 'Cannot deploy — tsc build fails without .js extensions.');
  }

  if (statics.hasSmtpConfigured) {
    go('INFRA_SMTP', 'SMTP email delivery',                  'INFRASTRUCTURE', 'Password reset + email verification active.');
  } else {
    cond('INFRA_SMTP', 'SMTP email delivery',                'INFRASTRUCTURE', 'Users cannot reset passwords. Acceptable for closed beta.');
  }

  // ─── Operations ───────────────────────────────────────────────────

  go('OPS_ADMIN_READ',   'Admin read services',              'OPERATIONS', 'Trade, payment, wallet, dispute inspection available.');
  go('OPS_ADMIN_ACTION', 'Admin dispute actions',            'OPERATIONS', 'Assign, review, resolve, memo.');
  go('OPS_CORRECTIONS',  'Safe correction hooks',            'OPERATIONS', 'Recompute, retry, memo, reconciliation — all audited.');
  go('OPS_DIAGNOSTICS',  'Platform diagnostics',             'OPERATIONS', '5 health checks active.');
  go('OPS_CONSISTENCY',  'Consistency dashboard',            'OPERATIONS', 'Trade-payment-wallet alignment + duplicate settlement detection.');
  go('OPS_PLAYBOOK',     'Incident playbook',                'OPERATIONS', '4 incident types documented.');

  if (statics.listingRoutesMounted) {
    go('OPS_LISTING_ROUTES', 'Listing routes mounted',       'OPERATIONS', 'Create/search listings via API.');
  } else {
    cond('OPS_LISTING_ROUTES', 'Listing routes mounted',     'OPERATIONS', 'ListingController exists but no router. Listings not accessible via API.');
  }

  if (statics.disputeRoutesMounted) {
    go('OPS_DISPUTE_ROUTES', 'Dispute routes mounted',       'OPERATIONS', 'Open/resolve disputes via API.');
  } else {
    cond('OPS_DISPUTE_ROUTES', 'Dispute routes mounted',     'OPERATIONS', 'Dispute use cases work but no HTTP routes. Disputes only via admin service.');
  }

  // ─── Runtime health (from live dashboard) ─────────────────────────

  if (dashboard.paymentFailures.failedCount === 0) {
    go('RT_PAY_FAIL', 'Zero payment failures',               'RUNTIME_HEALTH', `${dashboard.paymentFailures.succeededCount} succeeded, 0 failed.`);
  } else {
    noGo('RT_PAY_FAIL', 'Zero payment failures',             'RUNTIME_HEALTH',
      `${dashboard.paymentFailures.failedCount} payment(s) failed (${dashboard.paymentFailures.failureRate}% rate).`, false);
  }

  if (dashboard.danglingReservations.danglingCount === 0) {
    go('RT_DANGLING', 'Zero dangling reservations',          'RUNTIME_HEALTH', 'No expired active reservations.');
  } else {
    noGo('RT_DANGLING', 'Zero dangling reservations',        'RUNTIME_HEALTH',
      `${dashboard.danglingReservations.danglingCount} dangling reservation(s) detected.`);
  }

  if (dashboard.reconciliation.needsReconciliation === 0) {
    go('RT_RECON', 'Zero unresolved reconciliation items',   'RUNTIME_HEALTH', 'All reconciliation items resolved.');
  } else {
    noGo('RT_RECON', 'Zero unresolved reconciliation items', 'RUNTIME_HEALTH',
      `${dashboard.reconciliation.needsReconciliation} item(s) need reconciliation.`);
  }

  if (dashboard.walletViolations.walletsViolated === 0) {
    go('RT_WALLET', 'Zero wallet invariant violations',      'RUNTIME_HEALTH',
      `${dashboard.walletViolations.walletsChecked} wallet(s) checked, all healthy.`);
  } else {
    noGo('RT_WALLET', 'Zero wallet invariant violations',    'RUNTIME_HEALTH',
      `${dashboard.walletViolations.walletsViolated} wallet(s) have violations.`);
  }

  if (dashboard.tradesByState.disputed === 0 && dashboard.tradesByState.suspended === 0) {
    go('RT_STUCK', 'No disputed/suspended trades',           'RUNTIME_HEALTH', 'All active trades in normal flow.');
  } else {
    cond('RT_STUCK', 'No disputed/suspended trades',         'RUNTIME_HEALTH',
      `${dashboard.tradesByState.disputed} disputed, ${dashboard.tradesByState.suspended} suspended.`, false);
  }

  // Auth failures (from audit event store)
  if (dashboard.authorizationFailures.totalAuthFailures === 0) {
    go('RT_AUTH_FAIL', 'No authorization failures',          'RUNTIME_HEALTH', 'No 401/403 events recorded.');
  } else if (dashboard.authorizationFailures.totalAuthFailures < 50) {
    cond('RT_AUTH_FAIL', 'Authorization failures < 50',      'RUNTIME_HEALTH',
      `${dashboard.authorizationFailures.totalAuthFailures} auth failure(s) recorded.`, false);
  } else {
    noGo('RT_AUTH_FAIL', 'Authorization failures >= 50',     'RUNTIME_HEALTH',
      `${dashboard.authorizationFailures.totalAuthFailures} auth failure(s) — possible attack or misconfiguration.`, false);
  }

  // ─── Compute verdict ──────────────────────────────────────────────

  const goCount   = items.filter((i) => i.verdict === 'GO').length;
  const noGoCount = items.filter((i) => i.verdict === 'NO_GO').length;
  const condCount = items.filter((i) => i.verdict === 'CONDITIONAL').length;
  const blockingNoGo = items.filter((i) => i.verdict === 'NO_GO' && i.blocking).length;

  const overallVerdict: GoNoGoVerdict =
    blockingNoGo > 0 ? 'NO_GO' :
    noGoCount > 0 || condCount > 0 ? 'CONDITIONAL' :
    'GO';

  return {
    overallVerdict,
    items,
    summary: {
      go:          goCount,
      noGo:        noGoCount,
      conditional: condCount,
      total:       items.length,
      blockingNoGo,
    },
    evaluatedAt: new Date().toISOString(),
  };
}
