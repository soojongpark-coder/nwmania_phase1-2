/**
 * Severity of a consistency finding.
 *
 *   MATCH    — values are identical across systems
 *   INFO     — minor difference, expected during migration
 *   MISMATCH — values differ, requires investigation
 *   MISSING  — record exists in one system but not the other
 *   ERROR    — could not perform the check (e.g. connector failure)
 */
export type ConsistencyFindingSeverity =
  | 'MATCH'
  | 'INFO'
  | 'MISMATCH'
  | 'MISSING'
  | 'ERROR';

/**
 * A single field-level comparison finding.
 */
export interface ConsistencyFinding {
  /** The domain being checked (e.g. 'trade', 'payment', 'wallet'). */
  readonly domain: string;

  /** The specific field being compared. */
  readonly field: string;

  /** Severity of this finding. */
  readonly severity: ConsistencyFindingSeverity;

  /** Value in the new platform (null if not present). */
  readonly newValue: unknown;

  /** Value in the legacy system (null if not present). */
  readonly legacyValue: unknown;

  /** Human-readable description of the finding. */
  readonly description: string;
}

/**
 * ConsistencyCheckResult — the outcome of checking one entity
 * across both systems.
 */
export interface ConsistencyCheckResult {
  /** The entity ID that was checked. */
  readonly entityId: string;

  /** The entity type (e.g. 'trade', 'wallet'). */
  readonly entityType: string;

  /** All findings from the comparison. */
  readonly findings: readonly ConsistencyFinding[];

  /** True when all findings are MATCH or INFO. */
  readonly isConsistent: boolean;

  /** Count of findings by severity. */
  readonly summary: {
    readonly matches:    number;
    readonly infos:      number;
    readonly mismatches: number;
    readonly missing:    number;
    readonly errors:     number;
  };

  /** ISO 8601 timestamp of the check. */
  readonly checkedAt: string;
}

/**
 * Full report from checking multiple entities.
 */
export interface ConsistencyReport {
  /** Individual entity check results. */
  readonly results: readonly ConsistencyCheckResult[];

  /** Total entities checked. */
  readonly totalChecked: number;

  /** Number of entities with mismatches or missing records. */
  readonly inconsistentCount: number;

  /** True when every entity is consistent. */
  readonly allConsistent: boolean;

  /** ISO 8601 timestamp of the report. */
  readonly reportedAt: string;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Compare two values and produce a finding.
 */
export function compareField(
  domain:      string,
  field:       string,
  newValue:    unknown,
  legacyValue: unknown,
): ConsistencyFinding {
  if (newValue === legacyValue) {
    return { domain, field, severity: 'MATCH', newValue, legacyValue, description: `${field} matches` };
  }

  // Normalize for common discrepancies.
  const nStr = String(newValue ?? '').trim().toUpperCase();
  const lStr = String(legacyValue ?? '').trim().toUpperCase();

  if (nStr === lStr) {
    return { domain, field, severity: 'INFO', newValue, legacyValue, description: `${field} matches after normalization` };
  }

  return {
    domain, field, severity: 'MISMATCH', newValue, legacyValue,
    description: `${field} differs: new="${newValue}", legacy="${legacyValue}"`,
  };
}

/**
 * Build summary counts from findings.
 */
export function summarizeFindings(findings: readonly ConsistencyFinding[]): ConsistencyCheckResult['summary'] {
  let matches = 0, infos = 0, mismatches = 0, missing = 0, errors = 0;
  for (const f of findings) {
    switch (f.severity) {
      case 'MATCH':    matches++;    break;
      case 'INFO':     infos++;      break;
      case 'MISMATCH': mismatches++; break;
      case 'MISSING':  missing++;    break;
      case 'ERROR':    errors++;     break;
    }
  }
  return { matches, infos, mismatches, missing, errors };
}
