/**
 * ┌────────────────────────────────────────────────────────────────────────────┐
 * │  ⚠️  This interface enables dual-write. Read DualWriteModels.ts warnings. │
 * └────────────────────────────────────────────────────────────────────────────┘
 *
 * IDualWriteStrategy — abstracts the write operation for a specific entity
 * type so the DualWriteOrchestrator can execute it against both systems.
 *
 * Implementations must:
 *   - Execute the write against exactly one system (primary or secondary)
 *   - Return the write result on success
 *   - Throw on failure (the orchestrator catches and logs)
 *   - Be side-effect-free beyond the write itself (no event dispatch, etc.)
 *
 * @typeParam TInput  The write payload (e.g. a snapshot, command, or entity).
 * @typeParam TResult The result of a successful write (e.g. confirmation ID).
 */
export interface IDualWriteStrategy<TInput, TResult> {
  /**
   * Write to the primary system (new platform).
   *
   * This is the source of truth. If this fails, the entire operation fails.
   * The orchestrator does NOT attempt the secondary write when primary fails.
   */
  writePrimary(input: TInput): Promise<TResult>;

  /**
   * Write to the secondary system (legacy).
   *
   * This is best-effort. Failure is logged but does NOT fail the operation.
   * The caller receives the primary result regardless.
   *
   * ⚠️  Do NOT assume this always succeeds. Design for partial failure.
   */
  writeSecondary(input: TInput): Promise<TResult>;
}
