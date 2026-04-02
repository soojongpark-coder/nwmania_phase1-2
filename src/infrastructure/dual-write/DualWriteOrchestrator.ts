import { v4 as uuidv4 }        from 'uuid';
import { ILogger }              from '../logging/Logger';
import { NULL_LOGGER }          from '../logging/NullLogger';
import { IFeatureFlagService }  from '../feature-flags/IFeatureFlagService';
import { IDualWriteStrategy }   from './IDualWriteStrategy';
import {
  DualWriteTarget,
  DualWriteAttempt,
  DualWriteOutcome,
  DualWriteOperationDescriptor,
}                               from './DualWriteModels';
import {
  IDualWriteReconciliationLog,
  DualWriteReconciliationEntry,
}                               from './DualWriteReconciliation';

/**
 * ┌────────────────────────────────────────────────────────────────────────────┐
 * │                                                                            │
 * │   ⚠️  DUAL-WRITE ORCHESTRATOR — READ ALL WARNINGS IN DualWriteModels.ts   │
 * │                                                                            │
 * │   This orchestrator is the ONLY authorized path for dual-writing.          │
 * │   Any code that writes to both systems without going through this          │
 * │   class is a bug. Search for direct legacy connector writes.               │
 * │                                                                            │
 * │   DEFAULTS:                                                                │
 * │     - Dual-write is OFF by default (feature flag must be explicitly ON)    │
 * │     - Primary (new platform) is ALWAYS written first                       │
 * │     - Secondary (legacy) failure does NOT rollback primary                 │
 * │     - Every attempt is logged (success, failure, skip)                     │
 * │                                                                            │
 * │   FEATURE FLAG:                                                            │
 * │     The flag name is configurable at construction. Default: 'DUAL_WRITE'.  │
 * │     When the flag is OFF, secondary writes are SKIPPED (not attempted).    │
 * │     The primary write always executes regardless of the flag.              │
 * │                                                                            │
 * └────────────────────────────────────────────────────────────────────────────┘
 *
 * @example
 * // In a use case:
 * const outcome = await dualWriteOrchestrator.execute(
 *   tradeStrategy,          // IDualWriteStrategy<TradeSnapshot, void>
 *   tradeSnapshot,          // the write payload
 *   {
 *     operationName:  'trade.create',
 *     entityType:     'trade',
 *     entityId:       trade.id.value,
 *     correlationId:  ctx.correlationId,
 *   },
 * );
 *
 * if (!outcome.primarySucceeded) {
 *   return Result.fail(new InfrastructureException('Primary write failed'));
 * }
 * // Use outcome.primaryResult — never outcome from secondary.
 */
export class DualWriteOrchestrator {
  private readonly _featureFlagService: IFeatureFlagService;
  private readonly _flagName:           string;
  private readonly _logger:             ILogger;
  private readonly _reconLog?:          IDualWriteReconciliationLog;
  private readonly _secondaryRetries:   number;

  constructor(
    featureFlagService: IFeatureFlagService,
    logger:             ILogger = NULL_LOGGER,
    flagName:           string  = 'DUAL_WRITE',
    reconLog?:          IDualWriteReconciliationLog,
    secondaryRetries:   number  = 2,
  ) {
    this._featureFlagService = featureFlagService;
    this._flagName           = flagName;
    this._logger             = logger;
    this._reconLog           = reconLog;
    this._secondaryRetries   = secondaryRetries;
  }

