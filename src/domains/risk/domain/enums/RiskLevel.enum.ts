/**
 * RiskLevel — discrete risk classification derived from a numeric score.
 *
 * Used for operational dashboards, automated decision thresholds, and
 * risk-based routing (e.g. high-risk trades get manual review).
 *
 *   LOW       — score 0–29;  normal trade, no additional checks
 *   MEDIUM    — score 30–59; elevated risk, may trigger monitoring
 *   HIGH      — score 60–84; significant risk, may require admin review
 *   CRITICAL  — score 85–100; very high risk, should block or escalate
 */
export enum RiskLevel {
  LOW      = 'LOW',
  MEDIUM   = 'MEDIUM',
  HIGH     = 'HIGH',
  CRITICAL = 'CRITICAL',
}

/** Score thresholds for each risk level (inclusive lower bound). */
export const RISK_LEVEL_THRESHOLDS: ReadonlyArray<{ level: RiskLevel; minScore: number }> = [
  { level: RiskLevel.CRITICAL, minScore: 85 },
  { level: RiskLevel.HIGH,     minScore: 60 },
  { level: RiskLevel.MEDIUM,   minScore: 30 },
  { level: RiskLevel.LOW,      minScore: 0 },
];

/**
 * Derive a RiskLevel from a numeric score (0–100).
 * Scans thresholds top-down; first match wins.
 */
export function riskLevelFromScore(score: number): RiskLevel {
  const clamped = Math.max(0, Math.min(100, score));
  for (const { level, minScore } of RISK_LEVEL_THRESHOLDS) {
    if (clamped >= minScore) return level;
  }
  return RiskLevel.LOW;
}
