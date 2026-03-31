import { TradeState }        from '../../../domains/trade/domain/enums/TradeState.enum';
import { PaymentStatus }     from '../../../domains/payment/domain/enums/PaymentStatus.enum';
import { PaymentMethod }     from '../../../domains/payment/domain/enums/PaymentMethod.enum';
import { ReservationStatus } from '../../../domains/wallet/domain/enums/ReservationStatus.enum';
import { LedgerEntryType }   from '../../../domains/wallet/domain/enums/LedgerEntryType.enum';

/**
 * IPilotConsistencyQueryPort — read-only data access contract for the pilot
 * consistency validation service.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   The consistency service needs to read across Trade, Payment, Wallet, and
 *   Wallet-Ledger domains simultaneously. Routing these reads through the
 *   standard domain repository interfaces would:
 *
 *     1. Trigger N+1 queries (one per trade to fetch its payment).
 *     2. Load full aggregates with all child collections (overkill for counts
 *        and status fields).
 *     3. Mix diagnostic concerns into domain repositories whose contracts are
 *        scoped to single-aggregate use cases.
 *
 *   This port provides three purpose-built query methods that an adapter can
 *   implement with efficient bulk SQL (JOIN / IN-clause) rather than aggregate
 *   reconstitution.
 *
 * ─── Adapter responsibility ───────────────────────────────────────────────────
 *
 *   The adapter is responsible for:
 *     - Returning ONLY the fields defined in each record type (no extra data).
 *     - Joining trades with their payments in a single round-trip where possible.
 *     - Scoping `findAllTradeReservations()` to reservations whose
 *       `referenceType = 'trade'` — other referenceTypes are out of scope.
 *     - Returning an empty array from `findSettlementLedgerEntriesByTradeIds([])`
 *       without hitting the database.
 *
 * ─── No aggregate reconstitution ──────────────────────────────────────────────
 *
 *   The record types in this file are FLAT PROJECTIONS, not domain aggregates.
 *   They carry only the scalar fields the consistency checks need. The adapter
 *   must NOT return WalletAccount or PaymentRequest aggregate instances.
 */

// ─── Projection types ─────────────────────────────────────────────────────────

/**
 * Flat projection of a Trade aggregate for consistency checking.
 *
 * Contains only the fields needed to determine the expected state of the
 * linked PaymentRequest and wallet reservation.
 */
export interface TradeRecord {
  readonly tradeId:   string;
  readonly buyerId:   string;
  readonly sellerId:  string;
  readonly state:     TradeState;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Flat projection of a PaymentRequest aggregate for consistency checking.
 *
 * `paymentMethod` is included so the service can distinguish MILEAGE trades
 * (which involve wallet reservations) from EXTERNAL_PG trades (which do not).
 */
export interface PaymentRecord {
  readonly paymentId:     string;
  readonly tradeId:       string;
  readonly paymentMethod: PaymentMethod;
  readonly status:        PaymentStatus;
  readonly amount:        number;
  readonly currency:      string;
  readonly updatedAt:     Date;
}

/**
 * A Trade paired with its associated PaymentRequest (if one exists).
 *
 * `payment` is `undefined` when no PaymentRequest record has been created for
 * this trade — which is expected for PENDING trades and represents an anomaly
 * for trades in states that require a payment.
 */
export interface TradePaymentPair {
  readonly trade:    TradeRecord;
  readonly payment?: PaymentRecord;
}

/**
 * Flat projection of a WalletReservation scoped to trade references.
 *
 * Only reservations with `referenceType = 'trade'` are returned by
 * `findAllTradeReservations()`. The `tradeId` field is the `referenceId`
 * from the underlying reservation record.
 */
export interface ReservationRecord {
  readonly reservationId: string;
  readonly walletId:      string;

  /**
   * The tradeId this reservation was created for.
   * Corresponds to `WalletReservation.referenceId` where `referenceType = 'trade'`.
   */
  readonly tradeId:       string;
  readonly status:        ReservationStatus;
  readonly amount:        number;
  readonly currency:      string;
  readonly reservedAt:    Date;
  readonly settledAt?:    Date;
  readonly releasedAt?:   Date;
  readonly expiredAt?:    Date;
}

/**
 * Flat projection of a WalletLedgerEntry scoped to RESERVATION_SETTLED entries
 * for specific trade references.
 *
 * Returned only by `findSettlementLedgerEntriesByTradeIds()`. The `tradeId`
 * field corresponds to `WalletLedgerEntry.referenceId`.
 *
 * Note: in practice, only `LedgerEntryType.RESERVATION_SETTLED` entries are
 * returned by that query method. The `type` field is still included here so
 * the service can assert correctness without trusting the adapter blindly.
 */
export interface LedgerSettlementRecord {
  readonly entryId:    string;
  readonly walletId:   string;

  /**
   * The tradeId this ledger entry was written for.
   * Corresponds to `WalletLedgerEntry.referenceId` where `referenceType = 'trade'`.
   */
  readonly tradeId:    string;
  readonly type:       LedgerEntryType;
  readonly amount:     number;
  readonly currency:   string;
  readonly recordedAt: Date;
}

// ─── Port interface ───────────────────────────────────────────────────────────

/**
 * IPilotConsistencyQueryPort — the three read methods the consistency service
 * requires. All methods are read-only; no aggregates are mutated.
 */
export interface IPilotConsistencyQueryPort {

  /**
   * Return every trade in the system, each paired with its PaymentRequest
   * (if one exists).
   *
   * ─── Adapter notes ────────────────────────────────────────────────────────
   *
   *   A LEFT OUTER JOIN on `payments.trade_id = trades.id` satisfies this in
   *   one round trip. The adapter must NOT paginate — the consistency service
   *   needs the full dataset to detect cross-entity anomalies.
   *
   *   For very large datasets (Phase 2) consider a cursor-based streaming API.
   *   Phase 1: a single bulk load is acceptable.
   */
  findAllTradesWithPayments(): Promise<ReadonlyArray<TradePaymentPair>>;

  /**
   * Return all wallet reservations whose `referenceType` is `'trade'`.
   *
   * The returned records must include ALL reservation statuses (ACTIVE,
   * SETTLED, RELEASED, EXPIRED). The service filters by status internally.
   *
   * ─── Adapter notes ────────────────────────────────────────────────────────
   *
   *   Implement as a direct table scan with a `WHERE reference_type = 'trade'`
   *   predicate. Do NOT load WalletAccount aggregates — only the reservation
   *   projection is needed.
   */
  findAllTradeReservations(): Promise<ReadonlyArray<ReservationRecord>>;

  /**
   * Return all RESERVATION_SETTLED ledger entries whose `referenceId` is one
   * of the supplied `tradeIds`.
   *
   * ─── Adapter notes ────────────────────────────────────────────────────────
   *
   *   Implement as:
   *     SELECT ... FROM ledger_entries
   *     WHERE reference_id IN (:tradeIds)
   *       AND reference_type = 'trade'
   *       AND type = 'RESERVATION_SETTLED'
   *
   *   MUST return an empty array immediately when `tradeIds` is empty (no DB
   *   call required). The caller guarantees this will only be invoked with a
   *   non-empty array, but the adapter should guard against it for safety.
   */
  findSettlementLedgerEntriesByTradeIds(
    tradeIds: ReadonlyArray<string>,
  ): Promise<ReadonlyArray<LedgerSettlementRecord>>;
}
