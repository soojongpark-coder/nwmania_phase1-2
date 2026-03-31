import { Result }           from '../../../shared/domain/result/Result';
import { IWalletRepository } from '../../../domains/wallet/domain/repository/IWalletRepository';
import {
  AdminReservationDetailDto,
  AdminReservationEntryDto,
} from '../dtos/AdminReservationDetailDto';

// ─── Command ──────────────────────────────────────────────────────────────────

export interface GetAdminReservationDetailCommand {
  readonly referenceId: string;
}

// ─── Use Case ─────────────────────────────────────────────────────────────────

/**
 * GetAdminReservationDetailUseCase — read-only cross-wallet reservation lookup.
 *
 * Scans all wallets for reservations that share the given `referenceId`
 * (e.g. a tradeId) and returns every match together with the owning walletId.
 *
 * ─── Why multiple results? ────────────────────────────────────────────────────
 *
 *   In normal operation there should be exactly ONE ACTIVE reservation per
 *   referenceId. Multiple entries may indicate:
 *     - Retried reservation attempts after a failure.
 *     - Orphaned ACTIVE reservations from a failed compensation flow.
 *     - Historical terminal records (SETTLED / RELEASED / EXPIRED).
 *
 *   Surfacing all of them is the primary purpose of this endpoint — it lets
 *   operators diagnose inconsistencies during Phase 1 manual verification.
 *
 * ─── Ordering ────────────────────────────────────────────────────────────────
 *
 *   Results are sorted by `reservedAt` descending (most recent first).
 *   This is handled by `IWalletRepository.findReservationsByReferenceId`.
 *
 * ─── Empty result ────────────────────────────────────────────────────────────
 *
 *   If no reservations match the referenceId, the response is a valid DTO with
 *   `total: 0` and an empty `reservations` array. This is NOT a 404 — the
 *   referenceId may be valid for a trade that used only external PG (no wallet
 *   reservation needed).
 *
 * ─── Access control ──────────────────────────────────────────────────────────
 *
 *   Admin-only. Callers must enforce authentication and authorisation before
 *   invoking this use case.
 */
export class GetAdminReservationDetailUseCase {
  constructor(
    private readonly _walletRepo: IWalletRepository,
  ) {}

  async execute(
    cmd: GetAdminReservationDetailCommand,
  ): Promise<Result<AdminReservationDetailDto>> {
    // ─── Cross-wallet scan ────────────────────────────────────────────────────
    const snapshots = await this._walletRepo.findReservationsByReferenceId(
      cmd.referenceId,
    );

    // ─── Map to entry DTOs ────────────────────────────────────────────────────
    const reservations: AdminReservationEntryDto[] = snapshots.map(
      (snap): AdminReservationEntryDto => ({
        reservationId: snap.id,
        walletId:      snap.walletId,
        status:        snap.status,
        amount:        snap.amount,
        currency:      snap.currency,
        referenceType: snap.referenceType,
        expiresAt:     snap.expiresAt  ?? null,
        reservedAt:    snap.reservedAt,
        settledAt:     snap.settledAt  ?? null,
        releasedAt:    snap.releasedAt ?? null,
        expiredAt:     snap.expiredAt  ?? null,
      }),
    );

    // ─── Build DTO ────────────────────────────────────────────────────────────
    const dto: AdminReservationDetailDto = {
      referenceId:  cmd.referenceId,
      total:        reservations.length,
      reservations,
    };

    return Result.ok(dto);
  }
}
