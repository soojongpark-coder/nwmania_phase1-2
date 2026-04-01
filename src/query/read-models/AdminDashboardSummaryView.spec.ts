import { emptyDashboardSummary, AdminDashboardSummaryView } from './AdminDashboardSummaryView';

describe('AdminDashboardSummaryView', () => {
  describe('emptyDashboardSummary()', () => {
    it('returns all-zero stats', () => {
      const summary = emptyDashboardSummary();

      expect(summary.trades.totalTrades).toBe(0);
      expect(summary.trades.activeTrades).toBe(0);
      expect(summary.trades.completedTrades).toBe(0);
      expect(summary.listings.totalListings).toBe(0);
      expect(summary.listings.activeListings).toBe(0);
      expect(summary.disputes.totalDisputes).toBe(0);
      expect(summary.risk.totalEvaluations).toBe(0);
      expect(summary.wallets.totalWallets).toBe(0);
    });

    it('includes ISO timestamp', () => {
      expect(emptyDashboardSummary().computedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('is JSON-serialisable', () => {
      const summary = emptyDashboardSummary();
      const json = JSON.parse(JSON.stringify(summary));
      expect(json.trades.totalTrades).toBe(0);
      expect(json.computedAt).toBeTruthy();
    });

    it('has all domain sections', () => {
      const summary = emptyDashboardSummary();
      expect(summary.trades).toBeDefined();
      expect(summary.listings).toBeDefined();
      expect(summary.disputes).toBeDefined();
      expect(summary.risk).toBeDefined();
      expect(summary.wallets).toBeDefined();
    });
  });
});
