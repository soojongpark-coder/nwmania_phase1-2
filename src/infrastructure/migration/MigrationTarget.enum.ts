/**
 * MigrationTarget — where an entity should be processed.
 *
 *   NEW_PLATFORM    — process on the new Itemmania platform
 *   LEGACY_PLATFORM — process on the legacy system
 *   DUAL_WRITE      — write to both (consistency verification phase)
 */
export enum MigrationTarget {
  NEW_PLATFORM    = 'NEW_PLATFORM',
  LEGACY_PLATFORM = 'LEGACY_PLATFORM',
  DUAL_WRITE      = 'DUAL_WRITE',
}
