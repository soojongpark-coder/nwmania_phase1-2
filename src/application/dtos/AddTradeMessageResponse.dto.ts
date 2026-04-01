import { MessageAuthorType } from '../../domains/trade/domain/enums/MessageAuthorType.enum';

/**
 * Response returned when a trade message is successfully added.
 */
export interface AddTradeMessageResponseDto {
  readonly message: {
    readonly messageId:         string;
    readonly tradeId:           string;
    readonly authorId:          string;
    readonly authorType:        MessageAuthorType;
    readonly content:           string;
    readonly isDisputeEvidence: boolean;
    readonly metadata:          Readonly<Record<string, unknown>> | null;
    readonly createdAt:         string;
  };
  readonly threadMessageCount: number;
}
