import { IDiagnosticCheck, DiagnosticFinding } from '../DiagnosticModels';
import { ITradeRepository }                    from '../../../domains/trade/domain/repository/ITradeRepository';
import { IPaymentRequestRepository }           from '../../../domains/payment/domain/repository/IPaymentRequestRepository';
import { TradeState }                          from '../../../domains/trade/domain/enums/TradeState.enum';

/**
 * Detects trades whose state is inconsistent with their payment status.
 *
 * Examples of inconsistencies:
 *   - Trade is IN_ESCROW but no payment exists
 *   - Trade is COMPLETED but payment is FAILED
 *   - Trade is PENDING but payment is SUCCEEDED
 */
export class TradePaymentConsistencyCheck implements IDiagnosticCheck {
  readonly checkId = 'TRADE_PAYMENT_CONSISTENCY';
  readonly domain  = 'trade+payment';

  constructor(
    private readonly _tradeRepo:   ITradeRepository,
    private readonly _paymentRepo: IPaymentRequestRepository,
  ) {}

  async run(): Promise<DiagnosticFinding> {
    const inconsistent: string[] = [];

    // Check trades in payment-dependent states.
    const escrowTrades = await this._tradeRepo.findByState(TradeState.IN_ESCROW, 100);
    const completedTrades = await this._tradeRepo.findByState(TradeState.COMPLETED, 100);

    // IN_ESCROW trades should have a SUCCEEDED payment.
    for (const trade of escrowTrades) {
      const payment = await this._paymentRepo.findByTradeId(trade.id.value);
      if (!payment) {
        inconsistent.push(trade.id.value);
      } else if (payment.status !== 'SUCCEEDED') {
        inconsistent.push(trade.id.value);
      }
    }

    // COMPLETED trades should have a SUCCEEDED payment.
    for (const trade of completedTrades) {
      const payment = await this._paymentRepo.findByTradeId(trade.id.value);
      if (!payment) {
        inconsistent.push(trade.id.value);
      } else if (payment.status !== 'SUCCEEDED') {
        inconsistent.push(trade.id.value);
      }
    }

    if (inconsistent.length === 0) {
      return {
        checkId: this.checkId, domain: this.domain,
        severity: 'HEALTHY',
        description: 'All checked trades have consistent payment states.',
        affectedCount: 0, sampleEntityIds: [],
        recommendation: 'No action needed.',
      };
    }

    return {
      checkId: this.checkId, domain: this.domain,
      severity: inconsistent.length > 5 ? 'CRITICAL' : 'WARNING',
      description: `${inconsistent.length} trade(s) have inconsistent payment states.`,
      affectedCount: inconsistent.length,
      sampleEntityIds: inconsistent.slice(0, 10),
      recommendation: 'Investigate these trades in the admin panel. Run reconciliation if needed.',
    };
  }
}
