import { Result }                    from '../../../shared/domain/result/Result';
import { NotFoundException }         from '../../../shared/domain/exceptions/ApplicationException';
import { ILogger }                   from '../../../infrastructure/logging/Logger';
import { NULL_LOGGER }               from '../../../infrastructure/logging/NullLogger';

import { WalletId }                  from '../../../domains/wallet/domain/value-objects/WalletId.vo';
import { IWalletRepository }         from '../../../domains/wallet/domain/repository/IWalletRepository';
import { IWalletLedgerRepository }   from '../../../domains/wallet/domain/repository/IWalletLedgerRepository';
import { IWalletReservationRepository } from '../../../domains/wallet/domain/repository/IWalletReservationRepository';
import { ReservationStatus }         from '../../../domains/wallet/domain/enums/ReservationStatus.enum';
import { LedgerEntryType }           from '../../../domains/wallet/domain/enums/LedgerEntryType.enum';

import {
  WalletBalanceAuditDto,
  LedgerEntryAuditDto,
  ReservationAuditDto,
  WalletMismatchFinding,
  WalletAuditReportDto,
}                                    from '../dtos/AdminWalletAuditDtos';

/**
 * AdminWalletAuditService — read-only diagnostic service for wallet inspection.
 *
 * ─── Capabilities ─────────────────────────────────────────────────────────────
 *
 *   inspectBalance          — current balance snapshot
 *   inspectLedger           — full ledger history
 *   inspectReservations     — active + terminal reservation states
 *   runFullAudit            — balance + ledger + reservations + mismatch detection
 *
 * ─── Mismatch detection ──────────────────────────────────────────────────────
 *
 *   The audit service checks for:
 *   1. Reserved balance vs sum of active reservations
 *   2. Last ledger entry's running balance vs current aggregate balance
 *   3. Orphaned active reservations past their expiry
 *   4. Empty ledger on a wallet with non-zero balance
 *
 * ─── No mutations ─────────────────────────────────────────────────────────────
 *
 *   This service never modifies wallet, ledger, or reservation state.
 *   It only reads and reports.
 */
export class AdminWalletAuditService {
  constructor(
    private readonly _walletRepo:      IWalletRepository,
    private readonly _ledgerRepo:      IWalletLedgerRepository,
    private readonly _reservationRepo: IWalletReservationRepository,
    private readonly _logger:          ILogger = NULL_LOGGER,
  ) {}

  // ─── Inspect balance ──────────────────────────────────────────────────

  async inspectBalance(walletId: string): Promise<Result<WalletBalanceAuditDto>> {
    const wallet = await this._walletRepo.findById(WalletId.from(walletId));
    if (!wallet) return Result.fail(new NotFoundException('Wallet', walletId));

    const snap = wallet.toSnapshot();
    return Result.ok({
      walletId:         snap.id,
      userId:           snap.userId,
      currency:         snap.currency,
      status:           snap.status,
      availableBalance: snap.availableBalance,
      reservedBalance:  snap.reservedBalance,
      totalBalance:     snap.availableBalance + snap.reservedBalance,
      updatedAt:        snap.updatedAt.toISOString(),
    });
  }

  // ─── Inspect ledger ───────────────────────────────────────────────────

  async inspectLedger(walletId: string): Promise<Result<{ entries: LedgerEntryAuditDto[]; totalCount: number }>> {
    const wallet = await this._walletRepo.findById(WalletId.from(walletId));
    if (!wallet) return Result.fail(new NotFoundException('Wallet', walletId));

    const entries = await this._ledgerRepo.findByWalletId(WalletId.from(walletId));

    const dtos: LedgerEntryAuditDto[] = entries.map((e) => ({
      id:                    e.id,
      type:                  e.type,
      amount:                e.amount.amount,
      currency:              e.amount.currency,
      availableBalanceAfter: e.availableBalanceAfter.amount,
      reservedBalanceAfter:  e.reservedBalanceAfter.amount,
      referenceId:           e.referenceId,
      referenceType:         e.referenceType,
      correlationId:         e.correlationId,
      recordedAt:            e.recordedAt.toISOString(),
    }));

    return Result.ok({ entries: dtos, totalCount: dtos.length });
  }

  // ─── Inspect reservations ─────────────────────────────────────────────

  async inspectReservations(walletId: string): Promise<Result<{
    active:      ReservationAuditDto[];
    terminal:    ReservationAuditDto[];
    activeCount: number;
    totalCount:  number;
  }>> {
    const wallet = await this._walletRepo.findById(WalletId.from(walletId));
    if (!wallet) return Result.fail(new NotFoundException('Wallet', walletId));

    const allRes = wallet.allReservations;

    const toDto = (r: any): ReservationAuditDto => ({
      id:            r.id,
      walletId:      r.walletId,
      amount:        typeof r.amount === 'number' ? r.amount : r.amount.amount,
      currency:      r.currency,
      status:        r.status,
      referenceId:   r.referenceId,
      referenceType: r.referenceType,
      expiresAt:     r.expiresAt?.toISOString() ?? null,
      reservedAt:    r.reservedAt.toISOString(),
      settledAt:     r.settledAt?.toISOString() ?? null,
      releasedAt:    r.releasedAt?.toISOString() ?? null,
      expiredAt:     r.expiredAt?.toISOString() ?? null,
    });

    const active   = allRes.filter((r) => r.status === ReservationStatus.ACTIVE).map(toDto);
    const terminal = allRes.filter((r) => r.status !== ReservationStatus.ACTIVE).map(toDto);

    return Result.ok({
      active,
      terminal,
      activeCount: active.length,
      totalCount:  allRes.length,
    });
  }

  // ─── Full audit with mismatch detection ───────────────────────────────

