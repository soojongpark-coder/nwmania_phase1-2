/**
 * Auth Verification Test Suite
 *
 * Tests the core auth logic in isolation (no Express, no Better Auth server).
 * These tests verify that the guard logic correctly rejects/allows requests
 * based on authentication state and role.
 *
 * Better Auth sign-in/session creation requires a running server + database
 * and is covered by manual verification (see AUTH_VERIFICATION.md).
 */

import { checkAuthenticated, checkRole } from './auth-guard-core';
import { verifyAuthConfig }              from './auth-startup-check';
import { UserRole, ADMIN_ROLES }         from './UserRole.enum';
import { RequestContext }                from '../context/RequestContext';

// ─── 1. authGuard core logic ────────────────────────────────────────────────

describe('authGuard — core logic', () => {
  describe('checkAuthenticated()', () => {
    it('returns null (OK) when userId is present', () => {
      expect(checkAuthenticated('usr_123')).toBeNull();
    });

    it('returns UNAUTHORIZED when userId is undefined', () => {
      expect(checkAuthenticated(undefined)).toBe('UNAUTHORIZED');
    });

    it('returns UNAUTHORIZED when userId is empty string', () => {
      expect(checkAuthenticated('')).toBe('UNAUTHORIZED');
    });
  });
});

// ─── 2. roleGuard core logic ────────────────────────────────────────────────

describe('roleGuard — core logic', () => {
  describe('checkRole()', () => {
    it('returns UNAUTHORIZED when userId is undefined', () => {
      expect(checkRole(undefined, 'admin', ADMIN_ROLES)).toBe('UNAUTHORIZED');
    });

    it('returns FORBIDDEN when role is undefined', () => {
      expect(checkRole('usr_1', undefined, ADMIN_ROLES)).toBe('FORBIDDEN');
    });

    it('returns FORBIDDEN when role is not in allowed set', () => {
      expect(checkRole('usr_1', UserRole.CUSTOMER, ADMIN_ROLES)).toBe('FORBIDDEN');
      expect(checkRole('usr_1', UserRole.SELLER,   ADMIN_ROLES)).toBe('FORBIDDEN');
    });

    it('returns null (OK) for admin role', () => {
      expect(checkRole('usr_1', UserRole.ADMIN, ADMIN_ROLES)).toBeNull();
    });

    it('returns null (OK) for cs_operator role', () => {
      expect(checkRole('usr_1', UserRole.CS_OPERATOR, ADMIN_ROLES)).toBeNull();
    });

    it('returns null (OK) for fraud_reviewer role', () => {
      expect(checkRole('usr_1', UserRole.FRAUD_REVIEWER, ADMIN_ROLES)).toBeNull();
    });

    it('returns null (OK) for finance_operator role', () => {
      expect(checkRole('usr_1', UserRole.FINANCE_OPERATOR, ADMIN_ROLES)).toBeNull();
    });
  });

  describe('custom role sets', () => {
    it('restricts to only specified roles', () => {
      const walletOnly = new Set([UserRole.ADMIN, UserRole.FINANCE_OPERATOR]);

      expect(checkRole('usr_1', UserRole.ADMIN,            walletOnly)).toBeNull();
      expect(checkRole('usr_1', UserRole.FINANCE_OPERATOR,  walletOnly)).toBeNull();
      expect(checkRole('usr_1', UserRole.CS_OPERATOR,       walletOnly)).toBe('FORBIDDEN');
      expect(checkRole('usr_1', UserRole.FRAUD_REVIEWER,    walletOnly)).toBe('FORBIDDEN');
      expect(checkRole('usr_1', UserRole.CUSTOMER,          walletOnly)).toBe('FORBIDDEN');
    });
  });
});

// ─── 3. RequestContext.getUserId() ──────────────────────────────────────────

describe('RequestContext userId propagation', () => {
  it('getUserId() returns undefined outside a request context', () => {
    expect(RequestContext.getUserId()).toBeUndefined();
  });

  it('getUserId() returns undefined when setUserId not called', () => {
    RequestContext.run(
      {
        requestId: 'r1', correlationId: 'c1',
        method: 'GET', path: '/test', startedAt: BigInt(Date.now()),
      },
      () => {
        expect(RequestContext.getUserId()).toBeUndefined();
      },
    );
  });

  it('getUserId() returns the value set by setUserId', () => {
    RequestContext.run(
      {
        requestId: 'r1', correlationId: 'c1',
        method: 'GET', path: '/test', startedAt: BigInt(Date.now()),
      },
      () => {
        RequestContext.setUserId('usr_test_123');
        expect(RequestContext.getUserId()).toBe('usr_test_123');
      },
    );
  });

  it('userId propagates across async boundaries', async () => {
    await RequestContext.run(
      {
        requestId: 'r1', correlationId: 'c1',
        method: 'GET', path: '/test', startedAt: BigInt(Date.now()),
      },
      async () => {
        RequestContext.setUserId('usr_async');

        const fromAsync = await new Promise<string | undefined>((resolve) => {
          setTimeout(() => resolve(RequestContext.getUserId()), 1);
        });

        expect(fromAsync).toBe('usr_async');
      },
    );
  });

  it('userId is isolated between concurrent contexts', async () => {
    const results: (string | undefined)[] = [];

    await Promise.all([
      RequestContext.run(
        { requestId: 'r1', correlationId: 'c1', method: 'GET', path: '/a', startedAt: BigInt(Date.now()) },
        async () => {
          RequestContext.setUserId('user_A');
          await new Promise((r) => setTimeout(r, 5));
          results.push(RequestContext.getUserId());
        },
      ),
      RequestContext.run(
        { requestId: 'r2', correlationId: 'c2', method: 'GET', path: '/b', startedAt: BigInt(Date.now()) },
        async () => {
          RequestContext.setUserId('user_B');
          await new Promise((r) => setTimeout(r, 5));
          results.push(RequestContext.getUserId());
        },
      ),
    ]);

    expect(results).toContain('user_A');
    expect(results).toContain('user_B');
    expect(results).toHaveLength(2);
  });
});

