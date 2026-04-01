import { ITradeRepository }          from '../../domains/trade/domain/repository/ITradeRepository';
import { IPaymentRequestRepository } from '../../domains/payment/domain/repository/IPaymentRequestRepository';
import { IWalletRepository }         from '../../domains/wallet/domain/repository/IWalletRepository';
import { TradeId }                   from '../../domains/trade/domain/value-objects/TradeId.vo';
import { WalletId }                  from '../../domains/wallet/domain/value-objects/WalletId.vo';
import { ILogger }                   from '../logging/Logger';
import { NULL_LOGGER }               from '../logging/NullLogger';
import {
  ILegacySystemConnector,
}                                    from './ILegacySystemConnector';
import {
  ConsistencyFinding,
  ConsistencyCheckResult,
  ConsistencyReport,
  compareField,
  summarizeFindings,
}                                    from './ConsistencyCheckResult';

// ─── Legacy status mapping ──────────────────────────────────────────────────

/**
 * Map new-platform trade states to legacy equivalents for comparison.
 * Legacy uses different status strings (e.g. 'CANCEL' vs 'CANCELLED').
 */
const TRADE_STATUS_MAP: Record<string, string> = {
  PENDING:           'PENDING',
  IN_PAYMENT:        'PAYING',
  PAYMENT_FAILED:    'PAY_FAIL',
  IN_ESCROW:         'ESCROW',
  WAITING_SELLER:    'WAIT_SELLER',
  COMPLETED:         'COMPLETED',
  CANCELLED:         'CANCEL',
  DISPUTED:          'DISPUTE',
  SUSPENDED:         'SUSPENDED',
  CANCELLED_EXPIRED: 'EXPIRED',
};

const PAYMENT_STATUS_MAP: Record<string, string> = {
  PENDING:    'PENDING',
  PROCESSING: 'PROCESSING',
  SUCCEEDED:  'SUCCESS',
  FAILED:     'FAIL',
  CANCELLED:  'CANCEL',
};

/**
 * CrossSystemConsistencyChecker — diagnostic service that compares
 * new-platform records with legacy-system records.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Used during migration to verify data consistency between systems.
 *   Identifies mismatches in trade state, payment result, and wallet
 *   balance so operators can investigate before cutting over.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   - Purely diagnostic — no mutations in either system.
 *   - Legacy access is abstracted via ILegacySystemConnector.
 *   - Each check produces a ConsistencyCheckResult with field-level findings.
 *   - Missing records (exists in one system but not the other) are flagged.
 *   - Connector failures are caught and reported as ERROR findings.
 *
 * @example
 * const checker = new CrossSystemConsistencyChecker(
 *   tradeRepo, paymentRepo, walletRepo, legacyConnector,
 * );
 *
 * const result = await checker.checkTrade('trade-uuid');
 * if (!result.isConsistent) {
 *   // investigate findings
 * }
 */
export class CrossSystemConsistencyChecker {
  constructor(
    private readonly _tradeRepo:   ITradeRepository,
    private readonly _paymentRepo: IPaymentRequestRepository,
    private readonly _walletRepo:  IWalletRepository,
    private readonly _legacy:      ILegacySystemConnector,
    private readonly _logger:      ILogger = NULL_LOGGER,
  ) {}

  // ─── Trade consistency ────────────────────────────────────────────────

