import { Request, Response, NextFunction } from 'express';
import { CreateListingUseCase }            from '../../application/use-cases/CreateListingUseCase';
import { CreateListingRequestSchema }      from '../../application/dtos/CreateListingRequest.dto';
import { ApiResponse }                     from '../../../../shared/http/ApiResponse';
import { ValidationException }             from '../../../../shared/domain/exceptions/ApplicationException';
import { RequestContext }                  from '../../../../infrastructure/context/RequestContext';

/**
 * ListingController — HTTP adapter for the Listing domain.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Parse and validate the HTTP request body using the Zod schema.
 *   2. Map validated input to the use case request DTO.
 *   3. Call the appropriate use case.
 *   4. Map the Result to an HTTP response using the ApiResponse envelope.
 *   5. Forward unexpected errors to the global error handler via next(err).
 *
 * ─── What this controller does NOT do ────────────────────────────────────────
 *
 *   - No business logic.
 *   - No direct repository access.
 *   - No domain model references beyond the DTO types.
 *   - No authentication/authorisation — handled by middleware.
 *
 * ─── Authentication note ──────────────────────────────────────────────────────
 *
 *   In Phase 2, `sellerId` is accepted from the request body to allow
 *   integration testing without an auth layer in place.
 *
 *   Phase 3 migration path:
 *     1. Add JWT middleware that populates `req.user.id`.
 *     2. Remove `sellerId` from `CreateListingRequestSchema`.
 *     3. Replace `parsed.data` with `{ ...parsed.data, sellerId: req.user.id }`.
 *
 * ─── Route registration ───────────────────────────────────────────────────────
 *
 *   Mount via the listing router (listing.router.ts):
 *     router.post('/', (req, res, next) => controller.createListing(req, res, next));
 *
 *   Full path: POST /api/v1/listings
 */
export class ListingController {
  constructor(private readonly _createListing: CreateListingUseCase) {}

  /**
   * POST /api/v1/listings
   *
   * Creates a new listing and immediately makes it ACTIVE.
   *
   * ─── Request body ─────────────────────────────────────────────────────────
   *
   * {
   *   "sellerId":    "usr_abc",
   *   "gameCode":    "BDO",
   *   "productType": "GAME_ITEM",
   *   "title":       "Sharp Kzarka Longsword +15",
   *   "price":       50000,
   *   "currency":    "KRW",
   *   "quantity":    1
   * }
   *
   * ─── Success (201) ────────────────────────────────────────────────────────
   *
   * {
   *   "success": true,
   *   "data": {
   *     "listingId":   "550e8400-e29b-41d4-a716-446655440000",
   *     "sellerId":    "usr_abc",
   *     "gameCode":    "BDO",
   *     "productType": "GAME_ITEM",
   *     "title":       "Sharp Kzarka Longsword +15",
   *     "price":       50000,
   *     "currency":    "KRW",
   *     "quantity":    1,
   *     "status":      "ACTIVE",
   *     "createdAt":   "2024-06-01T09:00:00.000Z"
   *   }
   * }
   *
   * ─── Failure (400) — validation error ────────────────────────────────────
   *
   * {
   *   "success": false,
   *   "data": null,
   *   "error": {
   *     "code":    "VALIDATION_ERROR",
   *     "message": "Invalid request body",
   *     "details": {
   *       "price":    ["price must be greater than 0"],
   *       "quantity": ["quantity must be greater than 0"]
   *     }
   *   }
   * }
   *
   * ─── Failure (422) — domain invariant violation ───────────────────────────
   *
   * {
   *   "success": false,
   *   "data": null,
   *   "error": {
   *     "code":    "DOMAIN_INVARIANT",
   *     "message": "..."
   *   }
   * }
   */
  async createListing(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      // ─── 1. Parse and validate the request body ──────────────────────────
      const parsed = CreateListingRequestSchema.safeParse(req.body);

      if (!parsed.success) {
        const details = parsed.error.flatten()
          .fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid request body', details);
      }

      // ─── 1b. Override sellerId from authenticated session ──────────────
      const authenticatedUserId = RequestContext.getUserId();
      const requestData = {
        ...parsed.data,
        sellerId: authenticatedUserId ?? parsed.data.sellerId,
      };

      // ─── 2. Execute the use case ─────────────────────────────────────────
      const result = await this._createListing.execute(requestData);

      // ─── 3. Map Result to HTTP response ──────────────────────────────────
      //
      // Under normal schema-validated input, result.isFailure should not occur
      // in Phase 2 (no application-level guards yet). It is handled defensively
      // here so the controller does not silently swallow future guard failures.
      if (result.isFailure) {
        const err = result.error;
        res
          .status((err as { httpStatus?: number }).httpStatus ?? 400)
          .json(ApiResponse.error(
            (err as { code?: string }).code ?? 'ERROR',
            err.message,
          ));
        return;
      }

      res.status(201).json(ApiResponse.ok(result.value));
    } catch (err) {
      // Forward domain exceptions and unexpected errors to the global
      // error handler (errorHandler middleware in app.ts).
      next(err);
    }
  }
}
