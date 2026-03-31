import { Request, Response } from 'express';
import { HealthService } from './HealthService';

/**
 * Health check controller.
 *
 * GET /health       → liveness probe  (always 200 while process is alive)
 * GET /health/ready → readiness probe (200 = ready, 503 = not ready)
 *
 * These endpoints are intentionally unauthenticated so that orchestrators
 * and load balancers can reach them without credentials.
 *
 * Response shape follows the ApiResponse envelope for consistency but
 * the health payload is its own HealthReport type.
 */
export class HealthController {
  constructor(private readonly _healthService: HealthService) {}

  async liveness(req: Request, res: Response): Promise<void> {
    const report = await this._healthService.liveness();
    res.status(200).json({ success: true, data: report });
  }

  async readiness(req: Request, res: Response): Promise<void> {
    const report = await this._healthService.readiness();
    const httpStatus = report.status === 'unavailable' ? 503 : 200;
    res.status(httpStatus).json({ success: httpStatus === 200, data: report });
  }
}
