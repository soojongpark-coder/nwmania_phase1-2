import { DualWriteOutcome, DualWriteOperationDescriptor } from './DualWriteModels';

/**
 * DualWriteReconciliationEntry — a single reconciliation record produced
 * when a dual-write operation has a partial failure (primary succeeded,
 * secondary failed).
 *
 * These entries feed the reconciliation report so operators can identify
 * and fix inconsistencies between systems.
 */
export interface DualWriteReconciliationEntry {
  readonly reconciliationId: string;
  readonly operationId:      string;
  readonly operationName:    string;
  readonly entityType:       string;
  readonly entityId:         string;
  readonly correlationId:    string;

  readonly primaryStatus:    string;
  readonly secondaryStatus:  string;
  readonly secondaryError:   string;
  readonly retryAttempts:    number;
  readonly retrySucceeded:   boolean;

  /** 'NEEDS_RECONCILIATION' if secondary failed after retries, 'RESOLVED' if retry succeeded. */
  readonly status:           'NEEDS_RECONCILIATION' | 'RESOLVED';

  readonly createdAt:        string;
}

/**
 * IDualWriteReconciliationLog — append-only store for reconciliation entries.
 */
export interface IDualWriteReconciliationLog {
  save(entry: DualWriteReconciliationEntry): Promise<void>;
  findByEntityId(entityId: string): Promise<DualWriteReconciliationEntry[]>;
  findByStatus(status: 'NEEDS_RECONCILIATION' | 'RESOLVED'): Promise<DualWriteReconciliationEntry[]>;
  findAll(): Promise<DualWriteReconciliationEntry[]>;
}

/**
 * DualWriteReconciliationReport — summary of reconciliation state.
 */
export interface DualWriteReconciliationReport {
  readonly totalEntries:           number;
  readonly needsReconciliation:    number;
  readonly resolved:               number;
  readonly entries:                readonly DualWriteReconciliationEntry[];
  readonly generatedAt:            string;
}

/**
 * InMemoryDualWriteReconciliationLog — test double.
 */
export class InMemoryDualWriteReconciliationLog implements IDualWriteReconciliationLog {
  readonly _store: DualWriteReconciliationEntry[] = [];

  async save(entry: DualWriteReconciliationEntry): Promise<void> {
    this._store.push(Object.freeze(entry));
  }

  async findByEntityId(entityId: string): Promise<DualWriteReconciliationEntry[]> {
    return this._store.filter((e) => e.entityId === entityId);
  }

  async findByStatus(status: 'NEEDS_RECONCILIATION' | 'RESOLVED'): Promise<DualWriteReconciliationEntry[]> {
    return this._store.filter((e) => e.status === status);
  }

  async findAll(): Promise<DualWriteReconciliationEntry[]> {
    return [...this._store];
  }

  get size(): number { return this._store.length; }
  clear(): void { this._store.length = 0; }
}
