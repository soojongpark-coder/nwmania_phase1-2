import { GameCodeRoutingRule } from './GameCodeRoutingRule';
import { RoutingContext }      from '../model/RoutingContext';
import { RoutingTarget }       from '../enums/RoutingTarget.enum';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const NEW_GAMES = new Set(['MAPLE_STORY', 'LOST_ARK', 'LINEAGE_W']);

function makeContext(overrides: Partial<RoutingContext> = {}): RoutingContext {
  return { ...overrides };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('GameCodeRoutingRule', () => {

  // ─── ruleId ────────────────────────────────────────────────────────────────

  describe('ruleId', () => {
    it('has the stable ruleId "game-code-routing"', () => {
      expect(new GameCodeRoutingRule(new Set()).ruleId).toBe('game-code-routing');
    });

    it('exposes a non-empty description', () => {
      expect(new GameCodeRoutingRule(new Set()).description).toBeTruthy();
    });
  });

  // ─── SKIP ──────────────────────────────────────────────────────────────────

  describe('SKIP — no opinion', () => {
    it('returns SKIP when gameCode is absent', () => {
      expect(new GameCodeRoutingRule(NEW_GAMES).evaluate(makeContext()).type).toBe('SKIP');
    });

    it('returns SKIP when gameCode is not in the match set', () => {
      const result = new GameCodeRoutingRule(NEW_GAMES).evaluate(
        makeContext({ gameCode: 'UNKNOWN_GAME' }),
      );
      expect(result.type).toBe('SKIP');
    });

    it('returns SKIP when the match set is empty', () => {
      const result = new GameCodeRoutingRule(new Set()).evaluate(
        makeContext({ gameCode: 'MAPLE_STORY' }),
      );
      expect(result.type).toBe('SKIP');
    });

    it('is case-sensitive — mismatched casing returns SKIP', () => {
      const result = new GameCodeRoutingRule(NEW_GAMES).evaluate(
        makeContext({ gameCode: 'maple_story' }),
      );
      expect(result.type).toBe('SKIP');
    });

    it('returns SKIP for partial match (substring is not a match)', () => {
      const result = new GameCodeRoutingRule(NEW_GAMES).evaluate(
        makeContext({ gameCode: 'MAPLE' }),
      );
      expect(result.type).toBe('SKIP');
    });
  });

  // ─── ROUTE_TO ──────────────────────────────────────────────────────────────

  describe('ROUTE_TO — decisive routing', () => {
    it('returns ROUTE_TO when gameCode is in the match set', () => {
      const result = new GameCodeRoutingRule(NEW_GAMES).evaluate(
        makeContext({ gameCode: 'MAPLE_STORY' }),
      );
      expect(result.type).toBe('ROUTE_TO');
    });

    it('defaults to NEW_PLATFORM target when none specified', () => {
      const result = new GameCodeRoutingRule(NEW_GAMES).evaluate(
        makeContext({ gameCode: 'MAPLE_STORY' }),
      );
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.target).toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('routes to LEGACY_PLATFORM when configured with that target', () => {
      const rule   = new GameCodeRoutingRule(new Set(['MIR']), RoutingTarget.LEGACY_PLATFORM);
      const result = rule.evaluate(makeContext({ gameCode: 'MIR' }));
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('reason contains the matched game code', () => {
      const result = new GameCodeRoutingRule(NEW_GAMES).evaluate(
        makeContext({ gameCode: 'LOST_ARK' }),
      );
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.reason).toContain('LOST_ARK');
    });

    it('reason contains the routing target', () => {
      const result = new GameCodeRoutingRule(NEW_GAMES).evaluate(
        makeContext({ gameCode: 'LINEAGE_W' }),
      );
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.reason).toContain(RoutingTarget.NEW_PLATFORM);
    });

    it('matches every game code in the configured set', () => {
      const rule = new GameCodeRoutingRule(NEW_GAMES);
      for (const code of ['MAPLE_STORY', 'LOST_ARK', 'LINEAGE_W']) {
        expect(rule.evaluate(makeContext({ gameCode: code })).type).toBe('ROUTE_TO');
      }
    });

    it('ignores other context fields — only gameCode is checked', () => {
      const rule   = new GameCodeRoutingRule(NEW_GAMES);
      const result = rule.evaluate(
        makeContext({ gameCode: 'MAPLE_STORY', productType: 'ACCOUNT', environment: 'production' }),
      );
      expect(result.type).toBe('ROUTE_TO');
    });
  });

  // ─── Pure function ─────────────────────────────────────────────────────────

  describe('pure function', () => {
    it('returns identical results on repeated calls', () => {
      const rule = new GameCodeRoutingRule(NEW_GAMES);
      const ctx  = makeContext({ gameCode: 'MAPLE_STORY' });
      expect(rule.evaluate(ctx)).toEqual(rule.evaluate(ctx));
    });

    it('does not mutate the context', () => {
      const rule = new GameCodeRoutingRule(NEW_GAMES);
      const ctx  = makeContext({ gameCode: 'MAPLE_STORY' });
      rule.evaluate(ctx);
      expect(ctx.gameCode).toBe('MAPLE_STORY');
    });
  });
});