  /**
   * Execute a dual-write operation.
   *
   * 1. Always write to primary (new platform).
   * 2. If dual-write flag is ON, also write to secondary (legacy).
   * 3. Log everything.
   * 4. Return outcome with both attempt results.
   *
   * ⚠️  PRIMARY FAILURE = OPERATION FAILURE.
   *     Secondary failure is logged but does NOT fail the operation.
   */
  async execute<TInput, TResult>(
    strategy:   IDualWriteStrategy<TInput, TResult>,
    input:      TInput,
    descriptor: DualWriteOperationDescriptor,
  ): Promise<DualWriteOutcome<TResult>> {
    const operationId    = uuidv4();
    const dualWriteActive = this._isDualWriteEnabled();

    this._logger.info?.('DualWrite: operation starting', {
      operationId,
      operationName:  descriptor.operationName,
      entityType:     descriptor.entityType,
      entityId:       descriptor.entityId,
      correlationId:  descriptor.correlationId,
      dualWriteActive,
    });

    // ─── 1. Primary write (always) ──────────────────────────────────────

    const primary = await this._attemptWrite(
      DualWriteTarget.PRIMARY,
      () => strategy.writePrimary(input),
    );

    let primaryResult: TResult | undefined;
    if (primary.status === 'SUCCESS') {
      // Extract result from the closure — re-execute is not needed,
      // we store it during the attempt.
      primaryResult = (primary as any)._result;
    }

    // ─── 2. Secondary write (only if flag ON and primary succeeded) ─────

    let secondary: DualWriteAttempt;

    if (!dualWriteActive) {
      secondary = {
        target:     DualWriteTarget.SECONDARY,
        status:     'SKIPPED',
        durationMs: 0,
      };

      this._logger.info?.('DualWrite: secondary SKIPPED (flag off)', {
        operationId,
        entityId: descriptor.entityId,
      });
    } else if (primary.status !== 'SUCCESS') {
      secondary = {
        target:     DualWriteTarget.SECONDARY,
        status:     'SKIPPED',
        durationMs: 0,
      };

      this._logger.warn?.('DualWrite: secondary SKIPPED (primary failed)', {
        operationId,
        entityId:      descriptor.entityId,
        primaryError:  primary.error,
      });
    } else {
      // Attempt secondary with retries.
      let retryAttempts = 0;
      secondary = await this._attemptWrite(
        DualWriteTarget.SECONDARY,
        () => strategy.writeSecondary(input),
      );

      while (secondary.status === 'FAILED' && retryAttempts < this._secondaryRetries) {
        retryAttempts++;
        this._logger.warn?.('DualWrite: retrying secondary write', {
          operationId,
          entityId: descriptor.entityId,
          attempt:  retryAttempts,
          error:    secondary.error,
        });
        secondary = await this._attemptWrite(
          DualWriteTarget.SECONDARY,
          () => strategy.writeSecondary(input),
        );
      }

      if (secondary.status === 'FAILED') {
        // ⚠️  Secondary failed after all retries — log to reconciliation.
        this._logger.error?.('DualWrite: SECONDARY WRITE FAILED after retries — reconciliation needed', {
          operationId,
          operationName:  descriptor.operationName,
          entityType:     descriptor.entityType,
          entityId:       descriptor.entityId,
          correlationId:  descriptor.correlationId,
          error:          secondary.error,
          retryAttempts,
        });

        // Write reconciliation entry.
        if (this._reconLog) {
          const reconEntry: DualWriteReconciliationEntry = {
            reconciliationId: uuidv4(),
            operationId,
            operationName:    descriptor.operationName,
            entityType:       descriptor.entityType,
            entityId:         descriptor.entityId,
            correlationId:    descriptor.correlationId,
            primaryStatus:    primary.status,
            secondaryStatus:  secondary.status,
            secondaryError:   secondary.error ?? 'unknown',
            retryAttempts,
            retrySucceeded:   false,
            status:           'NEEDS_RECONCILIATION',
            createdAt:        new Date().toISOString(),
          };
          try {
            await this._reconLog.save(reconEntry);
          } catch (logErr) {
            this._logger.error?.('DualWrite: failed to save reconciliation entry', {
              operationId,
              error: logErr instanceof Error ? logErr.message : String(logErr),
            });
          }
        }
      } else if (retryAttempts > 0) {
        // Retry succeeded — log resolved reconciliation.
        this._logger.info?.('DualWrite: secondary succeeded after retry', {
          operationId,
          entityId:      descriptor.entityId,
          retryAttempts,
        });

        if (this._reconLog) {
          const reconEntry: DualWriteReconciliationEntry = {
            reconciliationId: uuidv4(),
            operationId,
            operationName:    descriptor.operationName,
            entityType:       descriptor.entityType,
            entityId:         descriptor.entityId,
            correlationId:    descriptor.correlationId,
            primaryStatus:    primary.status,
            secondaryStatus:  secondary.status,
            secondaryError:   '',
            retryAttempts,
            retrySucceeded:   true,
            status:           'RESOLVED',
            createdAt:        new Date().toISOString(),
          };
          try {
            await this._reconLog.save(reconEntry);
          } catch { /* best-effort */ }
        }
      }
    }

    // ─── 3. Build outcome ───────────────────────────────────────────────

    const outcome: DualWriteOutcome<TResult> = {
      dualWriteActive,
      primary,
      secondary,
      primaryResult,
      bothSucceeded:    primary.status === 'SUCCESS' && secondary.status === 'SUCCESS',
      primarySucceeded: primary.status === 'SUCCESS',
      operationId,
      completedAt:      new Date().toISOString(),
    };

    this._logger.info?.('DualWrite: operation completed', {
      operationId,
      operationName:    descriptor.operationName,
      entityId:         descriptor.entityId,
      primaryStatus:    primary.status,
      secondaryStatus:  secondary.status,
      bothSucceeded:    outcome.bothSucceeded,
      dualWriteActive,
    });

    return outcome;
  }

  // ─── Private ──────────────────────────────────────────────────────────

  private _isDualWriteEnabled(): boolean {
    try {
      return this._featureFlagService.isEnabled(this._flagName as any);
    } catch {
      // If feature flag service fails, default to OFF (safe).
      this._logger.warn?.('DualWrite: feature flag check failed — defaulting to OFF', {
        flagName: this._flagName,
      });
      return false;
    }
  }

  private async _attemptWrite(
    target: DualWriteTarget,
    writeFn: () => Promise<unknown>,
  ): Promise<DualWriteAttempt & { _result?: unknown }> {
    const start = Date.now();
    try {
      const result = await writeFn();
      return {
        target,
        status:     'SUCCESS',
        durationMs: Date.now() - start,
        _result:    result,
      };
    } catch (err) {
      return {
        target,
        status:     'FAILED',
        durationMs: Date.now() - start,
        error:      err instanceof Error ? err.message : String(err),
      };
    }
  }
}
