/**
 * Correlation ID propagation test — verifies that correlationId from
 * the HTTP request context propagates through the entire operation chain:
 * controller → use case → domain → logging.
 */
import { OperationLogger, PilotLogContext } from './OperationLogger';
import { toTraceContext } from './OperationTraceContext';
import { RequestContext } from '../context/RequestContext';
import { ILogger } from './Logger';

// ─── Capturing logger ───────────────────────────────────────────────────────

interface CapturedLog {
  msg: string;
  context?: Record<string, unknown>;
}

function createCapturingLogger(): { logger: ILogger; captured: CapturedLog[] } {
  const captured: CapturedLog[] = [];

  function makeLogger(parentBindings: Record<string, unknown> = {}): ILogger {
    const logFn = (msg: string, ctx?: Record<string, unknown>) => {
      captured.push({ msg, context: { ...parentBindings, ...ctx } });
    };
    return {
      trace: logFn, debug: logFn, info: logFn,
      warn: logFn, error: logFn, fatal: logFn,
      child: (bindings: Record<string, unknown>) => {
        return makeLogger({ ...parentBindings, ...bindings });
      },
    };
  }

  return { logger: makeLogger(), captured };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('Correlation ID propagation', () => {
  it('correlationId flows from RequestContext through OperationLogger', () => {
    const { logger, captured } = createCapturingLogger();
    const CORR_ID = 'test-correlation-abc-123';

    RequestContext.run(
      {
        requestId:     'req-001',
        correlationId: CORR_ID,
        method:        'POST',
        path:          '/api/v1/buy-requests',
        startedAt:     BigInt(Date.now()),
      },
      () => {
        const extractedCorr = RequestContext.getCorrelationId();
        expect(extractedCorr).toBe(CORR_ID);

        // Create operation logger with the propagated correlationId.
        let log = OperationLogger.create(logger, 'trade.initiate', extractedCorr);
        log.start({ buyerId: 'buyer-001' });

        // Enrich with domain IDs.
        log = log.withTradeId('trade-001');
        log = log.withPaymentId('pay-001');
        log = log.withWalletId('wal-001');
        log.success('trade.initiate: completed', { tradeState: 'IN_PAYMENT' });

        // Verify correlationId appears in captured logs.
        expect(captured.length).toBeGreaterThanOrEqual(2);

        // First log (start) should have correlationId.
        expect(captured[0].context?.correlationId).toBe(CORR_ID);
        expect(captured[0].context?.operation).toBe('trade.initiate');

        // Last log (success) should have all enriched IDs.
        const lastLog = captured[captured.length - 1];
        expect(lastLog.context?.correlationId).toBe(CORR_ID);
        expect(lastLog.context?.tradeId).toBe('trade-001');
        expect(lastLog.context?.paymentRequestId).toBe('pay-001');
        expect(lastLog.context?.walletId).toBe('wal-001');
      },
    );
  });

  it('OperationLogger context is extractable as trace context', () => {
    const { logger } = createCapturingLogger();
    const CORR_ID = 'trace-test-xyz';

    let log = OperationLogger.create(logger, 'payment.process', CORR_ID);
    log = log.withTradeId('trade-T');
    log = log.withPaymentId('pay-P');
    log = log.withWalletId('wal-W');
    log = log.withReservationId('res-R');
    log = log.withDisputeId('disp-D');
    log = log.withRiskLogId('rlog-L');

    const traceCtx = toTraceContext(log.context);

    expect(traceCtx.correlationId).toBe(CORR_ID);
    expect(traceCtx.tradeId).toBe('trade-T');
    expect(traceCtx.paymentId).toBe('pay-P');
    expect(traceCtx.walletId).toBe('wal-W');
    expect(traceCtx.reservationId).toBe('res-R');
    expect(traceCtx.disputeId).toBe('disp-D');
    expect(traceCtx.riskLogId).toBe('rlog-L');
  });

  it('each with*() enrichment preserves previous IDs', () => {
    const { logger } = createCapturingLogger();

    let log = OperationLogger.create(logger, 'test', 'corr-1');
    log = log.withTradeId('t1');
    expect(log.context.tradeId).toBe('t1');

    log = log.withPaymentId('p1');
    expect(log.context.tradeId).toBe('t1');  // preserved
    expect(log.context.paymentRequestId).toBe('p1');

    log = log.withWalletId('w1');
    expect(log.context.tradeId).toBe('t1');  // still preserved
    expect(log.context.paymentRequestId).toBe('p1');  // still preserved
    expect(log.context.walletId).toBe('w1');
  });

  it('correlationId from RequestContext matches what OperationLogger receives', async () => {
    const CORR_ID = 'e2e-correlation-999';

    await RequestContext.run(
      {
        requestId: 'r1', correlationId: CORR_ID,
        method: 'POST', path: '/test', startedAt: BigInt(Date.now()),
      },
      async () => {
        // Simulate how a use case gets correlationId.
        const fromContext = RequestContext.getCorrelationId();
        expect(fromContext).toBe(CORR_ID);

        // Simulate async boundary (use case calling another service).
        const innerCorr = await new Promise<string>((resolve) => {
          setTimeout(() => {
            resolve(RequestContext.getCorrelationId());
          }, 1);
        });

        expect(innerCorr).toBe(CORR_ID); // Preserved across async boundary.
      },
    );
  });
});