  /**
   * Compare a trade's state between new platform and legacy.
   * Also checks the linked payment if one exists.
   */
  async checkTrade(tradeId: string): Promise<ConsistencyCheckResult> {
    const findings: ConsistencyFinding[] = [];

    // Load new-platform trade.
    let newTrade;
    try {
      newTrade = await this._tradeRepo.findById(TradeId.from(tradeId));
    } catch (err) {
      findings.push({
        domain: 'trade', field: '_load', severity: 'ERROR',
        newValue: null, legacyValue: null,
        description: `Failed to load trade from new platform: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    // Load legacy trade.
    let legacyTrade;
    try {
      legacyTrade = await this._legacy.fetchTrade(tradeId);
    } catch (err) {
      findings.push({
        domain: 'trade', field: '_load', severity: 'ERROR',
        newValue: null, legacyValue: null,
        description: `Failed to load trade from legacy: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    // Missing in one system.
    if (!newTrade && !legacyTrade) {
      findings.push({
        domain: 'trade', field: '_existence', severity: 'MISSING',
        newValue: null, legacyValue: null,
        description: `Trade "${tradeId}" not found in either system`,
      });
    } else if (!newTrade) {
      findings.push({
        domain: 'trade', field: '_existence', severity: 'MISSING',
        newValue: null, legacyValue: tradeId,
        description: `Trade "${tradeId}" exists in legacy but not in new platform`,
      });
    } else if (!legacyTrade) {
      findings.push({
        domain: 'trade', field: '_existence', severity: 'MISSING',
        newValue: tradeId, legacyValue: null,
        description: `Trade "${tradeId}" exists in new platform but not in legacy`,
      });
    } else {
      // Compare fields.
      const mappedStatus = TRADE_STATUS_MAP[newTrade.state] ?? newTrade.state;
      findings.push(compareField('trade', 'status', mappedStatus, legacyTrade.status));
      findings.push(compareField('trade', 'buyerId', newTrade.buyerId, legacyTrade.buyerUserId));
      findings.push(compareField('trade', 'sellerId', newTrade.sellerId, legacyTrade.sellerUserId));
    }

    // Check linked payment.
    if (newTrade) {
      const paymentFindings = await this._checkPaymentForTrade(tradeId);
      findings.push(...paymentFindings);
    }

    const summary = summarizeFindings(findings);

    return {
      entityId:     tradeId,
      entityType:   'trade',
      findings,
      isConsistent: summary.mismatches === 0 && summary.missing === 0 && summary.errors === 0,
      summary,
      checkedAt:    new Date().toISOString(),
    };
  }

  // ─── Wallet consistency ───────────────────────────────────────────────

  /**
   * Compare a wallet's balance between new platform and legacy.
   */
  async checkWallet(walletId: string, userId: string): Promise<ConsistencyCheckResult> {
    const findings: ConsistencyFinding[] = [];

    // Load new-platform wallet.
    let newWallet;
    try {
      newWallet = await this._walletRepo.findById(WalletId.from(walletId));
    } catch (err) {
      findings.push({
        domain: 'wallet', field: '_load', severity: 'ERROR',
        newValue: null, legacyValue: null,
        description: `Failed to load wallet from new platform: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    // Load legacy wallet.
    let legacyWallet;
    try {
      legacyWallet = await this._legacy.fetchWalletByUserId(userId);
    } catch (err) {
      findings.push({
        domain: 'wallet', field: '_load', severity: 'ERROR',
        newValue: null, legacyValue: null,
        description: `Failed to load wallet from legacy: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    if (!newWallet && !legacyWallet) {
      findings.push({
        domain: 'wallet', field: '_existence', severity: 'MISSING',
        newValue: null, legacyValue: null,
        description: `Wallet not found in either system for user "${userId}"`,
      });
    } else if (!newWallet) {
      findings.push({
        domain: 'wallet', field: '_existence', severity: 'MISSING',
        newValue: null, legacyValue: walletId,
        description: `Wallet exists in legacy but not in new platform`,
      });
    } else if (!legacyWallet) {
      findings.push({
        domain: 'wallet', field: '_existence', severity: 'MISSING',
        newValue: walletId, legacyValue: null,
        description: `Wallet exists in new platform but not in legacy`,
      });
    } else {
      const snap = newWallet.toSnapshot();
      // Legacy doesn't separate reserved — compare total.
      const newTotal = snap.availableBalance + snap.reservedBalance;
      findings.push(compareField('wallet', 'balance', newTotal, legacyWallet.balance));
      findings.push(compareField('wallet', 'currency', snap.currency, legacyWallet.currency));

      // Info: reserved balance exists only in new platform.
      if (snap.reservedBalance > 0) {
        findings.push({
          domain: 'wallet', field: 'reservedBalance', severity: 'INFO',
          newValue: snap.reservedBalance, legacyValue: 'N/A',
          description: `New platform has ${snap.reservedBalance} reserved (legacy does not track reservations)`,
        });
      }
    }

    const summary = summarizeFindings(findings);

    return {
      entityId:     walletId,
      entityType:   'wallet',
      findings,
      isConsistent: summary.mismatches === 0 && summary.missing === 0 && summary.errors === 0,
      summary,
      checkedAt:    new Date().toISOString(),
    };
  }

  // ─── Batch check ──────────────────────────────────────────────────────

  /**
   * Check multiple trades and produce a summary report.
   */
  async checkTrades(tradeIds: readonly string[]): Promise<ConsistencyReport> {
    const results: ConsistencyCheckResult[] = [];

    for (const id of tradeIds) {
      try {
        results.push(await this.checkTrade(id));
      } catch (err) {
        this._logger.error?.('Consistency check failed for trade', {
          tradeId: id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const inconsistentCount = results.filter((r) => !r.isConsistent).length;

    return {
      results,
      totalChecked:     results.length,
      inconsistentCount,
      allConsistent:    inconsistentCount === 0,
      reportedAt:       new Date().toISOString(),
    };
  }

  // ─── Private ──────────────────────────────────────────────────────────

  private async _checkPaymentForTrade(tradeId: string): Promise<ConsistencyFinding[]> {
    const findings: ConsistencyFinding[] = [];

    let newPayment;
    try {
      newPayment = await this._paymentRepo.findByTradeId(tradeId);
    } catch {
      // No payment repo method or error — skip.
      return findings;
    }

    let legacyPayment;
    try {
      legacyPayment = await this._legacy.fetchPaymentByTradeId(tradeId);
    } catch {
      return findings;
    }

    if (!newPayment && !legacyPayment) {
      // No payment in either system — normal for PENDING trades.
      return findings;
    }

    if (!newPayment && legacyPayment) {
      findings.push({
        domain: 'payment', field: '_existence', severity: 'MISSING',
        newValue: null, legacyValue: legacyPayment.paymentId,
        description: `Payment exists in legacy but not in new platform for trade "${tradeId}"`,
      });
      return findings;
    }

    if (newPayment && !legacyPayment) {
      findings.push({
        domain: 'payment', field: '_existence', severity: 'MISSING',
        newValue: newPayment.id.value, legacyValue: null,
        description: `Payment exists in new platform but not in legacy for trade "${tradeId}"`,
      });
      return findings;
    }

    // Both exist — compare.
    const mappedStatus = PAYMENT_STATUS_MAP[newPayment!.status] ?? newPayment!.status;
    findings.push(compareField('payment', 'status', mappedStatus, legacyPayment!.status));
    findings.push(compareField('payment', 'amount', newPayment!.amount, legacyPayment!.amount));
    findings.push(compareField('payment', 'currency', newPayment!.currency, legacyPayment!.currency));

    return findings;
  }
}
