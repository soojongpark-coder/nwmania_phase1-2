import {
  ILegacySystemConnector,
  LegacyTradeRecord,
  LegacyPaymentRecord,
  LegacyWalletRecord,
} from './ILegacySystemConnector';

/**
 * StubLegacySystemConnector — in-memory stub for testing.
 * Pre-populate with seed data before running checks.
 */
export class StubLegacySystemConnector implements ILegacySystemConnector {
  readonly trades:   Map<string, LegacyTradeRecord>   = new Map();
  readonly payments: Map<string, LegacyPaymentRecord> = new Map(); // keyed by tradeId
  readonly wallets:  Map<string, LegacyWalletRecord>  = new Map(); // keyed by userId

  async fetchTrade(tradeId: string): Promise<LegacyTradeRecord | null> {
    return this.trades.get(tradeId) ?? null;
  }

  async fetchPaymentByTradeId(tradeId: string): Promise<LegacyPaymentRecord | null> {
    return this.payments.get(tradeId) ?? null;
  }

  async fetchWalletByUserId(userId: string): Promise<LegacyWalletRecord | null> {
    return this.wallets.get(userId) ?? null;
  }

  clear(): void {
    this.trades.clear();
    this.payments.clear();
    this.wallets.clear();
  }
}
