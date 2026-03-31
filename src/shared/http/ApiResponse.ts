/**
 * Canonical API response envelope.
 *
 * All HTTP endpoints return one of these shapes so clients have a
 * consistent contract regardless of which domain they are calling.
 *
 * Success:  { success: true,  data: T,         meta?: PaginationMeta }
 * Failure:  { success: false, error: ApiError, data: null            }
 */

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ApiError {
  /** Machine-readable code matching AppError.code. */
  code: string;
  /** Human-readable description safe to surface to end users. */
  message: string;
  /** Optional field-level details (validation errors, etc.). */
  details?: Record<string, string[]>;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: PaginationMeta;
}

export interface ApiErrorResponse {
  success: false;
  data: null;
  error: ApiError;
}

// ─── Static builder helpers ──────────────────────────────────────────────────

export const ApiResponse = {
  /**
   * Build a success envelope.
   *
   * @example
   * res.status(200).json(ApiResponse.ok(tradeDto));
   * res.status(200).json(ApiResponse.ok(items, { page: 1, pageSize: 20, total: 55, totalPages: 3 }));
   */
  ok<T>(data: T, meta?: PaginationMeta): ApiSuccessResponse<T> {
    return meta ? { success: true, data, meta } : { success: true, data };
  },

  /**
   * Build an error envelope.
   *
   * @example
   * res.status(404).json(ApiResponse.error('NOT_FOUND', 'Trade not found'));
   */
  error(
    code: string,
    message: string,
    details?: Record<string, string[]>,
  ): ApiErrorResponse {
    return {
      success: false,
      data: null,
      error: details ? { code, message, details } : { code, message },
    };
  },

  /**
   * Build an error envelope directly from an AppError instance.
   * Used by the global error handler.
   */
  fromError(
    err: { code: string; message: string; details?: Record<string, string[]> },
  ): ApiErrorResponse {
    return ApiResponse.error(err.code, err.message, err.details);
  },
};
