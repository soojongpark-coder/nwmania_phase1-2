import { createStructuredLogEntry } from './StructuredLogEntry';
import { OperationTraceContext }    from './OperationTraceContext';

const TRACE: OperationTraceContext = {
  correlationId: 'corr-001',
  tradeId:       'trade-001',
  paymentId:     'pay-001',
};

describe('StructuredLogEntry', () => {
  describe('createStructuredLogEntry()', () => {
    it('creates a complete log entry', () => {
      const entry = createStructuredLogEntry({
        level:     'INFO',
        operation: 'trade.initiate',
        message:   'Trade created successfully',
        trace:     TRACE,
        outcome:   'SUCCESS',
        durationMs: 42,
      });

      expect(entry.level).toBe('INFO');
      expect(entry.operation).toBe('trade.initiate');
      expect(entry.message).toBe('Trade created successfully');
      expect(entry.trace.correlationId).toBe('corr-001');
      expect(entry.trace.tradeId).toBe('trade-001');
      expect(entry.outcome).toBe('SUCCESS');
      expect(entry.durationMs).toBe(42);
    });

    it('includes ISO timestamp', () => {
      const entry = createStructuredLogEntry({
        level: 'DEBUG', operation: 'test', message: 'test', trace: TRACE,
      });
      expect(entry.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('defaults service, version, env', () => {
      const entry = createStructuredLogEntry({
        level: 'INFO', operation: 'test', message: 'test', trace: TRACE,
      });
      expect(entry.service).toBe('itemmania-backend');
      expect(entry.version).toBe('0.1.0');
      expect(entry.env).toBeTruthy();
    });

    it('allows custom service, version, env', () => {
      const entry = createStructuredLogEntry({
        level: 'INFO', operation: 'test', message: 'test', trace: TRACE,
        service: 'custom', version: '2.0.0', env: 'production',
      });
      expect(entry.service).toBe('custom');
      expect(entry.version).toBe('2.0.0');
      expect(entry.env).toBe('production');
    });

    it('includes step when provided', () => {
      const entry = createStructuredLogEntry({
        level: 'DEBUG', operation: 'trade.initiate', message: 'risk check',
        trace: TRACE, step: 'risk-evaluation',
      });
      expect(entry.step).toBe('risk-evaluation');
    });

    it('includes error details', () => {
      const entry = createStructuredLogEntry({
        level: 'ERROR', operation: 'payment.process', message: 'Payment failed',
        trace: TRACE,
        error: { code: 'GATEWAY_TIMEOUT', message: 'PG did not respond' },
      });
      expect(entry.error!.code).toBe('GATEWAY_TIMEOUT');
      expect(entry.error!.message).toBe('PG did not respond');
    });

    it('includes arbitrary data', () => {
      const entry = createStructuredLogEntry({
        level: 'INFO', operation: 'test', message: 'test', trace: TRACE,
        data: { riskScore: 75, riskLevel: 'HIGH' },
      });
      expect(entry.data!.riskScore).toBe(75);
    });

    it('is fully JSON-serialisable', () => {
      const entry = createStructuredLogEntry({
        level: 'INFO', operation: 'trade.complete', message: 'Done',
        trace: TRACE, outcome: 'SUCCESS', durationMs: 100,
        data: { settlementIntent: 'RELEASE_TO_SELLER' },
      });
      const json = JSON.parse(JSON.stringify(entry));
      expect(json.trace.correlationId).toBe('corr-001');
      expect(json.durationMs).toBe(100);
    });

    it('omits optional fields when not provided', () => {
      const entry = createStructuredLogEntry({
        level: 'DEBUG', operation: 'test', message: 'minimal', trace: TRACE,
      });
      expect(entry.step).toBeUndefined();
      expect(entry.outcome).toBeUndefined();
      expect(entry.error).toBeUndefined();
      expect(entry.data).toBeUndefined();
      expect(entry.durationMs).toBeUndefined();
    });
  });
});
