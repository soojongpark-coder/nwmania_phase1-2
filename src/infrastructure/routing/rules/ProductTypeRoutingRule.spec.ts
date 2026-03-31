import { ProductTypeRoutingRule } from './ProductTypeRoutingRule';
import { RoutingContext }          from '../model/RoutingContext';
import { RoutingTarget }           from '../enums/RoutingTarget.enum';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const NEW_TYPES = new Set(['ITEM', 'GOLD', 'DIAMOND']);

function makeContext(overrides: Partial<RoutingContext> = {}): RoutingContext {
  return { ...overrides };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('ProductTypeRoutingRule', () => {

  // ─── ruleId ────────────────────────────────────────────────────────────────

  describe('ruleId', () => {
    it('has the stable ruleId "product-type-routing"', () => {
      expect(new ProductTypeRoutingRule(new Set()).ruleId).toBe('product-type-routing');
    });

    it('exposes a non-empty description', () => {
      expect(new ProductTypeRoutingRule(new Set()).description).toBeTruthy();
    });
  });

  // ─── SKIP ──────────────────────────────────────────────────────────────────

  describe('SKIP — no opinion', () => {
    it('returns SKIP when productType is absent', () => {
      expect(new ProductTypeRoutingRule(NEW_TYPES).evaluate(makeContext()).type).toBe('SKIP');
    });

    it('returns SKIP when productType is not in the match set', () => {
      const result = new ProductTypeRoutingRule(NEW_TYPES).evaluate(
        makeContext({ productType: 'ACCOUNT' }),
      );
      expect(result.type).toBe('SKIP');
    });

    it('returns SKIP when the match set is empty', () => {
      const result = new ProductTypeRoutingRule(new Set()).evaluate(
        makeContext({ productType: 'ITEM' }),
      );
      expect(result.type).toBe('SKIP');
    });

    it('is case-sensitive — mismatched casing returns SKIP', () => {
      const result = new ProductTypeRoutingRule(NEW_TYPES).evaluate(
        makeContext({ productType: 'item' }),
      );
      expect(result.type).toBe('SKIP');
    });
  });

  // ─── ROUTE_TO ──────────────────────────────────────────────────────────────

  describe('ROUTE_TO — decisive routing', () => {
    it('returns ROUTE_TO when productType is in the match set', () => {
      const result = new ProductTypeRoutingRule(NEW_TYPES).evaluate(
        makeContext({ productType: 'ITEM' }),
      );
      expect(result.type).toBe('ROUTE_TO');
    });

    it('defaults to NEW_PLATFORM target when none specified', () => {
      const result = new ProductTypeRoutingRule(NEW_TYPES).evaluate(
        makeContext({ productType: 'GOLD' }),
      );
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.target).toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('routes to LEGACY_PLATFORM when configured with that target', () => {
      const rule   = new ProductTypeRoutingRule(new Set(['ACCOUNT']), RoutingTarget.LEGACY_PLATFORM);
      const result = rule.evaluate(makeContext({ productType: 'ACCOUNT' }));
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('reason contains the matched product type', () => {
      const result = new ProductTypeRoutingRule(NEW_TYPES).evaluate(
        makeContext({ productType: 'DIAMOND' }),
      );
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.reason).toContain('DIAMOND');
    });

    it('reason contains the routing target', () => {
      const result = new ProductTypeRoutingRule(NEW_TYPES).evaluate(
        makeContext({ productType: 'GOLD' }),
      );
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.reason).toContain(RoutingTarget.NEW_PLATFORM);
    });

    it('matches every product type in the configured set', () => {
      const rule = new ProductTypeRoutingRule(NEW_TYPES);
      for (const type of ['ITEM', 'GOLD', 'DIAMOND']) {
        expect(rule.evaluate(makeContext({ productType: type })).type).toBe('ROUTE_TO');
      }
    });

    it('ignores other context fields — only productType is checked', () => {
      const rule   = new ProductTypeRoutingRule(NEW_TYPES);
      const result = rule.evaluate(
        makeContext({ productType: 'ITEM', gameCode: 'UNKNOWN', environment: 'production' }),
      );
      expect(result.type).toBe('ROUTE_TO');
    });
  });

  // ─── Pure function ─────────────────────────────────────────────────────────

  describe('pure function', () => {
    it('returns identical results on repeated calls', () => {
      const rule = new ProductTypeRoutingRule(NEW_TYPES);
      const ctx  = makeContext({ productType: 'ITEM' });
      expect(rule.evaluate(ctx)).toEqual(rule.evaluate(ctx));
    });

    it('does not mutate the context', () => {
      const rule = new ProductTypeRoutingRule(NEW_TYPES);
      const ctx  = makeContext({ productType: 'GOLD' });
      rule.evaluate(ctx);
      expect(ctx.productType).toBe('GOLD');
    });
  });
});
