import { RiskScore }             from './RiskScore.vo';
import { RiskLevel }             from '../enums/RiskLevel.enum';
import { RiskScoreContribution } from '../model/RiskScoreContribution';

function flag(ruleId: string, points: number, reason = 'test'): RiskScoreContribution {
  return { ruleId, description: ruleId, points, outcome: 'FLAG', reason };
}

function block(ruleId: string, points: number, reason = 'test'): RiskScoreContribution {
  return { ruleId, description: ruleId, points, outcome: 'BLOCK', reason };
}

function skip(ruleId: string): RiskScoreContribution {
  return { ruleId, description: ruleId, points: 0, outcome: 'SKIP' };
}

function allow(ruleId: string): RiskScoreContribution {
  return { ruleId, description: ruleId, points: 0, outcome: 'ALLOW' };
}

describe('RiskScore', () => {
  // ─── zero() ───────────────────────────────────────────────────────────

  describe('zero()', () => {
    it('has score 0 and level LOW', () => {
      const score = RiskScore.zero();
      expect(score.score).toBe(0);
      expect(score.level).toBe(RiskLevel.LOW);
      expect(score.contributions).toHaveLength(0);
      expect(score.hasBlock).toBe(false);
    });
  });

  // ─── from() — score calculation ───────────────────────────────────────

  describe('from() — score', () => {
    it('sums contribution points', () => {
      const score = RiskScore.from([flag('a', 20), flag('b', 15)]);
      expect(score.score).toBe(35);
    });

    it('clamps to 100', () => {
      const score = RiskScore.from([block('a', 60), block('b', 60)]);
      expect(score.score).toBe(100);
    });

    it('clamps to 0 for negative (should not happen but defensive)', () => {
      // Points should never be negative per design, but clamp anyway.
      const score = RiskScore.from([
        { ruleId: 'x', description: 'x', points: -10, outcome: 'SKIP' as const },
      ]);
      expect(score.score).toBe(0);
    });

    it('ignores SKIP contributions (0 points)', () => {
      const score = RiskScore.from([skip('a'), skip('b'), flag('c', 20)]);
      expect(score.score).toBe(20);
    });
  });

  // ─── from() — level derivation ────────────────────────────────────────

  describe('from() — level', () => {
    it('LOW for score 0–29', () => {
      expect(RiskScore.from([flag('a', 0)]).level).toBe(RiskLevel.LOW);
      expect(RiskScore.from([flag('a', 29)]).level).toBe(RiskLevel.LOW);
    });

    it('MEDIUM for score 30–59', () => {
      expect(RiskScore.from([flag('a', 30)]).level).toBe(RiskLevel.MEDIUM);
      expect(RiskScore.from([flag('a', 59)]).level).toBe(RiskLevel.MEDIUM);
    });

    it('HIGH for score 60–84', () => {
      expect(RiskScore.from([flag('a', 60)]).level).toBe(RiskLevel.HIGH);
      expect(RiskScore.from([flag('a', 84)]).level).toBe(RiskLevel.HIGH);
    });

    it('CRITICAL for score 85–100', () => {
      expect(RiskScore.from([flag('a', 85)]).level).toBe(RiskLevel.CRITICAL);
      expect(RiskScore.from([flag('a', 100)]).level).toBe(RiskLevel.CRITICAL);
    });
  });

  // ─── hasBlock ─────────────────────────────────────────────────────────

  describe('hasBlock', () => {
    it('true when any contribution has BLOCK outcome', () => {
      const score = RiskScore.from([flag('a', 20), block('b', 50)]);
      expect(score.hasBlock).toBe(true);
    });

    it('false when no BLOCK outcomes', () => {
      const score = RiskScore.from([flag('a', 20), skip('b')]);
      expect(score.hasBlock).toBe(false);
    });
  });

  // ─── activeRuleCount ──────────────────────────────────────────────────

  describe('activeRuleCount', () => {
    it('counts non-SKIP contributions', () => {
      const score = RiskScore.from([flag('a', 20), skip('b'), block('c', 50), allow('d')]);
      expect(score.activeRuleCount).toBe(3); // FLAG + BLOCK + ALLOW
    });
  });

  // ─── flagsAndBlocks ───────────────────────────────────────────────────

  describe('flagsAndBlocks', () => {
    it('returns only FLAG and BLOCK contributions', () => {
      const score = RiskScore.from([flag('a', 20), skip('b'), block('c', 50), allow('d')]);
      const fb = score.flagsAndBlocks;
      expect(fb).toHaveLength(2);
      expect(fb[0].ruleId).toBe('a');
      expect(fb[1].ruleId).toBe('c');
    });
  });

  // ─── contributions immutability ───────────────────────────────────────

  describe('immutability', () => {
    it('contributions array is frozen', () => {
      const score = RiskScore.from([flag('a', 20)]);
      expect(() => (score.contributions as any[]).push(flag('b', 10))).toThrow();
    });
  });

  // ─── explain() ────────────────────────────────────────────────────────

  describe('explain()', () => {
    it('includes score, level, and contributions', () => {
      const score = RiskScore.from([
        flag('high-amount', 40, 'Amount exceeds threshold'),
        flag('first-trade', 20, 'First trade'),
      ]);
      const explanation = score.explain();
      expect(explanation).toContain('Score: 60');
      expect(explanation).toContain('HIGH');
      expect(explanation).toContain('high-amount');
      expect(explanation).toContain('Amount exceeds threshold');
      expect(explanation).toContain('[+40]');
      expect(explanation).toContain('[+20]');
    });

    it('shows (no contributions) for zero score', () => {
      expect(RiskScore.zero().explain()).toContain('no contributions');
    });
  });

  // ─── toSnapshot() ────────────────────────────────────────────────────

  describe('toSnapshot()', () => {
    it('produces a serialisable snapshot', () => {
      const score = RiskScore.from([flag('a', 35), block('b', 50)]);
      const snap  = score.toSnapshot();

      expect(snap.score).toBe(85);
      expect(snap.level).toBe(RiskLevel.CRITICAL);
      expect(snap.hasBlock).toBe(true);
      expect(snap.contributions).toHaveLength(2);
    });
  });
});
