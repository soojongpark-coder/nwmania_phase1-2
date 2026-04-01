import { v4 as uuidv4 }         from 'uuid';
import { RiskDecisionType }     from '../enums/RiskDecisionType.enum';
import { RiskCheckTrigger }     from '../enums/RiskCheckTrigger.enum';
import { RiskLevel }            from '../enums/RiskLevel.enum';
import { RiskScoreContribution } from './RiskScoreContribution';

// ─── Rule fire entry ────────────────────────────────────────────────────────

/**
 * A single rule's evaluation result within a decision log.
 * Captures everything needed for admin inspection and auditing.
 */
export interface RiskRuleFiredEntry {
  /** Fully qualified rule ID (may include group prefix, e.g. "account-risk/value-check"). */
  readonly ruleId: string;

  /** Human-readable description. */
  readonly description: string;

  /** The rule's outcome. */
  readonly outcome: 'ALLOW' | 'SKIP' | 'FLAG' | 'BLOCK';

  /** Reason (present for FLAG and BLOCK). */
  readonly reason?: string;

  /** Points contributed to the aggregate score. */
  readonly points: number;

  /** Group this rule belongs to (if evaluated via grouped scoring). */
  readonly groupId?: string;

  /** Group weight that was applied to this rule's base points. */
  readonly groupWeight?: number;
}

// ─── Decision log ───────────────────────────────────────────────────────────

/**
 * RiskDecisionLog — an immutable, append-only audit record capturing the
 * full scoring breakdown of a single risk evaluation.
 *
 * Extends the concept of the Phase 1 `RiskDecision` with:
 *   - Per-rule contribution detail (which rules fired, points, reasons)
 *   - Aggregate numeric score and derived risk level
 *   - Group-level metadata (which groups were evaluated)
 *   - Full explainability for admin inspection
 *
 * This record is never mutated after creation. The repository is append-only.
 *
 * ─── Relationship to RiskDecision ─────────────────────────────────────────────
 *
 *   RiskDecisionLog supersedes RiskDecision for Phase 3+. The original
 *   RiskDecision interface remains for backward compatibility with Phase 1–2
 *   code that only needs the binary outcome (ALLOW/FLAG/BLOCK).
 */
export interface RiskDecisionLog {
  // ─── Identity ───────────────────────────────────────────────────────────

  /** Unique log entry ID (UUID v4). */
  readonly logId: string;

  /** Correlation to the originating request. */
  readonly correlationId: string;

  /** When this decision was produced. */
  readonly decidedAt: Date;

  // ─── Context ────────────────────────────────────────────────────────────

  /** The trade being evaluated (absent for TRADE_INITIATION). */
  readonly tradeId?: string;

  readonly buyerId:  string;
  readonly sellerId: string;

  /** Which lifecycle event triggered this evaluation. */
  readonly trigger: RiskCheckTrigger;

  // ─── Decision ───────────────────────────────────────────────────────────

  /** Final decision: ALLOW, FLAG, or BLOCK. */
  readonly decision: RiskDecisionType;

  /** Aggregate numeric score (0–100). */
  readonly score: number;

  /** Derived risk level from the score. */
  readonly level: RiskLevel;

  /** Primary reason (from the highest-impact rule). */
  readonly reason?: string;

  /** The ruleId of the highest-impact rule. */
  readonly primaryRuleId?: string;

  // ─── Rule detail ────────────────────────────────────────────────────────

  /** Every rule that was evaluated, with outcome and contribution. */
  readonly rulesFired: readonly RiskRuleFiredEntry[];

  /** Count of rules that produced non-SKIP outcomes. */
  readonly activeRuleCount: number;

  /** Whether any rule produced a BLOCK outcome. */
  readonly hasBlock: boolean;

  // ─── Groups (optional) ──────────────────────────────────────────────────

  /** Group-level summaries (present when evaluated via GroupedRiskScoringService). */
  readonly groups?: readonly {
    readonly groupId:     string;
    readonly displayName: string;
    readonly evaluated:   boolean;
    readonly weight:      number;
    readonly flags:       number;
    readonly blocks:      number;
  }[];
}

// ─── Factory ────────────────────────────────────────────────────────────────

/**
 * Build a RiskDecisionLog from scoring results and request context.
 *
 * This factory derives the decision (ALLOW/FLAG/BLOCK) from the
 * contributions rather than requiring it as input, ensuring consistency.
 */
export function createRiskDecisionLog(params: {
  correlationId:  string;
  tradeId?:       string;
  buyerId:        string;
  sellerId:       string;
  trigger:        RiskCheckTrigger;
  score:          number;
  level:          RiskLevel;
  contributions:  readonly RiskScoreContribution[];
  groups?:        readonly {
    groupId:     string;
    displayName: string;
    evaluated:   boolean;
    weight:      number;
    flags:       number;
    blocks:      number;
  }[];
}): RiskDecisionLog {
  const hasBlock = params.contributions.some((c) => c.outcome === 'BLOCK');

  // Derive decision from contributions.
  let decision: RiskDecisionType;
  if (hasBlock) {
    decision = RiskDecisionType.BLOCK;
  } else if (params.contributions.some((c) => c.outcome === 'FLAG')) {
    decision = RiskDecisionType.FLAG;
  } else {
    decision = RiskDecisionType.ALLOW;
  }

  // Find the highest-impact rule for primary reason.
  const activeContribs = params.contributions
    .filter((c) => c.outcome === 'FLAG' || c.outcome === 'BLOCK')
    .sort((a, b) => b.points - a.points);

  const primary = activeContribs[0];

  // Build rule fired entries.
  const rulesFired: RiskRuleFiredEntry[] = params.contributions.map((c) => {
    const groupId = c.ruleId.includes('/') ? c.ruleId.split('/')[0] : undefined;
    return {
      ruleId:      c.ruleId,
      description: c.description,
      outcome:     c.outcome,
      reason:      c.reason,
      points:      c.points,
      groupId,
    };
  });

  return {
    logId:           uuidv4(),
    correlationId:   params.correlationId,
    decidedAt:       new Date(),
    tradeId:         params.tradeId,
    buyerId:         params.buyerId,
    sellerId:        params.sellerId,
    trigger:         params.trigger,
    decision,
    score:           params.score,
    level:           params.level,
    reason:          primary?.reason,
    primaryRuleId:   primary?.ruleId,
    rulesFired,
    activeRuleCount: activeContribs.length,
    hasBlock,
    groups:          params.groups,
  };
}
