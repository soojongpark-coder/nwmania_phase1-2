import { jest } from '@jest/globals';
import { Result } from './Result';

describe('Result', () => {
  describe('Result.ok', () => {
    it('should be a success result', () => {
      const result = Result.ok('value');
      expect(result.isSuccess).toBe(true);
      expect(result.isFailure).toBe(false);
    });

    it('should expose the wrapped value', () => {
      const result = Result.ok(42);
      expect(result.value).toBe(42);
    });

    it('should throw when accessing error on a success result', () => {
      const result = Result.ok('value');
      expect(() => result.error).toThrow();
    });

    it('should map the value', () => {
      const result = Result.ok(5).map((n) => n * 2);
      expect(result.isSuccess).toBe(true);
      expect(result.value).toBe(10);
    });
  });

  describe('Result.fail', () => {
    it('should be a failure result', () => {
      const result = Result.fail(new Error('oops'));
      expect(result.isFailure).toBe(true);
      expect(result.isSuccess).toBe(false);
    });

    it('should expose the wrapped error', () => {
      const err = new Error('something went wrong');
      const result = Result.fail(err);
      expect(result.error).toBe(err);
    });

    it('should throw when accessing value on a failure result', () => {
      const result = Result.fail(new Error('oops'));
      expect(() => result.value).toThrow();
    });

    it('should propagate the failure through map', () => {
      const original = new Error('original error');
      const result = Result.fail<number>(original).map((n) => n * 2);
      expect(result.isFailure).toBe(true);
      expect(result.error).toBe(original);
    });
  });

  describe('Result.void', () => {
    it('should be a success result with no value', () => {
      const result = Result.void();
      expect(result.isSuccess).toBe(true);
    });
  });

  describe('onSuccess / onFailure callbacks', () => {
    it('should call onSuccess for a successful result', () => {
      const cb = jest.fn();
      Result.ok(1).onSuccess(cb);
      expect(cb).toHaveBeenCalledWith(1);
    });

    it('should not call onSuccess for a failure result', () => {
      const cb = jest.fn();
      Result.fail(new Error()).onSuccess(cb);
      expect(cb).not.toHaveBeenCalled();
    });

    it('should call onFailure for a failure result', () => {
      const err = new Error('fail');
      const cb = jest.fn();
      Result.fail(err).onFailure(cb);
      expect(cb).toHaveBeenCalledWith(err);
    });

    it('should not call onFailure for a success result', () => {
      const cb = jest.fn();
      Result.ok(1).onFailure(cb);
      expect(cb).not.toHaveBeenCalled();
    });
  });
});
