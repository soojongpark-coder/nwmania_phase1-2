/**
 * TradeType — classifies the nature of the exchange.
 *
 * The type is set at creation time and is immutable for the life of the trade.
 * It may influence validation rules (e.g. ITEM_FOR_ITEM requires both sides
 * to provide items; ITEM_FOR_CASH requires a monetary amount on the buyer side).
 *
 * Future trade types (e.g. AUCTION, BUNDLE) can be added here without
 * changing the Trade aggregate's state machine.
 */
export enum TradeType {
  /**
   * Buyer offers cash; seller provides an item.
   * This is the most common trade type on the platform.
   */
  ITEM_FOR_CASH = 'ITEM_FOR_CASH',

  /**
   * Both parties exchange items with no cash component.
   * Escrow holds the items rather than funds.
   */
  ITEM_FOR_ITEM = 'ITEM_FOR_ITEM',

  /**
   * A combination: items plus a cash top-up from one party.
   * Requires both item and monetary validation before acceptance.
   */
  MIXED = 'MIXED',
}
