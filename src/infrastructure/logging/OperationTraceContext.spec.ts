import {
  toTraceContext,
  formatTraceContext,
  OperationTraceContext,
} from './OperationTraceContext';

describe('OperationTraceContext', () => {
  describe('toTraceContext()', () => {
    it('maps all fields from PilotLogContext shape', () => {
      const ctx = toTraceContext({
        correlationId:     'corr-001',
        tradeId:           'trade-001',
        listingId:         'listing-001',
        accountListingId:  'acct-001',
        paymentRequestId:  'pay-001',
        walletId:          'wal-001',
        reservationId:     'res-001',
        disputeId:         'disp-001',
        riskLogId:         'rlog-001',
        riskDecisionId:    'rdec-001',
      });

      expect(ctx.correlationId).toBe('corr-001');
      expect(ctx.tradeId).toBe('trade-001');
      expect(ctx.listingId).toBe('listing-001');
      expect(ctx.accountListingId).toBe('acct-001');
      expect(ctx.paymentId).toBe('pay-001');
      expect(ctx.walletId).toBe('wal-001');
      expect(ctx.reservationId).toBe('res-001');
      expect(ctx.disputeId).toBe('disp-001');
      expect(ctx.riskLogId).toBe('rlog-001');
      expect(ctx.riskDecisionId).toBe('rdec-001');
    });

    it('handles minimal context (only correlationId)', () => {
      const ctx = toTraceContext({ correlationId: 'corr-002' });

      expect(ctx.correlationId).toBe('corr-002');
      expect(ctx.tradeId).toBeUndefined();
      expect(ctx.paymentId).toBeUndefined();
    });
  });

  describe('formatTraceContext()', () => {
    it('formats full context as space-separated key=value pairs', () => {
      const ctx: OperationTraceContext = {
        correlationId: 'corr-001',
        tradeId:       'trade-001',
        paymentId:     'pay-001',
      };
      const formatted = formatTraceContext(ctx);

      expect(formatted).toContain('corr=corr-001');
      expect(formatted).toContain('trade=trade-001');
      expect(formatted).toContain('payment=pay-001');
    });

    it('omits undefined fields', () => {
      const ctx: OperationTraceContext = {
        correlationId: 'corr-001',
      };
      const formatted = formatTraceContext(ctx);

      expect(formatted).toBe('corr=corr-001');
      expect(formatted).not.toContain('trade=');
      expect(formatted).not.toContain('listing=');
    });

    it('includes all present fields', () => {
      const ctx: OperationTraceContext = {
        correlationId:     'c',
        tradeId:           't',
        listingId:         'l',
        accountListingId:  'a',
        paymentId:         'p',
        walletId:          'w',
        reservationId:     'r',
        disputeId:         'd',
        riskLogId:         'rl',
        riskDecisionId:    'rd',
      };
      const formatted = formatTraceContext(ctx);

      expect(formatted).toContain('corr=c');
      expect(formatted).toContain('trade=t');
      expect(formatted).toContain('listing=l');
      expect(formatted).toContain('account=a');
      expect(formatted).toContain('payment=p');
      expect(formatted).toContain('wallet=w');
      expect(formatted).toContain('reservation=r');
      expect(formatted).toContain('dispute=d');
      expect(formatted).toContain('riskLog=rl');
      expect(formatted).toContain('riskDecision=rd');
    });
  });
});
