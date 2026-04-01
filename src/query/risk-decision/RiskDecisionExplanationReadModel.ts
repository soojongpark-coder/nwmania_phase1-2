import { RiskDecisionType } from '../../domains/risk/domain/enums/RiskDecisionType.enum';
import { RiskLevel }        from '../../domains/risk/domain/enums/RiskLevel.enum';
import { RiskDecisionLog, RiskRuleFiredEntry } from '../../domains/risk/domain/model/RiskDecisionLog';

// ─── Rule explanation entry ─────────────────────────────────────────────────

/**
 * A single rule's contribution in the explanation view.
 * Flat, serialisable, suitable for admin dashboards.
 */
export interface RuleExplanationEntry {
  readonly ruleId:      string;
  readonly description: string;
  readonly outcome:     'ALLOW' | 'SKIP' | 'FLAG' | 'BLOCK';
  readonly points:      number;
  readonly reason:      string | null;
  readonly groupId:     string | null;
}

// ─── Group summary ──────────────────────────────────────────────────────────

export interface GroupSummaryEntry {
  readonly groupId:     string;
  readonly displayName: string;
  readonly evaluated:   boolean;
  readonly weight:      number;
  readonly flags:       number;
  readonly blocks:      number;
}

// ─── Explanation read model ─────────────────────────────────────────────────

/**
 * RiskDecisionExplanationReadModel — the full human-readable explanation
 * of a risk evaluation, designed for admin inspection panels.
 *
 * Includes:
 *   - Headline summary (decision, score, level)
 *   - Per-rule breakdown with points and reasons
 *   - Group summaries (if grouped scoring was used)
 *   - Context (trade, buyer, seller, trigger)
 *   - Textual explanation for non-technical operators
 */
export interface RiskDecisionExplanationReadModel {
  // ─── Identity ───────────────────────────────────────────────────────────
  readonly logId:         string;
  readonly correlationId: string;
  readonly decidedAt:     string;

  // ─── Context ────────────────────────────────────────────────────────────
  readonly tradeId:  string | null;
  readonly buyerId:  string;
  readonly sellerId: string;
  readonly trigger:  string;

  // ─── Decision summary ───────────────────────────────────────────────────
  readonly decision:        RiskDecisionType;
  readonly score:           number;
  readonly level:           RiskLevel;
  readonly primaryRuleId:   string | null;
  readonly primaryReason:   string | null;
  readonly hasBlock:        boolean;
  readonly activeRuleCount: number;

  // ─── Rule breakdown ─────────────────────────────────────────────────────
  /** All rules that were evaluated, sorted by points (highest first). */
  readonly rules: readonly RuleExplanationEntry[];

  // ─── Groups ─────────────────────────────────────────────────────────────
  readonly groups: readonly GroupSummaryEntry[];

  // ─── Textual explanation ────────────────────────────────────────────────
  /**
   * Multi-line human-readable explanation for operators.
   * Example:
   *   "BLOCK (score 85, CRITICAL) — 3 rules active
   *    Primary: high-value-account-trade — Amount exceeds hard limit
   *    [+50] account-risk/high-value-account-trade (BLOCK): Amount exceeds...
   *    [+20] new-user-risk/first-trade (FLAG): First trade ever
   *    [+15] velocity/rapid-repeat (FLAG): 7 trades in 60 minutes"
   */
  readonly explanation: string;
}

// ─── Projection ─────────────────────────────────────────────────────────────

/**
 * Project a RiskDecisionLog into an explanation read model.
 */
export function toRiskDecisionExplanation(
  log: RiskDecisionLog,
): RiskDecisionExplanationReadModel {
  // Sort rules by points descending (highest-impact first).
  const sortedRules: RuleExplanationEntry[] = [...log.rulesFired]
    .sort((a, b) => b.points - a.points)
    .map((r) => ({
      ruleId:      r.ruleId,
      description: r.description,
      outcome:     r.outcome,
      points:      r.points,
      reason:      r.reason ?? null,
      groupId:     r.groupId ?? null,
    }));

  const groups: GroupSummaryEntry[] = (log.groups ?? []).map((g) => ({
    groupId:     g.groupId,
    displayName: g.displayName,
    evaluated:   g.evaluated,
    weight:      g.weight,
    flags:       g.flags,
    blocks:      g.blocks,
  }));

  // Build textual explanation.
  const header = `${log.decision} (score ${log.score}, ${log.level}) — ${log.activeRuleCount} rule(s) active`;
  const primary = log.primaryRuleId
    ? `Primary: ${log.primaryRuleId} — ${log.reason ?? 'no reason'}`
    : 'No primary rule (all rules ALLOW/SKIP)';

  const ruleLines = sortedRules
    .filter((r) => r.outcome !== 'SKIP')
    .map((r) => {
      const sign   = r.points >= 0 ? '+' : '';
      const reason = r.reason ? `: ${r.reason}` : '';
      return `[${sign}${r.points}] ${r.ruleId} (${r.outcome})${reason}`;
    });

  const explanation = [header, primary, ...ruleLines].join('\n');

  return {
    logId:           log.logId,
    correlationId:   log.correlationId,
    decidedAt:       log.decidedAt.toISOString(),
    tradeId:         log.tradeId ?? null,
    buyerId:         log.buyerId,
    sellerId:        log.sellerId,
    trigger:         log.trigger,
    decision:        log.decision,
    score:           log.score,
    level:           log.level,
    primaryRuleId:   log.primaryRuleId ?? null,
    primaryReason:   log.reason ?? null,
    hasBlock:        log.hasBlock,
    activeRuleCount: log.activeRuleCount,
    rules:           sortedRules,
    groups,
    explanation,
  };
}
