import { appConfig } from '../config/AppConfig';

export type HealthStatus = 'ok' | 'degraded' | 'unavailable';

export interface ComponentHealth {
  status: HealthStatus;
  /** Optional human-readable detail (e.g. latency, error message). */
  detail?: string;
}

export interface HealthReport {
  status: HealthStatus;
  version: string;
  uptime: number; // seconds since process start
  timestamp: string;
  components: Record<string, ComponentHealth>;
}

/**
 * Health service.
 *
 * Provides two levels of health information:
 *
 * - **Liveness** (`/health`): Is the process alive and accepting requests?
 *   Used by container orchestrators (Kubernetes, ECS) to know when to restart
 *   the pod. Returns 200 as long as the process is running.
 *
 * - **Readiness** (`/health/ready`): Is the process ready to serve traffic?
 *   Used by load balancers and orchestrators to know when to route requests.
 *   Returns 200 only when all required components (DB, etc.) are reachable.
 *   Returns 503 if any required component is unavailable.
 *
 * Add component checks (database, event bus, cache) by registering them with
 * `registerCheck`. Each check is called on every /health/ready request.
 */
export class HealthService {
  private readonly _checks: Map<
    string,
    () => Promise<ComponentHealth>
  > = new Map();

  private readonly _startedAt = Date.now();

  /**
   * Register a named component health check.
   * The check function must resolve (never reject) — errors are caught internally.
   */
  registerCheck(name: string, check: () => Promise<ComponentHealth>): void {
    this._checks.set(name, check);
  }

  /** Liveness: always returns ok as long as the process is running. */
  async liveness(): Promise<HealthReport> {
    return {
      status: 'ok',
      version: appConfig.app.version,
      uptime: Math.floor((Date.now() - this._startedAt) / 1000),
      timestamp: new Date().toISOString(),
      components: {},
    };
  }

  /**
   * Readiness: runs all registered component checks.
   * Overall status is the worst of all component statuses.
   */
  async readiness(): Promise<HealthReport> {
    const components: Record<string, ComponentHealth> = {};

    await Promise.all(
      Array.from(this._checks.entries()).map(async ([name, check]) => {
        try {
          components[name] = await check();
        } catch (err) {
          components[name] = {
            status: 'unavailable',
            detail: err instanceof Error ? err.message : 'Unknown error',
          };
        }
      }),
    );

    const statuses = Object.values(components).map((c) => c.status);
    const overallStatus: HealthStatus = statuses.includes('unavailable')
      ? 'unavailable'
      : statuses.includes('degraded')
        ? 'degraded'
        : 'ok';

    return {
      status: overallStatus,
      version: appConfig.app.version,
      uptime: Math.floor((Date.now() - this._startedAt) / 1000),
      timestamp: new Date().toISOString(),
      components,
    };
  }
}
