/**
 * Index type — the kind of database index being recommended.
 *
 *   BTREE      — standard sorted index (equality, range, ordering)
 *   GIN        — generalized inverted index (JSONB, array, full-text)
 *   HASH       — hash index (equality only, no range, no ordering)
 *   COMPOSITE  — multi-column BTREE (prefix queries, covered index)
 *   PARTIAL    — filtered BTREE (WHERE clause, smaller index size)
 *   UNIQUE     — unique constraint index
 */
export type IndexType = 'BTREE' | 'GIN' | 'HASH' | 'COMPOSITE' | 'PARTIAL' | 'UNIQUE';

/**
 * Priority of an index recommendation.
 *
 *   CRITICAL — query cannot perform without this index (full table scan)
 *   HIGH     — significant performance impact; should be created at launch
 *   MEDIUM   — noticeable improvement; create when load increases
 *   LOW      — marginal improvement; defer until benchmarked
 */
export type IndexPriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

/**
 * IndexRecommendation — a structured suggestion for a database index.
 *
 * Produced by the IndexPlanningService. Not a migration — just a
 * recommendation document for the DBA or migration author.
 */
export interface IndexRecommendation {
  /** Which domain this index serves. */
  readonly domain: string;

  /** The database table this index applies to. */
  readonly table: string;

  /** Suggested index name (following naming convention). */
  readonly indexName: string;

  /** The columns (in order) included in the index. */
  readonly columns: readonly string[];

  /** The index type. */
  readonly type: IndexType;

  /** Priority for creation. */
  readonly priority: IndexPriority;

  /** The query pattern this index optimizes. */
  readonly queryPattern: string;

  /** Why this index is needed. */
  readonly rationale: string;

  /**
   * Optional WHERE clause for PARTIAL indexes.
   * Example: "status = 'ACTIVE'"
   */
  readonly partialFilter?: string;

  /**
   * Approximate SQL DDL for reference.
   * Not for direct execution — review and adapt per environment.
   */
  readonly ddlHint: string;

  /**
   * Estimated table size category to help prioritize.
   *   'SMALL'  — < 10K rows (index may not help much)
   *   'MEDIUM' — 10K–1M rows
   *   'LARGE'  — > 1M rows (index critical for performance)
   */
  readonly estimatedTableSize: 'SMALL' | 'MEDIUM' | 'LARGE';
}

/**
 * IndexPlan — a complete set of recommendations for one or more domains.
 */
export interface IndexPlan {
  /** All recommendations, grouped by domain. */
  readonly recommendations: readonly IndexRecommendation[];

  /** Summary stats. */
  readonly summary: {
    readonly totalRecommendations: number;
    readonly criticalCount:        number;
    readonly highCount:            number;
    readonly mediumCount:          number;
    readonly lowCount:             number;
    readonly domains:              readonly string[];
  };

  /** ISO 8601 — when this plan was generated. */
  readonly generatedAt: string;
}
