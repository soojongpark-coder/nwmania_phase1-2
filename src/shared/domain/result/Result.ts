/**
 * Result<T, E> — a discriminated union representing either success or failure.
 *
 * Use this in the Application layer instead of throwing exceptions for
 * expected failure cases (not-found, validation errors, business rule violations).
 *
 * Infrastructure and truly unexpected errors should still throw and be caught
 * by the global error handler.
 *
 * Usage:
 *   return Result.ok(dto);
 *   return Result.fail(new UserNotFoundError(id));
 *
 *   if (result.isFailure) return res.status(404).json(...);
 *   const value = result.value;
 */
export class Result<T, E extends Error = Error> {
  private readonly _isSuccess: boolean;
  private readonly _value: T | undefined;
  private readonly _error: E | undefined;

  private constructor(isSuccess: boolean, value?: T, error?: E) {
    this._isSuccess = isSuccess;
    this._value = value;
    this._error = error;
  }

  get isSuccess(): boolean {
    return this._isSuccess;
  }

  get isFailure(): boolean {
    return !this._isSuccess;
  }

  get value(): T {
    if (!this._isSuccess) {
      throw new Error(
        'Cannot access value of a failed Result. Check isSuccess first.',
      );
    }
    return this._value as T;
  }

  get error(): E {
    if (this._isSuccess) {
      throw new Error(
        'Cannot access error of a successful Result. Check isFailure first.',
      );
    }
    return this._error as E;
  }

  /** Map the success value to a new type without unwrapping. */
  map<U>(fn: (value: T) => U): Result<U, E> {
    if (this._isSuccess) {
      return Result.ok<U, E>(fn(this._value as T));
    }
    return Result.fail<U, E>(this._error as E);
  }

  /** Execute a side effect on success, then return this Result unchanged. */
  onSuccess(fn: (value: T) => void): Result<T, E> {
    if (this._isSuccess) fn(this._value as T);
    return this;
  }

  /** Execute a side effect on failure, then return this Result unchanged. */
  onFailure(fn: (error: E) => void): Result<T, E> {
    if (!this._isSuccess) fn(this._error as E);
    return this;
  }

  // ─── Static factories ──────────────────────────────────────────────────────

  static ok<T, E extends Error = Error>(value: T): Result<T, E> {
    return new Result<T, E>(true, value, undefined);
  }

  /** Convenience for void success results. */
  static void<E extends Error = Error>(): Result<void, E> {
    return new Result<void, E>(true, undefined, undefined);
  }

  static fail<T, E extends Error = Error>(error: E): Result<T, E> {
    return new Result<T, E>(false, undefined, error);
  }
}
