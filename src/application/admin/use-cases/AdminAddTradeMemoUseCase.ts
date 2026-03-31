import { Result }             from '../../../shared/domain/result/Result';
import { NotFoundException }   from '../../../shared/domain/exceptions/ApplicationException';
import { ValidationException } from '../../../shared/domain/exceptions/ApplicationException';
import { ITradeRepository }    from '../../../domains/trade/domain/repository/ITradeRepository';
import { TradeId }             from '../../../domains/trade/domain/value-objects/TradeId.vo';
import {
  TradeMemo,
  ITradeMemoRepository,
} from '../memo/TradeMemo';

/**
 * AdminAddTradeMemoUseCase — attach an operator annotation to a trade.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Allows operators to record a free-text observation against a trade for
 *   compliance, support, or audit purposes. A memo does not change the trade's
 *   state — it is a side-car annotation stored separately from the Trade
 *   aggregate.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   The Trade aggregate is intentionally not mutated. Memos live in
 *   `ITradeMemoRepository`, which is independent of `ITradeRepository`.
 *   The only coupling to the Trade domain is the existence check: we confirm
 *   the trade exists before attaching a memo, so orphaned memos are never
 *   created.
 *
 *   Memos may be attached to trades in any state, including terminal states
 *   (COMPLETED, CANCELLED, CANCELLED_EXPIRED), to support post-resolution
 *   compliance annotations.
 *
 * ─── Invariants enforced by this use case ─────────────────────────────────────
 *
 *   - The trade must exist (NotFoundException 404 otherwise).
 *   - The memo content must be a non-empty string after trimming
 *     (ValidationException 400 otherwise).
 *   - Content is capped at 2000 characters to prevent unbounded storage
 *     (ValidationException 400 if exceeded).
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   `NotFoundException`   (404) — trade does not exist.
 *   `ValidationException` (400) — content is empty or exceeds the length cap.
 */

/** Maximum allowed length for memo content (characters). */
const MAX_CONTENT_LENGTH = 2_000;

// ─── Command ──────────────────────────────────────────────────────────────────

export interface AdminAddTradeMemoCommand {
  /** UUID of the trade to annotate. */
  readonly tradeId:  string;
  /** ID of the admin user authoring the memo (for the audit record). */
  readonly adminId:  string;
  /** Free-text body of the memo. Must be non-empty; max 2 000 characters. */
  readonly content:  string;
  /** Correlation ID from the originating HTTP request. */
  readonly correlationId: string;
}

// ─── Result DTO ───────────────────────────────────────────────────────────────

export interface AdminTradeMemoResultDto {
  /** UUID generated for this memo. */
  readonly memoId:    string;
  /** UUID of the trade this memo is attached to. */
  readonly tradeId:   string;
  /** ID of the admin user who authored the memo. */
  readonly authorId:  string;
  /** The memo text as submitted (no truncation). */
  readonly content:   string;
  /** ISO 8601 — when the memo was created. */
  readonly createdAt: string;
}

// ─── Use Case ─────────────────────────────────────────────────────────────────

export class AdminAddTradeMemoUseCase {
  constructor(
    private readonly _tradeRepo: ITradeRepository,
    private readonly _memoRepo:  ITradeMemoRepository,
  ) {}

  async execute(
    cmd: AdminAddTradeMemoCommand,
  ): Promise<Result<AdminTradeMemoResultDto>> {
    // 1. Validate content before any I/O.
    const trimmed = cmd.content.trim();
    if (trimmed.length === 0) {
      return Result.fail(
        new ValidationException('Memo content must not be empty'),
      );
    }
    if (trimmed.length > MAX_CONTENT_LENGTH) {
      return Result.fail(
        new ValidationException(
          `Memo content must not exceed ${MAX_CONTENT_LENGTH} characters`,
        ),
      );
    }

    // 2. Confirm the trade exists — orphaned memos are not allowed.
    const trade = await this._tradeRepo.findById(TradeId.from(cmd.tradeId));
    if (!trade) {
      return Result.fail(new NotFoundException('Trade', cmd.tradeId));
    }

    // 3. Create and persist the memo.
    const memo = TradeMemo.create({
      tradeId:  cmd.tradeId,
      authorId: cmd.adminId,
      content:  trimmed,
    });

    await this._memoRepo.save(memo);

    // 4. Build response DTO.
    return Result.ok({
      memoId:    memo.memoId,
      tradeId:   memo.tradeId,
      authorId:  memo.authorId,
      content:   memo.content,
      createdAt: memo.createdAt.toISOString(),
    });
  }
}
