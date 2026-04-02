import { ConcurrencyConflictException } from '../../../../shared/domain/exceptions/DomainException';

/**
 * WalletOperationRetry — retries a wallet operation on optimistic
 * locking conflict.
 *
 * When two concurrent requests modify the same wallet, one will fail
 * with ConcurrencyConflictException. This wrapper retries the full
 * load → mutate → save cycle up to `maxAttempts` times.
 *
 * ─── Why full retry ───────────────────────────────────────────────────────────
 *
 *   On conflict, the wallet must be re-loaded from the repository to get
 *   the current version. The mutation is then re-applied to the fresh state.
 *   Partial retry (just re-saving) would use stale balance data.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 *   const result = await walletRetry(async () => {
 *     const wallet = await walletRepo.findById(walletId);
 *     wallet.reserve(resId, amount, ref, expiresAt, corrId);
 *     await walletRepo.save(wallet);
 *     return wallet;
 *   });
 */
export async function walletRetry<T>(
  operation:   () => Promise<T>,
  maxAttempts: number = 3,
): Promise<T> {
  let lastError: Error | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      if (err instanceof ConcurrencyConflictException && attempt < maxAttempts) {
        lastError = err;
        continue; // Retry with fresh load.
      }
      throw err; // Non-retryable error or max attempts exhausted.
    }
  }

  throw lastError!; // Should not reach here, but satisfy TS.
}
