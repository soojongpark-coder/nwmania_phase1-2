/**
 * OperationTraceContext — a complete snapshot of all domain IDs
 * involved in a cross-domain operation.
 *
 * Used for:
 *   - Structured log entries (JSON-serialisable context block)
 *   - Admin audit queries ("show me everything about this trade")
 *   - Incident investigation (reconstruct full operation chain)
 *
 * ─── How IDs accumulate ───────────────────────────────────────────────────────
 *
 *   An operation starts with only correlationId. As the operation
 *   progresses through domains, IDs are added:
 *
 *     1. correlationId (from HTTP request)
 *     2. tradeId (after trade creation)
 *     3. listingId (from the listing being traded)
 *     4. paymentId (after payment initiation)
 *     5. walletId + reservationId (after wallet reservation)
 *     6. riskLogId (after risk evaluation)
 *     7. disputeId (if a dispute is raised)
 *     8. accountListingId (for account trades)
 *
 *   At any point, an OperationTraceContext can be extracted from the
 *   OperationLogger's context and attached to events, decision logs,
 *   or error reports.
 */
export interface OperationTraceContext {
  readonly correlationId:     string;
  readonly tradeId?:          string;
  readonly listingId?:        string;
  readonly accountListingId?: string;
  readonly paymentId?:        string;
  readonly walletId?:         string;
  readonly reservationId?:    string;
  readonly disputeId?:        string;
  readonly riskLogId?:        string;
  readonly riskDecisionId?:   string;
}

/**
 * Build an OperationTraceContext from a PilotLogContext.
 */
export function toTraceContext(ctx: {
  correlationId:     string;
  tradeId?:          string;
  listingId?:        string;
  accountListingId?: string;
  paymentRequestId?: string;
  walletId?:         string;
  reservationId?:    string;
  disputeId?:        string;
  riskLogId?:        string;
  riskDecisionId?:   string;
}): OperationTraceContext {
  return {
    correlationId:     ctx.correlationId,
    tradeId:           ctx.tradeId,
    listingId:         ctx.listingId,
    accountListingId:  ctx.accountListingId,
    paymentId:         ctx.paymentRequestId,
    walletId:          ctx.walletId,
    reservationId:     ctx.reservationId,
    disputeId:         ctx.disputeId,
    riskLogId:         ctx.riskLogId,
    riskDecisionId:    ctx.riskDecisionId,
  };
}

/**
 * Format a trace context as a single-line string for compact log output.
 *
 * Example: "corr=abc123 trade=trd-001 payment=pay-001 risk=rsk-001"
 */
export function formatTraceContext(ctx: OperationTraceContext): string {
  const parts: string[] = [`corr=${ctx.correlationId}`];

  if (ctx.tradeId)          parts.push(`trade=${ctx.tradeId}`);
  if (ctx.listingId)        parts.push(`listing=${ctx.listingId}`);
  if (ctx.accountListingId) parts.push(`account=${ctx.accountListingId}`);
  if (ctx.paymentId)        parts.push(`payment=${ctx.paymentId}`);
  if (ctx.walletId)         parts.push(`wallet=${ctx.walletId}`);
  if (ctx.reservationId)    parts.push(`reservation=${ctx.reservationId}`);
  if (ctx.disputeId)        parts.push(`dispute=${ctx.disputeId}`);
  if (ctx.riskLogId)        parts.push(`riskLog=${ctx.riskLogId}`);
  if (ctx.riskDecisionId)   parts.push(`riskDecision=${ctx.riskDecisionId}`);

  return parts.join(' ');
}
