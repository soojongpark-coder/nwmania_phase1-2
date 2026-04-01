import { LedgerEntryType }    from '../../../domains/wallet/domain/enums/LedgerEntryType.enum';
import { ReservationStatus }  from '../../../domains/wallet/domain/enums/ReservationStatus.enum';
import { WalletStatus }       from '../../../domains/wallet/domain/enums/WalletStatus.enum';

// ─── Balance snapshot ───────────────────────────────────────────────────────

export interface WalletBalanceAuditDto {
  readonly walletId:         string;
  readonly userId:           string;
  readonly currency:         string;
  readonly status:           WalletStatus;
  readonly availableBalance: number;
  readonly reservedBalance:  number;
  readonly totalBalance:     number;
  readonly updatedAt:        string;
}

// ─── Ledger entry ───────────────────────────────────────────────────────────

export interface LedgerEntryAuditDto {
  readonly id:                    string;
  readonly type:                  LedgerEntryType;
  readonly amount:                number;
  readonly currency:              string;
  readonly availableBalanceAfter: number;
  readonly reservedBalanceAfter:  number;
  readonly referenceId:           string;
  readonly referenceType:         string;
  readonly correlationId:         string;
  readonly recordedAt:            string;
}

// ─── Reservation ────────────────────────────────────────────────────────────

export interface ReservationAuditDto {
  readonly id:            string;
  readonly walletId:      string;
  readonly amount:        number;
  readonly currency:      string;
  readonly status:        ReservationStatus;
  readonly referenceId:   string;
  readonly referenceType: string;
  readonly expiresAt:     string | null;
  readonly reservedAt:    string;
  readonly settledAt:     string | null;
  readonly releasedAt:    string | null;
  readonly expiredAt:     string | null;
}

// ─── Mismatch finding ───────────────────────────────────────────────────────

/**
 * Severity of a detected mismatch.
 *
 *   INFO     — informational (e.g. no ledger entries yet)
 *   WARNING  — potential issue requiring investigation
 *   CRITICAL — definite inconsistency requiring immediate attention
 */
export type MismatchSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export interface WalletMismatchFinding {
  readonly code:        string;
  readonly severity:    MismatchSeverity;
  readonly description: string;
  readonly expected?:   number;
  readonly actual?:     number;
  readonly delta?:      number;
}

// ─── Full audit report ──────────────────────────────────────────────────────

/**
 * Complete wallet audit report for operator debugging.
 */
export interface WalletAuditReportDto {
  readonly wallet:       WalletBalanceAuditDto;
  readonly ledger: {
    readonly entries:    readonly LedgerEntryAuditDto[];
    readonly totalCount: number;
  };
  readonly reservations: {
    readonly active:    readonly ReservationAuditDto[];
    readonly terminal:  readonly ReservationAuditDto[];
    readonly activeCount: number;
    readonly totalCount:  number;
  };
  readonly findings:     readonly WalletMismatchFinding[];
  readonly isHealthy:    boolean;
  readonly auditedAt:    string;
}
