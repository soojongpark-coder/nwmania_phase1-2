import { v4 as uuidv4 }             from 'uuid';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import { MessageAuthorType }        from '../enums/MessageAuthorType.enum';

// ─── Constants ────────────────────────────────────────────────────────────────

const CONTENT_MAX_LENGTH = 5000;

// ─── Snapshot ─────────────────────────────────────────────────────────────────

/**
 * Plain, serialisable representation of a TradeMessage.
 *
 * Designed for append-only storage — messages are never modified after
 * creation.
 */
export interface TradeMessageSnapshot {
  readonly id:         string;
  readonly tradeId:    string;
  readonly authorId:   string;
  readonly authorType: MessageAuthorType;
  readonly content:    string;

  /**
   * Whether this message is flagged as dispute evidence.
   * When true, the message is surfaced in dispute review and cannot
   * be deleted (even if message deletion is implemented later).
   */
  readonly isDisputeEvidence: boolean;

  /**
   * Optional metadata for attachments, references, or structured data.
   * Stored as a plain record — schema depends on the attachment type.
   *
   * Example:
   *   { attachmentUrl: 'https://...', fileName: 'screenshot.png', fileSize: 12345 }
   */
  readonly metadata: Readonly<Record<string, unknown>> | null;

  readonly createdAt: Date;
}

// ─── Creation props ───────────────────────────────────────────────────────────

export interface CreateTradeMessageProps {
  tradeId:            string;
  authorId:           string;
  authorType:         MessageAuthorType;
  content:            string;
  isDisputeEvidence?: boolean;
  metadata?:          Record<string, unknown>;
}

// ─── Entity ───────────────────────────────────────────────────────────────────

/**
 * TradeMessage — a single message in a trade's conversation thread.
 *
 * Messages are **immutable after creation** — there are no update methods.
 * This simplifies audit requirements and dispute evidence handling.
 *
 * ─── Responsibility boundary ──────────────────────────────────────────────────
 *
 *   IN scope:
 *     - Message content and authorship
 *     - Dispute evidence flag
 *     - Optional metadata (attachments, references)
 *
 *   OUT of scope:
 *     - Notification dispatch (application layer)
 *     - Trade state transitions (Trade aggregate)
 *     - Access control (application layer / middleware)
 *
 * ─── Not an AggregateRoot ─────────────────────────────────────────────────────
 *
 *   TradeMessage is a domain entity but NOT an aggregate root. It has its
 *   own identity (UUID) but belongs to a Trade's conversation context.
 *   It does not raise domain events — the use case that creates it may
 *   raise application-level events if needed.
 */
export class TradeMessage {
  private readonly _id:                string;
  private readonly _tradeId:           string;
  private readonly _authorId:          string;
  private readonly _authorType:        MessageAuthorType;
  private readonly _content:           string;
  private readonly _isDisputeEvidence: boolean;
  private readonly _metadata:          Readonly<Record<string, unknown>> | null;
  private readonly _createdAt:         Date;

  // ─── Private constructor ───────────────────────────────────────────────────

  private constructor(snapshot: TradeMessageSnapshot) {
    this._id                = snapshot.id;
    this._tradeId           = snapshot.tradeId;
    this._authorId          = snapshot.authorId;
    this._authorType        = snapshot.authorType;
    this._content           = snapshot.content;
    this._isDisputeEvidence = snapshot.isDisputeEvidence;
    this._metadata          = snapshot.metadata;
    this._createdAt         = new Date(snapshot.createdAt.getTime());
  }

  // ─── Static factories ──────────────────────────────────────────────────────

  /**
   * Create a new trade message.
   * Validates all fields at construction time.
   */
  static create(props: CreateTradeMessageProps): TradeMessage {
    if (!props.tradeId || props.tradeId.trim().length === 0) {
      throw new DomainInvariantException('TradeMessage', 'tradeId must not be empty');
    }
    if (!props.authorId || props.authorId.trim().length === 0) {
      throw new DomainInvariantException('TradeMessage', 'authorId must not be empty');
    }
    if (!props.content || props.content.trim().length === 0) {
      throw new DomainInvariantException('TradeMessage', 'content must not be empty');
    }
    if (props.content.trim().length > CONTENT_MAX_LENGTH) {
      throw new DomainInvariantException(
        'TradeMessage',
        `content must not exceed ${CONTENT_MAX_LENGTH} characters`,
      );
    }

    return new TradeMessage({
      id:                uuidv4(),
      tradeId:           props.tradeId.trim(),
      authorId:          props.authorId.trim(),
      authorType:        props.authorType,
      content:           props.content.trim(),
      isDisputeEvidence: props.isDisputeEvidence ?? false,
      metadata:          props.metadata ? Object.freeze({ ...props.metadata }) : null,
      createdAt:         new Date(),
    });
  }

  /**
   * Reconstitute from persistence. No validation — data is trusted.
   */
  static reconstitute(snapshot: TradeMessageSnapshot): TradeMessage {
    return new TradeMessage(snapshot);
  }

  // ─── Accessors ─────────────────────────────────────────────────────────────

  get id():                string                                 { return this._id; }
  get tradeId():           string                                 { return this._tradeId; }
  get authorId():          string                                 { return this._authorId; }
  get authorType():        MessageAuthorType                      { return this._authorType; }
  get content():           string                                 { return this._content; }
  get isDisputeEvidence(): boolean                                { return this._isDisputeEvidence; }
  get metadata():          Readonly<Record<string, unknown>> | null { return this._metadata; }
  get createdAt():         Date                                   { return new Date(this._createdAt.getTime()); }

  // ─── Persistence ──────────────────────────────────────────────────────────

  toSnapshot(): TradeMessageSnapshot {
    return {
      id:                this._id,
      tradeId:           this._tradeId,
      authorId:          this._authorId,
      authorType:        this._authorType,
      content:           this._content,
      isDisputeEvidence: this._isDisputeEvidence,
      metadata:          this._metadata,
      createdAt:         new Date(this._createdAt.getTime()),
    };
  }
}
