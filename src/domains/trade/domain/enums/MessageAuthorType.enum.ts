/**
 * MessageAuthorType — classifies who authored a trade message.
 *
 * Used for display, filtering, and access control in the message thread.
 *
 *   BUYER    — the buyer in the trade
 *   SELLER   — the seller in the trade
 *   ADMIN    — a platform admin / support agent
 *   SYSTEM   — automated system message (timeout warning, status change, etc.)
 */
export enum MessageAuthorType {
  BUYER  = 'BUYER',
  SELLER = 'SELLER',
  ADMIN  = 'ADMIN',
  SYSTEM = 'SYSTEM',
}
