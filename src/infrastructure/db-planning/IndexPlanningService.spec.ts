import { IndexPlanningService } from './IndexPlanningService';
import { IndexRecommendation, IndexPlan } from './IndexRecommendation';

describe('IndexPlanningService', () => {
  const service = new IndexPlanningService();

  // ─── Full plan ────────────────────────────────────────────────────────

  describe('generateFullPlan()', () => {
    let plan: IndexPlan;

    beforeAll(() => {
      plan = service.generateFullPlan();
    });

    it('produces recommendations', () => {
      expect(plan.recommendations.length).toBeGreaterThan(0);
    });

    it('covers all expected domains', () => {
      const domains = plan.summary.domains;
      expect(domains).toContain('listing');
      expect(domains).toContain('trade');
      expect(domains).toContain('wallet');
      expect(domains).toContain('dispute');
      expect(domains).toContain('risk');
      expect(domains).toContain('payment');
    });

    it('summary counts match recommendations', () => {
      const { criticalCount, highCount, mediumCount, lowCount, totalRecommendations } = plan.summary;
      expect(criticalCount + highCount + mediumCount + lowCount).toBe(totalRecommendations);
    });

    it('has at least one CRITICAL recommendation', () => {
      expect(plan.summary.criticalCount).toBeGreaterThan(0);
    });

    it('includes ISO timestamp', () => {
      expect(plan.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  // ─── Recommendation structure ─────────────────────────────────────────

  describe('recommendation structure', () => {
    it('every recommendation has required fields', () => {
      const plan = service.generateFullPlan();
      for (const rec of plan.recommendations) {
        expect(rec.domain).toBeTruthy();
        expect(rec.table).toBeTruthy();
        expect(rec.indexName).toBeTruthy();
        expect(rec.columns.length).toBeGreaterThan(0);
        expect(rec.type).toBeTruthy();
        expect(rec.priority).toBeTruthy();
        expect(rec.queryPattern).toBeTruthy();
        expect(rec.rationale).toBeTruthy();
        expect(rec.ddlHint).toBeTruthy();
        expect(rec.estimatedTableSize).toBeTruthy();
      }
    });

    it('index names follow naming convention (idx_ prefix)', () => {
      const plan = service.generateFullPlan();
      for (const rec of plan.recommendations) {
        expect(rec.indexName).toMatch(/^idx_/);
      }
    });

    it('DDL hints are syntactically plausible', () => {
      const plan = service.generateFullPlan();
      for (const rec of plan.recommendations) {
        expect(rec.ddlHint).toMatch(/^CREATE/i);
        expect(rec.ddlHint).toContain(rec.table);
      }
    });
  });

  // ─── Listing domain ───────────────────────────────────────────────────

  describe('listingIndexes()', () => {
    it('recommends seller_id index as CRITICAL', () => {
      const recs = service.listingIndexes();
      const sellerIdx = recs.find((r) => r.columns.includes('seller_id'));
      expect(sellerIdx).toBeDefined();
      expect(sellerIdx!.priority).toBe('CRITICAL');
    });

    it('recommends game_code + status composite', () => {
      const recs = service.listingIndexes();
      const composite = recs.find((r) => r.columns.includes('game_code') && r.columns.includes('status'));
      expect(composite).toBeDefined();
      expect(composite!.type).toBe('COMPOSITE');
    });
  });

  describe('listingAttributeIndexes()', () => {
    it('recommends listing_id index for attribute lookup', () => {
      const recs = service.listingAttributeIndexes();
      const listingIdIdx = recs.find((r) => r.columns.includes('listing_id'));
      expect(listingIdIdx).toBeDefined();
      expect(listingIdIdx!.priority).toBe('CRITICAL');
    });

    it('recommends key+value composite for attribute search', () => {
      const recs = service.listingAttributeIndexes();
      const kvIdx = recs.find((r) => r.columns.includes('attribute_key') && r.columns.includes('attribute_value'));
      expect(kvIdx).toBeDefined();
    });

    it('recommends numeric range index with partial filter', () => {
      const recs = service.listingAttributeIndexes();
      const numIdx = recs.find((r) => r.columns.includes('numeric_value'));
      expect(numIdx).toBeDefined();
      expect(numIdx!.partialFilter).toBeTruthy();
    });
  });

  // ─── Trade domain ─────────────────────────────────────────────────────

  describe('tradeIndexes()', () => {
    it('recommends buyer_id and seller_id as CRITICAL', () => {
      const recs = service.tradeIndexes();
      expect(recs.find((r) => r.columns.includes('buyer_id'))!.priority).toBe('CRITICAL');
      expect(recs.find((r) => r.columns.includes('seller_id'))!.priority).toBe('CRITICAL');
    });

    it('recommends state + expires_at composite for timeout jobs', () => {
      const recs = service.tradeIndexes();
      const timeoutIdx = recs.find((r) => r.columns.includes('state') && r.columns.includes('expires_at'));
      expect(timeoutIdx).toBeDefined();
      expect(timeoutIdx!.priority).toBe('HIGH');
    });
  });

  // ─── Wallet domain ────────────────────────────────────────────────────

  describe('walletIndexes()', () => {
    it('recommends user_id unique index', () => {
      const recs = service.walletIndexes();
      const userIdx = recs.find((r) => r.columns.includes('user_id'));
      expect(userIdx).toBeDefined();
      expect(userIdx!.type).toBe('UNIQUE');
    });

    it('recommends ledger wallet_id index as CRITICAL', () => {
      const recs = service.walletIndexes();
      const ledgerIdx = recs.find((r) => r.table === 'wallet_ledger' && r.columns.includes('wallet_id'));
      expect(ledgerIdx).toBeDefined();
      expect(ledgerIdx!.priority).toBe('CRITICAL');
    });

    it('recommends expired active reservation partial index', () => {
      const recs = service.walletIndexes();
      const expiredIdx = recs.find((r) => r.indexName.includes('expired_active'));
      expect(expiredIdx).toBeDefined();
      expect(expiredIdx!.partialFilter).toBeTruthy();
    });
  });

  // ─── Dispute domain ───────────────────────────────────────────────────

  describe('disputeIndexes()', () => {
    it('recommends trade_id index as CRITICAL', () => {
      const recs = service.disputeIndexes();
      expect(recs.find((r) => r.columns.includes('trade_id'))!.priority).toBe('CRITICAL');
    });
  });

  // ─── Risk domain ──────────────────────────────────────────────────────

  describe('riskIndexes()', () => {
    it('recommends trade_id and buyer_id indexes', () => {
      const recs = service.riskIndexes();
      expect(recs.find((r) => r.columns.includes('trade_id'))).toBeDefined();
      expect(recs.find((r) => r.columns.includes('buyer_id'))).toBeDefined();
    });
  });

  // ─── Payment domain ───────────────────────────────────────────────────

  describe('paymentIndexes()', () => {
    it('recommends trade_id unique index', () => {
      const recs = service.paymentIndexes();
      const tradeIdx = recs.find((r) => r.columns.includes('trade_id'));
      expect(tradeIdx).toBeDefined();
      expect(tradeIdx!.type).toBe('UNIQUE');
      expect(tradeIdx!.priority).toBe('CRITICAL');
    });

    it('recommends idempotency_key unique index', () => {
      const recs = service.paymentIndexes();
      const idempIdx = recs.find((r) => r.columns.includes('idempotency_key'));
      expect(idempIdx).toBeDefined();
      expect(idempIdx!.type).toBe('UNIQUE');
      expect(idempIdx!.priority).toBe('CRITICAL');
    });
  });

  // ─── No duplicate index names ─────────────────────────────────────────

  describe('uniqueness', () => {
    it('all index names are unique across the full plan', () => {
      const plan  = service.generateFullPlan();
      const names = plan.recommendations.map((r) => r.indexName);
      const unique = new Set(names);
      expect(unique.size).toBe(names.length);
    });
  });
});
