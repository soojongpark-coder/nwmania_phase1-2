import { Result }                    from '../../shared/domain/result/Result';
import { NotFoundException }         from '../../shared/domain/exceptions/ApplicationException';
import { ForbiddenException }        from '../../shared/domain/exceptions/ApplicationException';
import { TradeId }                   from '../../domains/trade/domain/value-objects/TradeId.vo';
import { ITradeRepository }          from '../../domains/trade/domain/repository/ITradeRepository';
import { ITradeMessageRepository }   from '../../domains/trade/domain/repository/ITradeMessageRepository';
import { TradeMessage }              from '../../domains/trade/domain/entities/TradeMessage.entity';
import { MessageAuthorType }         from '../../domains/trade/domain/enums/MessageAuthorType.enum';
import { AddTradeMessageRequestDto }  from '../dtos/AddTradeMessageRequest.dto';
import { AddTradeMessageResponseDto } from '../dtos/AddTradeMessageResponse.dto';

/**
 * AddTradeMessageUseCase — adds a message to a trade's conversation thread.
 *
 * ─── Flow ─────────────────────────────────────────────────────────────────────
 *
 *   1. Verify the trade exists.
 *   2. Verify the author is a participant (buyer/seller) or an admin/system.
 *   3. Create the TradeMessage entity.
 *   4. Persist via append-only repository.
 *   5. Return response with message details and thread count.
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Modify trade state (Trade aggregate is read-only here)
 *   - Send notifications (future Phase 3+)
 *   - Enforce rate limiting (middleware concern)
 */
export class AddTradeMessageUseCase {
  constructor(
    private readonly _tradeRepo:   ITradeRepository,
    private readonly _messageRepo: ITradeMessageRepository,
  ) {}

  async execute(
    request: AddTradeMessageRequestDto,
  ): Promise<Result<AddTradeMessageResponseDto>> {
    // ─── 1. Verify trade exists ─────────────────────────────────────────

    const trade = await this._tradeRepo.findById(TradeId.from(request.tradeId));
    if (!trade) {
      return Result.fail(new NotFoundException('Trade', request.tradeId));
    }

    // ─── 2. Verify author is participant or privileged ──────────────────

    if (
      request.authorType === MessageAuthorType.BUYER ||
      request.authorType === MessageAuthorType.SELLER
    ) {
      const isParticipant =
        request.authorId === trade.buyerId ||
        request.authorId === trade.sellerId;

      if (!isParticipant) {
        return Result.fail(new ForbiddenException(
          `User "${request.authorId}" is not a participant of trade "${request.tradeId}".`,
        ));
      }
    }
    // ADMIN and SYSTEM author types are allowed without participant check.

    // ─── 3. Create message ──────────────────────────────────────────────

    const message = TradeMessage.create({
      tradeId:           request.tradeId,
      authorId:          request.authorId,
      authorType:        request.authorType,
      content:           request.content,
      isDisputeEvidence: request.isDisputeEvidence,
      metadata:          request.metadata,
    });

    // ─── 4. Persist ─────────────────────────────────────────────────────

    await this._messageRepo.append(message);

    // ─── 5. Build response ──────────────────────────────────────────────

    const threadCount = await this._messageRepo.countByTradeId(request.tradeId);

    const dto: AddTradeMessageResponseDto = {
      message: {
        messageId:         message.id,
        tradeId:           message.tradeId,
        authorId:          message.authorId,
        authorType:        message.authorType,
        content:           message.content,
        isDisputeEvidence: message.isDisputeEvidence,
        metadata:          message.metadata,
        createdAt:         message.createdAt.toISOString(),
      },
      threadMessageCount: threadCount,
    };

    return Result.ok(dto);
  }
}
