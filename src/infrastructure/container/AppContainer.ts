import { ITradeRepository } from '../../domains/trade/domain/repository/ITradeRepository';
import { IPaymentRequestRepository } from '../../domains/payment/domain/repository/IPaymentRequestRepository';
import { IPaymentIdempotencyRepository } from '../../domains/payment/domain/repository/IPaymentIdempotencyRepository';
import { IWalletRepository } from '../../domains/wallet/domain/repository/IWalletRepository';
import { IWalletReservationRepository } from '../../domains/wallet/domain/repository/IWalletReservationRepository';
import { IRiskLogRepository } from '../../domains/risk/domain/repository/IRiskLogRepository';
import { GetTradeUseCase } from '../../domains/trade/application/use-cases/GetTradeUseCase';
import { GetWalletBalanceUseCase } from '../../domains/wallet/application/use-cases/GetWalletBalanceUseCase';
import { CommitReservedWalletAmountUseCase } from '../../domains/wallet/application/use-cases/CommitReservedWalletAmountUseCase';
import { ReleaseReservedWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReleaseReservedWalletAmountUseCase';
import { ReserveWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReserveWalletAmountUseCase';
import { PaymentIdempotencyService } from '../../domains/payment/application/services/PaymentIdempotencyService';
import { PaymentGatewayResolver } from '../../domains/payment/application/services/PaymentGatewayResolver';
import { MileagePaymentGateway } from '../../domains/payment/infrastructure/gateways/MileagePaymentGateway';
import { ExternalPaymentGateway } from '../../domains/payment/infrastructure/gateways/ExternalPaymentGateway';
import { WalletPaymentPortAdapter } from '../../domains/payment/infrastructure/adapters/WalletPaymentPortAdapter';
import { RuleEngineRiskCheckService } from '../../domains/risk/application/services/RuleEngineRiskCheckService';
import { ExceptionUserBypassRule } from '../../domains/risk/domain/rules/ExceptionUserBypassRule';
import { BlockedEntityRule } from '../../domains/risk/domain/rules/BlockedEntityRule';
import { InMemoryRiskLogRepository } from '../../domains/risk/infrastructure/persistence/InMemoryRiskLogRepository';
import { InitiateBuyRequestUseCase } from '../../application/use-cases/InitiateBuyRequestUseCase';
import { ProcessPaymentUseCase } from '../../application/use-cases/ProcessPaymentUseCase';
import { CompleteTradeUseCase } from '../../application/use-cases/CompleteTradeUseCase';
import { TradeCompletionOrchestrationService } from '../../application/services/TradeCompletionOrchestrationService';
import { CancelTradeUseCase } from '../../application/use-cases/CancelTradeUseCase';
import { TradeCancellationOrchestrationService } from '../../application/services/TradeCancellationOrchestrationService';
import { TradeRefundDispatcher } from '../../application/refund/TradeRefundDispatcher';
import { MileageRefundHandler } from '../../application/refund/MileageRefundHandler';
import { ExternalPgRefundHandler } from '../../application/refund/ExternalPgRefundHandler';
import { InMemoryTradeRepository } from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryPaymentRequestRepository } from '../../domains/payment/infrastructure/persistence/InMemoryPaymentRequestRepository';
import { InMemoryPaymentIdempotencyRepository } from '../../domains/payment/infrastructure/persistence/InMemoryPaymentIdempotencyRepository';
import { InMemoryWalletRepository } from '../../domains/wallet/infrastructure/persistence/InMemoryWalletRepository';
import { InMemoryWalletReservationRepository } from '../../domains/wallet/infrastructure/persistence/InMemoryWalletReservationRepository';
import { InMemoryOperationIdempotencyStore } from '../idempotency/InMemoryOperationIdempotencyStore';
import { InMemoryNotificationLogRepository } from '../../domains/notification/infrastructure/persistence/InMemoryNotificationLogRepository';
import { ChannelRoutingNotificationSender } from '../../domains/notification/application/services/ChannelRoutingNotificationSender';
import { DevSmsSender } from '../../domains/notification/infrastructure/senders/DevSmsSender';
import { StubBiztalkSender } from '../../domains/notification/infrastructure/senders/StubBiztalkSender';
import { StubNotificationRecipientResolver } from '../../domains/notification/infrastructure/resolvers/StubNotificationRecipientResolver';
import { TradeCompletedNotificationHandler } from '../../domains/notification/application/handlers/TradeCompletedNotificationHandler';
import { TradeCancelledNotificationHandler } from '../../domains/notification/application/handlers/TradeCancelledNotificationHandler';
import { InProcessEventBus } from '../../shared/infrastructure/events/InProcessEventBus';
import { INotificationLogRepository } from '../../domains/notification/domain/repository/INotificationLogRepository';
import { logger } from '../logging/Logger';
import { GetAdminTradeDetailUseCase }       from '../../application/admin/use-cases/GetAdminTradeDetailUseCase';
import { GetAdminPaymentDetailUseCase }     from '../../application/admin/use-cases/GetAdminPaymentDetailUseCase';
import { GetAdminWalletDetailUseCase }      from '../../application/admin/use-cases/GetAdminWalletDetailUseCase';
import { GetAdminReservationDetailUseCase } from '../../application/admin/use-cases/GetAdminReservationDetailUseCase';

// ─── Container interface ──────────────────────────────────────────────────────

/**
 * AppContainer — the full dependency graph for the application.
 *
 * Exposes repositories (for test seeding and health checks) plus the
 * cross-domain use cases consumed by HTTP controllers.
 *
 * Implementations:
 *   InMemoryContainer — all in-memory fakes (Phase 1, integration tests)
 *   KnexContainer     — Knex-backed repositories (Phase 2, production)
 *
 * Controllers depend on use cases only. Repositories are exposed so that:
 *   - Integration tests can seed state directly.
 *   - Health checks can verify repo connectivity.
 *   - The composition root can wire cross-domain use cases to shared repos.
 */
export interface AppContainer {
  // ─── Repositories (exposed for seeding + health) ─────────────────────────
  readonly tradeRepo:       ITradeRepository;
  readonly paymentRepo:     IPaymentRequestRepository;
  readonly idempotencyRepo: IPaymentIdempotencyRepository;
  readonly walletRepo:              IWalletRepository;
  readonly walletReservationRepo:  IWalletReservationRepository;
  /** Risk decision log — exposed for integration test inspection. */
  readonly riskLogRepo:          IRiskLogRepository;
  /** Notification log — exposed for integration test inspection. */
  readonly notificationLogRepo:  INotificationLogRepository;

  // ─── Domain use cases (consumed by Trade / Wallet controllers) ───────────
  readonly getTradeUseCase:           GetTradeUseCase;
  readonly getWalletBalanceUseCase:   GetWalletBalanceUseCase;

  // ─── Cross-domain use cases (consumed by cross-domain controllers) ────────
  readonly initiateUseCase:           InitiateBuyRequestUseCase;
  readonly processPaymentUseCase:     ProcessPaymentUseCase;
  /** Used by CompleteTradeController — POST /api/v1/trades/:id/complete */
  readonly completeTradeUseCase:      CompleteTradeUseCase;
  /** Used by CancelTradeController  — POST /api/v1/trades/:id/cancel  */
  readonly cancelTradeUseCase:        CancelTradeUseCase;

  // ─── Admin read use cases (consumed by AdminController) ──────────────────
  readonly getAdminTradeDetailUseCase:       GetAdminTradeDetailUseCase;
  readonly getAdminPaymentDetailUseCase:     GetAdminPaymentDetailUseCase;
  readonly getAdminWalletDetailUseCase:      GetAdminWalletDetailUseCase;
  readonly getAdminReservationDetailUseCase: GetAdminReservationDetailUseCase;
}

// ─── In-memory implementation ─────────────────────────────────────────────────

/**
 * InMemoryContainer — fully wires the application dependency graph using
 * in-memory repositories.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Phase 1 production: boots the app without any database.
 *   Integration tests:  gives tests direct repo access so they can seed state
 *                       without going through the API.
 *
 * ─── Wiring order ─────────────────────────────────────────────────────────────
 *
 *   1. Repositories (no dependencies)
 *   2. Single-domain use cases (depend on repos)
 *   3. Adapters that bridge domains (Wallet port adapter)
 *   4. Gateways + resolver (depend on adapters)
 *   5. Refund handlers + dispatcher (depend on wallet use cases)
 *   6. Risk service (depends on risk log repo)
 *   7. Notification senders + event bus (depend on notification log repo)
 *   8. Cross-domain use cases (depend on repos + gateways + risk service + bus)
 *
 * ─── Invariant ────────────────────────────────────────────────────────────────
 *
 *   Every class is instantiated exactly once and shared. No singleton state
 *   leaks between tests because each test creates its own InMemoryContainer.
 */
export class InMemoryContainer implements AppContainer {
  // ─── 1. Repositories ──────────────────────────────────────────────────────
  readonly tradeRepo            = new InMemoryTradeRepository();
  readonly paymentRepo          = new InMemoryPaymentRequestRepository();
  readonly idempotencyRepo      = new InMemoryPaymentIdempotencyRepository();
  readonly walletRepo              = new InMemoryWalletRepository();
  readonly walletReservationRepo  = new InMemoryWalletReservationRepository();
  readonly riskLogRepo            = new InMemoryRiskLogRepository();
  readonly notificationLogRepo  = new InMemoryNotificationLogRepository();

  // ─── 2. Single-domain use cases ───────────────────────────────────────────
  readonly getTradeUseCase         = new GetTradeUseCase(this.tradeRepo);
  readonly getWalletBalanceUseCase = new GetWalletBalanceUseCase(this.walletRepo);

  private readonly _commitUseCase  = new CommitReservedWalletAmountUseCase(this.walletRepo);
  private readonly _releaseUseCase = new ReleaseReservedWalletAmountUseCase(this.walletRepo);
  private readonly _reserveUseCase = new ReserveWalletAmountUseCase(this.walletRepo);

  private readonly _idempotencyService = new PaymentIdempotencyService(this.idempotencyRepo);

  // ─── 3. Port adapters (cross-domain bridges) ──────────────────────────────
  private readonly _walletPaymentPort = new WalletPaymentPortAdapter(
    this._commitUseCase,
    this._releaseUseCase,
  );

  // ─── 4. Payment gateways + resolver ───────────────────────────────────────
  private readonly _gatewayResolver = (() => {
    const resolver = new PaymentGatewayResolver();
    resolver.register(new MileagePaymentGateway(this._walletPaymentPort));
    resolver.register(new ExternalPaymentGateway());
    return resolver;
  })();

  // ─── 5. Refund handlers + dispatcher ──────────────────────────────────────
  //
  // The TradeRefundDispatcher routes refund attempts by PaymentMethod.
  // Phase 2: add new handlers here as new payment methods are supported.
  private readonly _refundDispatcher = (() => {
    const dispatcher = new TradeRefundDispatcher();
    dispatcher.register(new MileageRefundHandler(this._releaseUseCase));
    dispatcher.register(new ExternalPgRefundHandler());
    return dispatcher;
  })();

  // ─── 6. Risk service ──────────────────────────────────────────────────────
  //
  // RuleEngineRiskCheckService evaluates an ordered rule list and logs every
  // decision. Rules are configured here — adding a new rule requires only a
  // new entry in this array; no changes to InitiateBuyRequestUseCase or any
  // caller are required.
  //
  // Current rules (Phase 1 — empty sets, passthrough behaviour):
  //   1. ExceptionUserBypassRule  — ALLOW for explicitly trusted user IDs.
  //   2. BlockedEntityRule        — BLOCK for banned users / trade types.
  //
  // Phase 2: populate these sets from a DB-backed repository, or add new
  // IRiskRule implementations (e.g. VelocityRule, AmountThresholdRule).
  private readonly _riskCheckService = new RuleEngineRiskCheckService(
    [
      new ExceptionUserBypassRule(new Set<string>()),
      new BlockedEntityRule(new Set<string>(), new Set()),
    ],
    this.riskLogRepo,
  );

  // ─── 7. Notification sender + event bus ───────────────────────────────────
  //
  // Phase 1: all senders are stubs (no real provider calls).
  //
  // The ChannelRoutingNotificationSender routes by message.channel.
  // Both SMS and Biztalk are registered so either channel can be used by
  // handlers without changes to the bus or use-case layer.
  //
  // InProcessEventBus dispatches synchronously in-process.
  // Per-handler errors are caught and logged; they never propagate to the
  // use case or HTTP response.
  private readonly _notificationSender = (() => {
    const sender = new ChannelRoutingNotificationSender();
    // DevSmsSender: logs every outgoing SMS via the application logger.
    // Replace with a real provider (NcpSmsSender, etc.) for staging/production.
    sender.register(new DevSmsSender(logger));
    sender.register(new StubBiztalkSender());
    return sender;
  })();

  private readonly _recipientResolver = new StubNotificationRecipientResolver();

  private readonly _eventBus = (() => {
    const bus = new InProcessEventBus();
    bus.register(
      new TradeCompletedNotificationHandler(
        this._notificationSender,
        this.notificationLogRepo,
        this._recipientResolver,
      ),
    );
    bus.register(
      new TradeCancelledNotificationHandler(
        this._notificationSender,
        this.notificationLogRepo,
        this._recipientResolver,
      ),
    );
    return bus;
  })();

  // ─── 8. Cross-domain use cases ────────────────────────────────────────────
  readonly initiateUseCase = new InitiateBuyRequestUseCase(
    this.tradeRepo,
    this.paymentRepo,
    this._idempotencyService,
    this._riskCheckService,
  );

  private readonly _operationIdempotencyStore = new InMemoryOperationIdempotencyStore();

  readonly processPaymentUseCase = new ProcessPaymentUseCase(
    this.tradeRepo,
    this.paymentRepo,
    this._gatewayResolver,
    this._reserveUseCase,
    this._releaseUseCase,
    this._riskCheckService,
    undefined, // logger
    this._operationIdempotencyStore,
  );

  private readonly _tradeCompletionOrchestration = new TradeCompletionOrchestrationService(
    this.tradeRepo,
    this._commitUseCase,
  );

  readonly completeTradeUseCase = new CompleteTradeUseCase(
    this._tradeCompletionOrchestration,
    this._eventBus,
  );

  private readonly _tradeCancellationOrchestration = new TradeCancellationOrchestrationService(
    this.tradeRepo,
    this.paymentRepo,
    this._refundDispatcher,
  );

  readonly cancelTradeUseCase = new CancelTradeUseCase(
    this._tradeCancellationOrchestration,
    this._eventBus,
  );

  // ─── 9. Admin read use cases ─────────────────────────────────────────────
  //
  // Read-only; no writes, no events. Each wraps a single repository read.
  // Wired last because they depend only on repositories (already constructed).
  readonly getAdminTradeDetailUseCase       = new GetAdminTradeDetailUseCase(this.tradeRepo);
  readonly getAdminPaymentDetailUseCase     = new GetAdminPaymentDetailUseCase(this.paymentRepo);
  readonly getAdminWalletDetailUseCase      = new GetAdminWalletDetailUseCase(this.walletRepo);
  readonly getAdminReservationDetailUseCase = new GetAdminReservationDetailUseCase(this.walletRepo);
}
