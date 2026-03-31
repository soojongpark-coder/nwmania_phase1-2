import { TradeState }    from '../../../trade/domain/enums/TradeState.enum';
import { TradeType }     from '../../../trade/domain/enums/TradeType.enum';
import { ListingStatus } from '../../domain/enums/ListingStatus.enum';
import { Trade }         from '../../../trade/domain/entities/Trade.entity';
import { Listing }       from '../../domain/entities/Listing.entity';

/**
 * Response payload returned by CreateTradeFromListingUseCase on success.
 *
 * Combines fields from both the newly created Trade aggregate and the updated
 * Listing aggregate so clients have a complete picture of what happened in a
 * single response — without the client having to perform a second GET.
 *
 * ─── Key fields ───────────────────────────────────────────────────────────────
 *
 *   `tradeState`          — always `PENDING` immediately after creation.
 *                           The buyer's next step is to call initiatePayment.
 *
 *   `listingStatus`       — reflects the listing's status AFTER the quantity
 *                           decrease. Possible values:
 *                             • `ACTIVE`   — stock remains.
 *                             • `SOLD_OUT` — the purchase took the last unit.
 *                           Clients should update their UI accordingly so the
 *                           listing is not shown as purchasable if SOLD_OUT.
 *
 *   `remainingQuantity`   — the listing's quantity AFTER the purchase.
 *                           0 when `listingStatus` is `SOLD_OUT`.
 */
export interface CreateTradeFromListingResponseDto {
  /** ID of the newly created Trade aggregate. */
  readonly tradeId: string;
  /** ID of the listing that was purchased from. */
  readonly listingId: string;
  /** The buyer who initiated the purchase. */
  readonly buyerId: string;
  /** The seller who owns the listing. Resolved from the listing; not the request. */
  readonly sellerId: string;
  /** Number of units purchased in this transaction. */
  readonly quantity: number;
  /** Trade modality (ITEM_FOR_CASH, ITEM_FOR_ITEM, MIXED). */
  readonly tradeType: TradeType;
  /** Trade lifecycle state — always PENDING after creation. */
  readonly tradeState: TradeState;
  /** Listing status after the quantity decrease — ACTIVE or SOLD_OUT. */
  readonly listingStatus: ListingStatus;
  /** Listing quantity remaining after the purchase. 0 if SOLD_OUT. */
  readonly remainingQuantity: number;
  /** ISO 8601 timestamp when the trade was created. */
  readonly createdAt: string;
}

/**
 * Map a Trade aggregate and updated Listing aggregate to the response DTO.
 *
 * Called by CreateTradeFromListingUseCase after both aggregates have been
 * successfully persisted.
 *
 * @param trade    The freshly created Trade (state = PENDING).
 * @param listing  The updated Listing (quantity decreased; may be SOLD_OUT).
 * @param quantity The number of units purchased in this transaction.
 */
export function toCreateTradeFromListingResponseDto(
  trade:    Trade,
  listing:  Listing,
  quantity: number,
): CreateTradeFromListingResponseDto {
  return {
    tradeId:           trade.id.value,
    listingId:         listing.id.value,
    buyerId:           trade.buyerId,
    sellerId:          trade.sellerId,
    quantity,
    tradeType:         trade.type,
    tradeState:        trade.state,
    listingStatus:     listing.status,
    remainingQuantity: listing.quantity,
    createdAt:         trade.createdAt.toISOString(),
  };
}
