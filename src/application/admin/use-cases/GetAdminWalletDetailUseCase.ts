import { Result }           from '../../../shared/domain/result/Result';
import { NotFoundException } from '../../../shared/domain/exceptions/ApplicationException';
import { IWalletRepository } from '../../../domains/wallet/domain/repository/IWalletRepository';
import {
  AdminWalletDetailDto,
  AdminLedgerEntryDto,
  AdminReservationDto,
} from '../dtos/AdminWalletDetailDto';

// ─── Command ──────────────────────────────────────────────────────────────────

export interface GetAdminWalletDetailCommand {
  readonly userId:   string;
  readonly currency: string;
}

// ─── Use Case ─────────────────────────────────────────────────────────────────

/**
 * GetAdminWalletDetailUseCase — read-only lookup for the admin panel.
 *
 * Loads a wallet by (userId, currency) and returns:
 *   - Current balance breakdown (available / reserved / total).
 *   - All ledger entries (newest first) — immutable audit trail of every
 *     credit, debit, reserve, and settle operation.
 *   - All reservations (active and terminal) — allows operators to audit
 *     held funds and detect orphaned or overdue reservations.
 *
 * ─── Access control ──────────────────────────────────────────────────────────
 *
 *   Admin-only. Callers must enforce authentication and authorisation before
 *   invoking this use case.
 */
export class GetAdminWalletDetailUseCase {
  constructor(
    private readonly _walletRepo: IWalletRepository,
  ) {}

  async execute(
    cmd: GetAdminWalletDetailCommand,
  ): Promise<Result<AdminWalletDetailDto>> {
    // ─── Load wallet ──────────────────────────────────────────────────────────
    const wallet = await this._walletRepo.findByUserId(cmd.userId, cmd.currency);

    if (!wallet) {
      return Result.fail(
        new NotFoundException(
          'Wallet',
          `userId=${cmd.userId} currency=${cmd.currency.toUpperCase()}`,
        ),
      );
    }

    // ─── Load ledger entries (newest-first) ───────────────────────────────────
    const ledgerEntries = await this._walletRepo.findLedgerEntriesByWalletId(wallet.id);

    const ledgerDtos: AdminLedgerEntryDto[] = ledgerEntries.map(
      (entry): AdminLedgerEntryDto => ({
        entryId:               entry.id,
        type:                  entry.type,
        amount:                entry.amount.amount,
        currency:              entry.amount.currency,
        availableBalanceAfter: entry.availableBalanceAfter.amount,
        reservedBalanceAfter:  entry.reservedBalanceAfter.amount,
        referenceId:           entry.referenceId,
        referenceType:         entry.referenceType,
        correlationId:         entry.correlationId,
        recordedAt:            entry.recordedAt,
      }),
    );

    // ─── Map reservations (all statuses) ──────────────────────────────────────
    //
    // `wallet.allReservations` returns them in no guaranteed order.
    // We present them in the order the domain keeps them (insertion order)
    // because the ledger entries already provide the primary timeline.
    const reservationDtos: AdminReservationDto[] = wallet.allReservations.map(
      (r): AdminReservationDto => ({
        reservationId: r.id,
        status:        r.status,
        amount:        r.amount.amount,
        currency:      r.amount.currency,
        referenceId:   r.referenceId,
        referenceType: r.referenceType,
        expiresAt:     r.expiresAt   ?? null,
        reservedAt:    r.reservedAt,
        settledAt:     r.settledAt   ?? null,
        releasedAt:    r.releasedAt  ?? null,
        expiredAt:     r.expiredAt   ?? null,
      }),
    );

    // ─── Build DTO ────────────────────────────────────────────────────────────
    const dto: AdminWalletDetailDto = {
      walletId:               wallet.id.value,
      userId:                 wallet.userId,
      currency:               wallet.currency,
      status:                 wallet.status,
      availableBalance:       wallet.balance.available.amount,
      reservedBalance:        wallet.balance.reserved.amount,
      totalBalance:           wallet.balance.total.amount,
      activeReservationCount: wallet.activeReservations.length,
      ledgerEntries:          ledgerDtos,
      reservations:           reservationDtos,
      createdAt:              wallet.createdAt,
      updatedAt:              wallet.updatedAt,
    };

    return Result.ok(dto);
  }
}