// ─── 4. UserRole enum completeness ──────────────────────────────────────────

describe('UserRole enum', () => {
  it('has exactly 6 roles', () => {
    expect(Object.values(UserRole)).toHaveLength(6);
  });

  it('contains the expected roles', () => {
    expect(UserRole.CUSTOMER).toBe('customer');
    expect(UserRole.SELLER).toBe('seller');
    expect(UserRole.ADMIN).toBe('admin');
    expect(UserRole.CS_OPERATOR).toBe('cs_operator');
    expect(UserRole.FRAUD_REVIEWER).toBe('fraud_reviewer');
    expect(UserRole.FINANCE_OPERATOR).toBe('finance_operator');
  });

  it('ADMIN_ROLES contains 4 admin-level roles', () => {
    expect(ADMIN_ROLES.size).toBe(4);
    expect(ADMIN_ROLES.has(UserRole.ADMIN)).toBe(true);
    expect(ADMIN_ROLES.has(UserRole.CS_OPERATOR)).toBe(true);
    expect(ADMIN_ROLES.has(UserRole.FRAUD_REVIEWER)).toBe(true);
    expect(ADMIN_ROLES.has(UserRole.FINANCE_OPERATOR)).toBe(true);
  });

  it('ADMIN_ROLES does not contain customer or seller', () => {
    expect(ADMIN_ROLES.has(UserRole.CUSTOMER)).toBe(false);
    expect(ADMIN_ROLES.has(UserRole.SELLER)).toBe(false);
  });
});

// ─── 5. Startup config check ────────────────────────────────────────────────

describe('verifyAuthConfig()', () => {
  it('returns ok:true in test environment with defaults', () => {
    const result = verifyAuthConfig();
    // In test env, dev defaults produce warnings but no errors.
    expect(result.ok).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it('warnings mention dev default secret', () => {
    const result = verifyAuthConfig();
    expect(result.warnings.some((w) => w.includes('dev default'))).toBe(true);
  });

  it('warnings mention in-memory storage when no DB URL', () => {
    const result = verifyAuthConfig();
    // BETTER_AUTH_DB_URL is not set in test env.
    expect(result.warnings.some((w) => w.includes('in-memory'))).toBe(true);
  });
});

// ─── 6. Route protection matrix coverage ────────────────────────────────────

describe('Route protection matrix — role requirements', () => {
  // These tests document which roles should access which route categories.
  // The actual enforcement is in the router files via roleGuard().
  // These tests verify the LOGIC is correct for each role.

  const tradeRoles = new Set([
    UserRole.ADMIN, UserRole.CS_OPERATOR,
    UserRole.FRAUD_REVIEWER, UserRole.FINANCE_OPERATOR,
  ]);
  const walletRoles = new Set([UserRole.ADMIN, UserRole.FINANCE_OPERATOR]);

  describe('admin trade routes: all admin roles', () => {
    for (const role of [UserRole.ADMIN, UserRole.CS_OPERATOR, UserRole.FRAUD_REVIEWER, UserRole.FINANCE_OPERATOR]) {
      it(`${role} can access trade detail`, () => {
        expect(checkRole('usr', role, tradeRoles)).toBeNull();
      });
    }
    it('customer cannot access trade detail', () => {
      expect(checkRole('usr', UserRole.CUSTOMER, tradeRoles)).toBe('FORBIDDEN');
    });
  });

  describe('admin wallet routes: admin + finance only', () => {
    it('admin can access', () => {
      expect(checkRole('usr', UserRole.ADMIN, walletRoles)).toBeNull();
    });
    it('finance_operator can access', () => {
      expect(checkRole('usr', UserRole.FINANCE_OPERATOR, walletRoles)).toBeNull();
    });
    it('cs_operator cannot access wallet', () => {
      expect(checkRole('usr', UserRole.CS_OPERATOR, walletRoles)).toBe('FORBIDDEN');
    });
    it('fraud_reviewer cannot access wallet', () => {
      expect(checkRole('usr', UserRole.FRAUD_REVIEWER, walletRoles)).toBe('FORBIDDEN');
    });
  });
});
