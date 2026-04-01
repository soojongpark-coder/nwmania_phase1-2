/**
 * Severity of a diagnostic finding.
 *
 *   HEALTHY  — check passed, no issues
 *   INFO     — informational observation (e.g. approaching threshold)
 *   WARNING  — potential problem requiring monitoring
 *   CRITICAL — definite problem requiring immediate attention
 */
export type DiagnosticSeverity = 'HEALTHY' | 'INFO' | 'WARNING' | 'CRITICAL';

/**
 * A single diagnostic finding from one check.
 */
export interface DiagnosticFinding {
  /** Unique check identifier (e.g. 'DANGLING_RESERVATIONS'). */
  readonly checkId: string;

  /** Which domain this check covers. */
  readonly domain: string;

  /** Severity of the finding. */
  readonly severity: DiagnosticSeverity;

  /** Human-readable description. */
  readonly description: string;

  /** Number of entities affected (0 for HEALTHY). */
  readonly affectedCount: number;

  /** Sample entity IDs for investigation (max 10). */
  readonly sampleEntityIds: readonly string[];

  /** Recommended action for operators. */
  readonly recommendation: string;
}

/**
 * Full diagnostics report from all checks.
 */
export interface DiagnosticsReport {
  /** All findings from all checks. */
  readonly findings: readonly DiagnosticFinding[];

  /** True when every check is HEALTHY. */
  readonly isHealthy: boolean;

  /** Summary counts by severity. */
  readonly summary: {
    readonly healthy:  number;
    readonly info:     number;
    readonly warning:  number;
    readonly critical: number;
    readonly total:    number;
  };

  /** Total time taken to run all checks. */
  readonly durationMs: number;

  /** ISO 8601 timestamp. */
  readonly checkedAt: string;
}

/**
 * IDiagnosticCheck — contract for a single diagnostic check.
 *
 * Each check is independent, read-only, and produces one or more findings.
 * Checks are composed into the PlatformStabilityDiagnosticsService.
 */
export interface IDiagnosticCheck {
  readonly checkId: string;
  readonly domain:  string;
  run(): Promise<DiagnosticFinding>;
}