  async runFullAudit(walletId: string): Promise<Result<WalletAuditReportDto>> {
    this._logger.info?.('AdminWalletAudit: starting full audit', { walletId });

    // Load wallet.
    const wallet = await this._walletRepo.findById(WalletId.from(walletId));
    if (!wallet) return Result.fail(new NotFoundException('Wallet', walletId));

    const snap = wallet.toSnapshot();

    // Load ledger.
    const ledgerEntries = await this._ledgerRepo.findByWalletId(WalletId.from(walletId));

    // Build DTOs.
    const balanceDto: WalletBalanceAuditDto = {
      walletId:         snap.id,
      userId:           snap.userId,
      currency:         snap.currency,
      status:           snap.status,
      availableBalance: snap.availableBalance,
      reservedBalance:  snap.reservedBalance,
      totalBalance:     snap.availableBalance + snap.reservedBalance,
      updatedAt:        snap.updatedAt.toISOString(),
    };

    const ledgerDtos: LedgerEntryAuditDto[] = ledgerEntries.map((e) => ({
      id:                    e.id,
      type:                  e.type,
      amount:                e.amount.amount,
      currency:              e.amount.currency,
      availableBalanceAfter: e.availableBalanceAfter.amount,
      reservedBalanceAfter:  e.reservedBalanceAfter.amount,
      referenceId:           e.referenceId,
      referenceType:         e.referenceType,
      correlationId:         e.correlationId,
      recordedAt:            e.recordedAt.toISOString(),
    }));

    const allRes = wallet.allReservations;
    const toResDto = (r: any): ReservationAuditDto => ({
      id:            r.id,
      walletId:      r.walletId,
      amount:        typeof r.amount === 'number' ? r.amount : r.amount.amount,
      currency:      r.currency,
      status:        r.status,
      referenceId:   r.referenceId,
      referenceType: r.referenceType,
      expiresAt:     r.expiresAt?.toISOString() ?? null,
      reservedAt:    r.reservedAt.toISOString(),
      settledAt:     r.settledAt?.toISOString() ?? null,
      releasedAt:    r.releasedAt?.toISOString() ?? null,
      expiredAt:     r.expiredAt?.toISOString() ?? null,
    });

    const activeRes   = allRes.filter((r) => r.status === ReservationStatus.ACTIVE).map(toResDto);
    const terminalRes = allRes.filter((r) => r.status !== ReservationStatus.ACTIVE).map(toResDto);

    // ─── Mismatch detection ─────────────────────────────────────────────

    const findings: WalletMismatchFinding[] = [];

    // Check 1: Reserved balance vs sum of active reservations.
    const sumActiveReservations = activeRes.reduce((sum, r) => sum + r.amount, 0);
    if (sumActiveReservations !== snap.reservedBalance) {
      findings.push({
        code:        'RESERVED_BALANCE_MISMATCH',
        severity:    'CRITICAL',
        description: 'Reserved balance does not match the sum of active reservation amounts.',
        expected:    sumActiveReservations,
        actual:      snap.reservedBalance,
        delta:       snap.reservedBalance - sumActiveReservations,
      });
    }

    // Check 2: Last ledger entry's running balance vs current aggregate balance.
    if (ledgerEntries.length > 0) {
      const lastEntry = ledgerEntries[ledgerEntries.length - 1];
      const lastAvailable = lastEntry.availableBalanceAfter.amount;
      const lastReserved  = lastEntry.reservedBalanceAfter.amount;

      if (lastAvailable !== snap.availableBalance) {
        findings.push({
          code:        'LEDGER_AVAILABLE_BALANCE_MISMATCH',
          severity:    'CRITICAL',
          description: 'Last ledger entry\'s availableBalanceAfter does not match current available balance.',
          expected:    lastAvailable,
          actual:      snap.availableBalance,
          delta:       snap.availableBalance - lastAvailable,
        });
      }
      if (lastReserved !== snap.reservedBalance) {
        findings.push({
          code:        'LEDGER_RESERVED_BALANCE_MISMATCH',
          severity:    'CRITICAL',
          description: 'Last ledger entry\'s reservedBalanceAfter does not match current reserved balance.',
          expected:    lastReserved,
          actual:      snap.reservedBalance,
          delta:       snap.reservedBalance - lastReserved,
        });
      }
    } else if (snap.availableBalance !== 0 || snap.reservedBalance !== 0) {
      // Check 3: Non-zero balance with no ledger entries.
      findings.push({
        code:        'BALANCE_WITHOUT_LEDGER',
        severity:    'WARNING',
        description: 'Wallet has a non-zero balance but no ledger entries exist.',
        actual:      snap.availableBalance + snap.reservedBalance,
      });
    }

    // Check 4: Active reservations past their expiry.
    const now = new Date();
    for (const r of activeRes) {
      if (r.expiresAt && new Date(r.expiresAt).getTime() < now.getTime()) {
        findings.push({
          code:        'EXPIRED_ACTIVE_RESERVATION',
          severity:    'WARNING',
          description: `Active reservation "${r.id}" has passed its expiry (${r.expiresAt}).`,
        });
      }
    }

    const isHealthy = findings.every((f) => f.severity === 'INFO');

    const report: WalletAuditReportDto = {
      wallet: balanceDto,
      ledger: {
        entries:    ledgerDtos,
        totalCount: ledgerDtos.length,
      },
      reservations: {
        active:      activeRes,
        terminal:    terminalRes,
        activeCount: activeRes.length,
        totalCount:  allRes.length,
      },
      findings,
      isHealthy,
      auditedAt: now.toISOString(),
    };

    this._logger.info?.('AdminWalletAudit: audit complete', {
      walletId,
      isHealthy,
      findingCount: findings.length,
    });

    return Result.ok(report);
  }
}
