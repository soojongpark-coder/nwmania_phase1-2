import { Trade }                from '../../domains/trade/domain/entities/Trade.entity';
import { TradeState }           from '../../domains/trade/domain/enums/TradeState.enum';
import { ITradeRepository }     from '../../domains/trade/domain/repository/ITradeRepository';
import { ILogger }              from '../../infrastructure/logging/Logger';
import { NULL_LOGGER }          from '../../infrastructure/logging/NullLogger';
import { ITimeoutPolicy }       from './ITimeoutPolicy';
import { IScheduledJob, ScheduledJobRunResult } from './IScheduledJob';

/**
 * Configuration for a single timeout rule within the job runner.
 *
 * Maps a policy to the set of trade states it should scan and the
 * action to take when a trade times out.
 */
export interface TimeoutRule {
  /** The policy that checks eligibility and deadline. */
  readonly policy: ITimeoutPolicy<Trade>;

  /** Trade states to scan for this rule. */
  readonly scanStates: readonly TradeState[];

  /**
   * The action to perform when a trade times out.
   *
   * Called with the trade (already loaded) and a correlationId.
   * The action should mutate the trade through domain methods
   * (e.g. trade.expire(), trade.cancel()) and save it.
   *
   * Must NOT throw — return false on failure instead.
   */
  readonly action: (trade: Trade, correlationId: string) => Promise<boolean>;
}

/**
 * TradeTimeoutJobRunner — scheduled job that scans trades and applies
 * timeout transitions based on configured rules.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   The runner is generic — it doesn't know which specific timeout it's
 *   enforcing. That knowledge lives in the TimeoutRule's policy and action.
 *   This makes it easy to add new timeout types by defining a new rule.
 *
 * ─── Flow per run ─────────────────────────────────────────────────────────────
 *
 *   For each configured rule:
 *     1. Query trades in the rule's scanStates (via repo.findByState)
 *     2. For each trade, check the policy
 *     3. If TIMED_OUT, call the rule's action
 *     4. Track success / skip / failure counts
 *
 * ─── Idempotency ──────────────────────────────────────────────────────────────
 *
 *   Already-transitioned trades are skipped (policy returns NOT_ELIGIBLE).
 *   Running the job twice is always safe.
 *
 * @example
 * const runner = new TradeTimeoutJobRunner(tradeRepo, [
 *   {
 *     policy:     new PaymentTimeoutPolicy(),
 *     scanStates: [TradeState.PENDING, TradeState.IN_PAYMENT, TradeState.PAYMENT_FAILED],
 *     action:     async (trade, corr) => {
 *       trade.expire(corr);
 *       await tradeRepo.save(trade);
 *       return true;
 *     },
 *   },
 *   {
 *     policy:     new SellerResponseTimeoutPolicy(),
 *     scanStates: [TradeState.WAITING_SELLER],
 *     action:     async (trade, corr) => {
 *       trade.cancel('Seller did not respond within the allowed timeframe', corr);
 *       await tradeRepo.save(trade);
 *       return true;
 *     },
 *   },
 * ]);
 *
 * const result = await runner.run();
 * console.log(`Transitioned ${result.transitioned} trades`);
 */
export class TradeTimeoutJobRunner implements IScheduledJob {
  readonly jobName = 'trade_timeout';

  private readonly _tradeRepo: ITradeRepository;
  private readonly _rules:     readonly TimeoutRule[];
  private readonly _logger:    ILogger;
  private readonly _batchLimit: number;

  constructor(
    tradeRepo:  ITradeRepository,
    rules:      readonly TimeoutRule[],
    logger:     ILogger = NULL_LOGGER,
    batchLimit: number  = 100,
  ) {
    this._tradeRepo  = tradeRepo;
    this._rules      = rules;
    this._logger     = logger;
    this._batchLimit = batchLimit;
  }

  async run(): Promise<ScheduledJobRunResult> {
    const start = Date.now();
    let scanned      = 0;
    let transitioned = 0;
    let skipped      = 0;
    let failed       = 0;
    const errors: { entityId: string; message: string }[] = [];

    const correlationId = `timeout-job-${Date.now()}`;

    for (const rule of this._rules) {
      // Collect trades from all scan states for this rule.
      const trades: Trade[] = [];
      for (const state of rule.scanStates) {
        const batch = await this._tradeRepo.findByState(state, this._batchLimit);
        trades.push(...batch);
      }

      for (const trade of trades) {
        scanned++;

        const result = rule.policy.check(trade);

        if (result.status === 'TIMED_OUT') {
          try {
            const success = await rule.action(trade, correlationId);
            if (success) {
              transitioned++;
              this._logger.info?.(`[${this.jobName}] ${rule.policy.policyName}: transitioned trade ${trade.id.value}`, {});
            } else {
              failed++;
              errors.push({ entityId: trade.id.value, message: `${rule.policy.policyName}: action returned false` });
            }
          } catch (err) {
            failed++;
            const message = err instanceof Error ? err.message : String(err);
            errors.push({ entityId: trade.id.value, message: `${rule.policy.policyName}: ${message}` });
            this._logger.error?.(`[${this.jobName}] ${rule.policy.policyName}: failed for trade ${trade.id.value}: ${message}`, {});
          }
        } else {
          skipped++;
        }
      }
    }

    const durationMs = Date.now() - start;

    return {
      jobName: this.jobName,
      scanned,
      transitioned,
      skipped,
      failed,
      errors,
      durationMs,
    };
  }
}
