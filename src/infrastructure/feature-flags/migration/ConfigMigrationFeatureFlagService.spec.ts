import { ConfigMigrationFeatureFlagService } from './ConfigMigrationFeatureFlagService';
import { MigrationFlagContext }               from './MigrationFlagContext';
import { MigrationFeatureFlagConfig }         from './MigrationFeatureFlagConfig';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeContext(overrides: Partial<MigrationFlagContext> = {}): MigrationFlagContext {
  return { correlationId: 'corr-test', ...overrides };
}

function makeService(config: MigrationFeatureFlagConfig = {}): ConfigMigrationFeatureFlagService {
  return new ConfigMigrationFeatureFlagService(config);
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('ConfigMigrationFeatureFlagService', () => {

  // ─── Empty / safe-default config ──────────────────────────────────────────

  describe('empty config', () => {
    it('disables new flow for all requests when config is empty', () => {
      expect(makeService().isNewFlowEnabled(makeContext()).enabled).toBe(false);
    });

    it('disables new flow even when all context fields are populated', () => {
      const ctx = makeContext({
        gameCode:    'MAPLE_STORY',
        sellerId:    'seller-001',
        productType: 'ITEM',
        environment: 'production',
      });
      expect(makeService().isNewFlowEnabled(ctx).enabled).toBe(false);
    });

    it('reason is always a non-empty string', () => {
      expect(makeService().isNewFlowEnabled(makeContext()).reason.length).toBeGreaterThan(0);
    });

    it('matchedDimension is absent when disabled', () => {
      expect(makeService().isNewFlowEnabled(makeContext()).matchedDimension).toBeUndefined();
    });

    it('no-argument constructor is valid — equivalent to empty config', () => {
      const service = new ConfigMigrationFeatureFlagService();
      expect(service.isNewFlowEnabled(makeContext()).enabled).toBe(false);
    });
  });

  // ─── globallyEnabled ──────────────────────────────────────────────────────

  describe('globallyEnabled', () => {
    const service = makeService({ globallyEnabled: true });

    it('enables new flow for any context when globally enabled', () => {
      expect(service.isNewFlowEnabled(makeContext()).enabled).toBe(true);
    });

    it('enables new flow even when context is empty', () => {
      expect(service.isNewFlowEnabled({}).enabled).toBe(true);
    });

    it('matchedDimension is GLOBAL', () => {
      expect(service.isNewFlowEnabled(makeContext()).matchedDimension).toBe('GLOBAL');
    });

    it('reason is non-empty', () => {
      expect(service.isNewFlowEnabled(makeContext()).reason.length).toBeGreaterThan(0);
    });

    it('globallyEnabled: false is equivalent to no global override', () => {
      const s = makeService({ globallyEnabled: false });
      expect(s.isNewFlowEnabled(makeContext({ gameCode: 'MAPLE_STORY' })).enabled).toBe(false);
    });

    it('globallyEnabled overrides ALL mode — no dimensional check needed', () => {
      const s = makeService({ globallyEnabled: true, matchMode: 'ALL' });
      // No dimensional rules configured and no context — should still be enabled.
      expect(s.isNewFlowEnabled({}).enabled).toBe(true);
    });
  });

  // ─── enabledGameCodes (ANY mode) ──────────────────────────────────────────

  describe('enabledGameCodes', () => {
    const service = makeService({ enabledGameCodes: ['MAPLE_STORY', 'LOST_ARK'] });

    it('enables new flow when gameCode is in the allowlist', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ gameCode: 'MAPLE_STORY' })).enabled,
      ).toBe(true);
    });

    it('enables new flow for all listed game codes', () => {
      for (const code of ['MAPLE_STORY', 'LOST_ARK']) {
        expect(
          service.isNewFlowEnabled(makeContext({ gameCode: code })).enabled,
        ).toBe(true);
      }
    });

    it('matchedDimension is GAME_CODE', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ gameCode: 'MAPLE_STORY' })).matchedDimension,
      ).toBe('GAME_CODE');
    });

    it('reason contains the matched game code', () => {
      const { reason } = service.isNewFlowEnabled(makeContext({ gameCode: 'LOST_ARK' }));
      expect(reason).toContain('LOST_ARK');
    });

    it('disables new flow when gameCode is NOT in the allowlist', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ gameCode: 'UNKNOWN_GAME' })).enabled,
      ).toBe(false);
    });

    it('disables new flow when gameCode is absent', () => {
      expect(service.isNewFlowEnabled(makeContext()).enabled).toBe(false);
    });

    it('matching is case-sensitive — wrong casing is disabled', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ gameCode: 'maple_story' })).enabled,
      ).toBe(false);
    });
  });

  // ─── enabledSellerIds (ANY mode) ──────────────────────────────────────────

  describe('enabledSellerIds', () => {
    const service = makeService({ enabledSellerIds: ['seller-vip-001', 'seller-vip-002'] });

    it('enables new flow when sellerId is in the allowlist', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ sellerId: 'seller-vip-001' })).enabled,
      ).toBe(true);
    });

    it('matchedDimension is SELLER_ID', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ sellerId: 'seller-vip-001' })).matchedDimension,
      ).toBe('SELLER_ID');
    });

    it('reason contains the matched seller ID', () => {
      const { reason } = service.isNewFlowEnabled(makeContext({ sellerId: 'seller-vip-002' }));
      expect(reason).toContain('seller-vip-002');
    });

    it('disables new flow when sellerId is NOT in the allowlist', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ sellerId: 'unknown-seller' })).enabled,
      ).toBe(false);
    });

    it('disables new flow when sellerId is absent', () => {
      expect(service.isNewFlowEnabled(makeContext()).enabled).toBe(false);
    });
  });

  // ─── enabledProductTypes (ANY mode) ───────────────────────────────────────

  describe('enabledProductTypes', () => {
    const service = makeService({ enabledProductTypes: ['ITEM', 'GOLD'] });

    it('enables new flow when productType is in the allowlist', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ productType: 'ITEM' })).enabled,
      ).toBe(true);
    });

    it('matchedDimension is PRODUCT_TYPE', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ productType: 'GOLD' })).matchedDimension,
      ).toBe('PRODUCT_TYPE');
    });

    it('reason contains the matched product type', () => {
      const { reason } = service.isNewFlowEnabled(makeContext({ productType: 'ITEM' }));
      expect(reason).toContain('ITEM');
    });

    it('disables new flow when productType is NOT in the allowlist', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ productType: 'ACCOUNT' })).enabled,
      ).toBe(false);
    });

    it('disables new flow when productType is absent', () => {
      expect(service.isNewFlowEnabled(makeContext()).enabled).toBe(false);
    });
  });

  // ─── enabledEnvironments (ANY mode) ───────────────────────────────────────

  describe('enabledEnvironments', () => {
    const service = makeService({ enabledEnvironments: ['test', 'development'] });

    it('enables new flow when environment is in the allowlist', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ environment: 'test' })).enabled,
      ).toBe(true);
    });

    it('matchedDimension is ENVIRONMENT', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ environment: 'development' })).matchedDimension,
      ).toBe('ENVIRONMENT');
    });

    it('reason contains the matched environment', () => {
      const { reason } = service.isNewFlowEnabled(makeContext({ environment: 'test' }));
      expect(reason).toContain('test');
    });

    it('disables new flow when environment is NOT in the allowlist', () => {
      expect(
        service.isNewFlowEnabled(makeContext({ environment: 'production' })).enabled,
      ).toBe(false);
    });

    it('disables new flow when environment is absent', () => {
      expect(service.isNewFlowEnabled(makeContext()).enabled).toBe(false);
    });
  });

  // ─── ANY mode — priority ordering ─────────────────────────────────────────

  describe('ANY mode — first matching dimension wins', () => {
    it('GAME_CODE match takes priority over SELLER_ID', () => {
      const service = makeService({
        enabledGameCodes: ['MAPLE_STORY'],
        enabledSellerIds: ['seller-001'],
      });
      const decision = service.isNewFlowEnabled(
        makeContext({ gameCode: 'MAPLE_STORY', sellerId: 'seller-001' }),
      );
      expect(decision.matchedDimension).toBe('GAME_CODE');
    });

    it('SELLER_ID match takes priority over PRODUCT_TYPE when GAME_CODE misses', () => {
      const service = makeService({
        enabledGameCodes:    ['MAPLE_STORY'],
        enabledSellerIds:    ['seller-001'],
        enabledProductTypes: ['ITEM'],
      });
      const decision = service.isNewFlowEnabled(
        makeContext({ gameCode: 'UNKNOWN', sellerId: 'seller-001', productType: 'ITEM' }),
      );
      expect(decision.matchedDimension).toBe('SELLER_ID');
    });

    it('PRODUCT_TYPE match takes priority over ENVIRONMENT when others miss', () => {
      const service = makeService({
        enabledProductTypes: ['GOLD'],
        enabledEnvironments: ['test'],
      });
      const decision = service.isNewFlowEnabled(
        makeContext({ productType: 'GOLD', environment: 'test' }),
      );
      expect(decision.matchedDimension).toBe('PRODUCT_TYPE');
    });

    it('falls through to ENVIRONMENT when all earlier dimensions miss', () => {
      const service = makeService({
        enabledGameCodes:    ['MAPLE_STORY'],
        enabledSellerIds:    ['seller-001'],
        enabledProductTypes: ['ITEM'],
        enabledEnvironments: ['test'],
      });
      const decision = service.isNewFlowEnabled(
        makeContext({
          gameCode:    'UNKNOWN',
          sellerId:    'unknown-seller',
          productType: 'ACCOUNT',
          environment: 'test',
        }),
      );
      expect(decision.enabled).toBe(true);
      expect(decision.matchedDimension).toBe('ENVIRONMENT');
    });

    it('enabled when gameCode matches but other dimensions do not', () => {
      const service = makeService({
        enabledGameCodes: ['MAPLE_STORY'],
        enabledSellerIds: ['seller-001'],
      });
      const decision = service.isNewFlowEnabled(
        makeContext({ gameCode: 'MAPLE_STORY', sellerId: 'unknown-seller' }),
      );
      expect(decision.enabled).toBe(true);
    });

    it('disabled when multiple dimensions are provided but none match', () => {
      const service = makeService({
        enabledGameCodes:    ['MAPLE_STORY'],
        enabledSellerIds:    ['seller-001'],
        enabledProductTypes: ['ITEM'],
        enabledEnvironments: ['test'],
      });
      const decision = service.isNewFlowEnabled(
        makeContext({
          gameCode:    'UNKNOWN',
          sellerId:    'unknown-seller',
          productType: 'ACCOUNT',
          environment: 'production',
        }),
      );
      expect(decision.enabled).toBe(false);
    });
  });

  // ─── ALL mode (AND logic) ──────────────────────────────────────────────────

  describe('ALL mode', () => {
    it('enables new flow when all configured dimensions match', () => {
      const service = makeService({
        matchMode:        'ALL',
        enabledGameCodes: ['MAPLE_STORY'],
        enabledSellerIds: ['seller-001'],
      });
      const decision = service.isNewFlowEnabled(
        makeContext({ gameCode: 'MAPLE_STORY', sellerId: 'seller-001' }),
      );
      expect(decision.enabled).toBe(true);
    });

    it('matchedDimension is the first configured dimension when all pass', () => {
      const service = makeService({
        matchMode:        'ALL',
        enabledGameCodes: ['MAPLE_STORY'],
        enabledSellerIds: ['seller-001'],
      });
      const decision = service.isNewFlowEnabled(
        makeContext({ gameCode: 'MAPLE_STORY', sellerId: 'seller-001' }),
      );
      expect(decision.matchedDimension).toBe('GAME_CODE');
    });

    it('disables when one configured dimension does not match', () => {
      const service = makeService({
        matchMode:        'ALL',
        enabledGameCodes: ['MAPLE_STORY'],
        enabledSellerIds: ['seller-001'],
      });
      const decision = service.isNewFlowEnabled(
        makeContext({ gameCode: 'MAPLE_STORY', sellerId: 'seller-002' }),
      );
      expect(decision.enabled).toBe(false);
    });

    it('disables when gameCode matches but sellerId does not', () => {
      const service = makeService({
        matchMode:        'ALL',
        enabledGameCodes: ['MAPLE_STORY'],
        enabledSellerIds: ['seller-001'],
      });
      expect(
        service.isNewFlowEnabled(
          makeContext({ gameCode: 'MAPLE_STORY', sellerId: 'seller-999' }),
        ).enabled,
      ).toBe(false);
    });

    it('disables when a required context field is absent', () => {
      const service = makeService({
        matchMode:        'ALL',
        enabledGameCodes: ['MAPLE_STORY'],
        enabledSellerIds: ['seller-001'],
      });
      // sellerId is configured but absent from context.
      const decision = service.isNewFlowEnabled(
        makeContext({ gameCode: 'MAPLE_STORY' }),
      );
      expect(decision.enabled).toBe(false);
      expect(decision.reason).toContain('SELLER_ID');
    });

    it('disables when no dimensional rules are configured', () => {
      const service = makeService({ matchMode: 'ALL' });
      expect(service.isNewFlowEnabled(makeContext({ gameCode: 'MAPLE_STORY' })).enabled)
        .toBe(false);
    });

    it('reason explains which dimension failed', () => {
      const service = makeService({
        matchMode:        'ALL',
        enabledGameCodes: ['MAPLE_STORY'],
      });
      const { reason } = service.isNewFlowEnabled(
        makeContext({ gameCode: 'LOST_ARK' }),
      );
      expect(reason).toContain('GAME_CODE');
      expect(reason).toContain('LOST_ARK');
    });

    it('works with all four dimensions — all must match', () => {
      const service = makeService({
        matchMode:           'ALL',
        enabledGameCodes:    ['MAPLE_STORY'],
        enabledSellerIds:    ['seller-001'],
        enabledProductTypes: ['ITEM'],
        enabledEnvironments: ['production'],
      });
      const allMatch = makeContext({
        gameCode:    'MAPLE_STORY',
        sellerId:    'seller-001',
        productType: 'ITEM',
        environment: 'production',
      });
      expect(service.isNewFlowEnabled(allMatch).enabled).toBe(true);
    });

    it('ALL mode with single dimension behaves like a stricter ANY', () => {
      const service = makeService({
        matchMode:        'ALL',
        enabledGameCodes: ['MAPLE_STORY'],
      });
      expect(
        service.isNewFlowEnabled(makeContext({ gameCode: 'MAPLE_STORY' })).enabled,
      ).toBe(true);
      expect(
        service.isNewFlowEnabled(makeContext({ gameCode: 'OTHER' })).enabled,
      ).toBe(false);
    });
  });

  // ─── Decision reason quality ───────────────────────────────────────────────

  describe('reason field', () => {
    it('enabled decision always has a non-empty reason', () => {
      const service = makeService({ enabledGameCodes: ['MAPLE_STORY'] });
      const { reason } = service.isNewFlowEnabled(makeContext({ gameCode: 'MAPLE_STORY' }));
      expect(reason.length).toBeGreaterThan(0);
    });

    it('disabled decision always has a non-empty reason', () => {
      const { reason } = makeService().isNewFlowEnabled(makeContext());
      expect(reason.length).toBeGreaterThan(0);
    });
  });

  // ─── Pure function ─────────────────────────────────────────────────────────

  describe('pure function', () => {
    it('returns identical decisions on repeated calls with the same context', () => {
      const service = makeService({ enabledGameCodes: ['MAPLE_STORY'] });
      const ctx     = makeContext({ gameCode: 'MAPLE_STORY' });
      expect(service.isNewFlowEnabled(ctx)).toEqual(service.isNewFlowEnabled(ctx));
    });

    it('does not mutate the context', () => {
      const service = makeService({ enabledGameCodes: ['MAPLE_STORY'] });
      const ctx     = makeContext({ gameCode: 'MAPLE_STORY', sellerId: 'seller-001' });
      service.isNewFlowEnabled(ctx);
      expect(ctx.gameCode).toBe('MAPLE_STORY');
      expect(ctx.sellerId).toBe('seller-001');
    });

    it('two service instances with the same config produce the same result', () => {
      const config = { enabledGameCodes: ['MAPLE_STORY'] };
      const s1     = makeService(config);
      const s2     = makeService(config);
      const ctx    = makeContext({ gameCode: 'MAPLE_STORY' });
      expect(s1.isNewFlowEnabled(ctx)).toEqual(s2.isNewFlowEnabled(ctx));
    });
  });

  // ─── Mixed-dimension integration scenarios ────────────────────────────────

  describe('real-world migration scenarios', () => {
    it('pilot seller with low-risk product type (ANY) — enabled by seller', () => {
      const service = makeService({
        enabledSellerIds:    ['seller-pilot-001'],
        enabledProductTypes: ['ITEM'],
      });
      // Pilot seller, but selling an ACCOUNT (not in product type list) → enabled by seller.
      expect(
        service.isNewFlowEnabled(
          makeContext({ sellerId: 'seller-pilot-001', productType: 'ACCOUNT' }),
        ).matchedDimension,
      ).toBe('SELLER_ID');
    });

    it('test environment always enabled regardless of game code', () => {
      const service = makeService({
        enabledGameCodes:    ['MAPLE_STORY'],
        enabledEnvironments: ['test'],
      });
      // Non-migrated game code but test environment → enabled by environment.
      expect(
        service.isNewFlowEnabled(
          makeContext({ gameCode: 'MIR', environment: 'test' }),
        ).enabled,
      ).toBe(true);
    });

    it('production with unlisted game code and seller → disabled (legacy path)', () => {
      const service = makeService({
        enabledGameCodes: ['MAPLE_STORY'],
        enabledSellerIds: ['seller-pilot-001'],
      });
      expect(
        service.isNewFlowEnabled(
          makeContext({
            gameCode:    'LINEAGE',
            sellerId:    'regular-seller',
            environment: 'production',
          }),
        ).enabled,
      ).toBe(false);
    });

    it('globally enabled during full cutover — all sellers and game codes migrate', () => {
      const service = makeService({ globallyEnabled: true });
      const contexts = [
        makeContext({ gameCode: 'MIR', sellerId: 'random-seller' }),
        makeContext({}),
        makeContext({ environment: 'production', productType: 'ACCOUNT' }),
      ];
      for (const ctx of contexts) {
        expect(service.isNewFlowEnabled(ctx).enabled).toBe(true);
      }
    });
  });
});
