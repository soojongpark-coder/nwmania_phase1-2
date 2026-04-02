/**
 * Business Authorization Policy Verification
 *
 * Tests all 5 policy boundaries as pure functions.
 * No Express, no Better Auth, no RequestContext.
 */

import {
  checkWalletOwnership,
  checkListingOwnership,
  checkTradeAccess,
  checkDisputeResolutionPolicy,
  checkCorrectionPolicy,
  DISPUTE_RESOLUTION_ROLES,
  CORRECTION_AUTHORIZED_ROLES,
  FINANCE_CORRECTION_ROLES,
} from './policy-checks';
import { UserRole } from './UserRole.enum';

// ─── 1. WalletOwnershipPolicy ──────────────────────────────────────────────

describe('WalletOwnershipPolicy', () => {
  it('owner can access their own wallet', () => {
    expect(checkWalletOwnership('usr_alice', 'usr_alice')).toBe('ALLOWED');
  });

  it('another user cannot access the wallet', () => {
    expect(checkWalletOwnership('usr_bob', 'usr_alice')).toBe('FORBIDDEN');
  });

  it('admin user still cannot access via ownership (role guard is separate)', () => {
    // Ownership is identity-based, not role-based.
    // Admin access to wallets is via /admin/wallets routes with roleGuard, not this.
    expect(checkWalletOwnership('usr_admin', 'usr_alice')).toBe('FORBIDDEN');
  });
});

// ─── 2. ListingOwnershipPolicy ──────────────────────────────────────────────

describe('ListingOwnershipPolicy', () => {
  it('seller can modify their own listing', () => {
    expect(checkListingOwnership('usr_seller_1', 'usr_seller_1')).toBe('ALLOWED');
  });

  it('another seller cannot modify the listing', () => {
    expect(checkListingOwnership('usr_seller_2', 'usr_seller_1')).toBe('FORBIDDEN');
  });

  it('buyer cannot modify the listing', () => {
    expect(checkListingOwnership('usr_buyer', 'usr_seller_1')).toBe('FORBIDDEN');
  });
});

// ─── 3. TradeAccessPolicy ───────────────────────────────────────────────────

describe('TradeAccessPolicy', () => {
  const BUYER  = 'usr_buyer';
  const SELLER = 'usr_seller';

  it('buyer can access the trade', () => {
    expect(checkTradeAccess(BUYER, BUYER, SELLER)).toBe('ALLOWED');
  });

  it('seller can access the trade', () => {
    expect(checkTradeAccess(SELLER, BUYER, SELLER)).toBe('ALLOWED');
  });

  it('third party cannot access the trade', () => {
    expect(checkTradeAccess('usr_outsider', BUYER, SELLER)).toBe('FORBIDDEN');
  });

  it('another buyer cannot access', () => {
    expect(checkTradeAccess('usr_buyer_2', BUYER, SELLER)).toBe('FORBIDDEN');
  });

  it('another seller cannot access', () => {
    expect(checkTradeAccess('usr_seller_2', BUYER, SELLER)).toBe('FORBIDDEN');
  });
});

// ─── 4. DisputeResolutionPolicy ─────────────────────────────────────────────

describe('DisputeResolutionPolicy', () => {
  describe('authorized roles', () => {
    it('admin can resolve disputes', () => {
      expect(checkDisputeResolutionPolicy('usr_1', UserRole.ADMIN)).toBe('ALLOWED');
    });

    it('fraud_reviewer can resolve disputes', () => {
      expect(checkDisputeResolutionPolicy('usr_1', UserRole.FRAUD_REVIEWER)).toBe('ALLOWED');
    });

    it('cs_operator can resolve disputes', () => {
      expect(checkDisputeResolutionPolicy('usr_1', UserRole.CS_OPERATOR)).toBe('ALLOWED');
    });
  });

  describe('unauthorized roles', () => {
    it('customer cannot resolve disputes', () => {
      expect(checkDisputeResolutionPolicy('usr_1', UserRole.CUSTOMER)).toBe('FORBIDDEN');
    });

    it('seller cannot resolve disputes', () => {
      expect(checkDisputeResolutionPolicy('usr_1', UserRole.SELLER)).toBe('FORBIDDEN');
    });

    it('finance_operator cannot resolve disputes', () => {
      expect(checkDisputeResolutionPolicy('usr_1', UserRole.FINANCE_OPERATOR)).toBe('FORBIDDEN');
    });
  });

  describe('unauthenticated', () => {
    it('no userId returns UNAUTHORIZED', () => {
      expect(checkDisputeResolutionPolicy(undefined, UserRole.ADMIN)).toBe('UNAUTHORIZED');
    });

    it('no role returns FORBIDDEN', () => {
      expect(checkDisputeResolutionPolicy('usr_1', undefined)).toBe('FORBIDDEN');
    });
  });

  describe('role set completeness', () => {
    it('contains exactly admin, fraud_reviewer, cs_operator', () => {
      expect(DISPUTE_RESOLUTION_ROLES.size).toBe(3);
      expect(DISPUTE_RESOLUTION_ROLES.has(UserRole.ADMIN)).toBe(true);
      expect(DISPUTE_RESOLUTION_ROLES.has(UserRole.FRAUD_REVIEWER)).toBe(true);
      expect(DISPUTE_RESOLUTION_ROLES.has(UserRole.CS_OPERATOR)).toBe(true);
    });
  });
});

// ─── 5. AdminCorrectionPolicy ───────────────────────────────────────────────

describe('AdminCorrectionPolicy', () => {
  describe('general corrections (TRIGGER_RECOMPUTE, TRIGGER_RETRY, ADD_CORRECTION_MEMO)', () => {
    for (const actionType of ['TRIGGER_RECOMPUTE', 'TRIGGER_RETRY', 'ADD_CORRECTION_MEMO']) {
      it(`admin can execute ${actionType}`, () => {
        expect(checkCorrectionPolicy('usr_1', UserRole.ADMIN, actionType)).toBe('ALLOWED');
      });

      it(`customer cannot execute ${actionType}`, () => {
        expect(checkCorrectionPolicy('usr_1', UserRole.CUSTOMER, actionType)).toBe('FORBIDDEN');
      });

      it(`seller cannot execute ${actionType}`, () => {
        expect(checkCorrectionPolicy('usr_1', UserRole.SELLER, actionType)).toBe('FORBIDDEN');
      });

      it(`cs_operator cannot execute ${actionType}`, () => {
        expect(checkCorrectionPolicy('usr_1', UserRole.CS_OPERATOR, actionType)).toBe('FORBIDDEN');
      });

      it(`finance_operator cannot execute ${actionType}`, () => {
        expect(checkCorrectionPolicy('usr_1', UserRole.FINANCE_OPERATOR, actionType)).toBe('FORBIDDEN');
      });
    }
  });

  describe('REQUEST_RECONCILIATION (admin + finance)', () => {
    it('admin can request reconciliation', () => {
      expect(checkCorrectionPolicy('usr_1', UserRole.ADMIN, 'REQUEST_RECONCILIATION')).toBe('ALLOWED');
    });

    it('finance_operator can request reconciliation', () => {
      expect(checkCorrectionPolicy('usr_1', UserRole.FINANCE_OPERATOR, 'REQUEST_RECONCILIATION')).toBe('ALLOWED');
    });

    it('cs_operator cannot request reconciliation', () => {
      expect(checkCorrectionPolicy('usr_1', UserRole.CS_OPERATOR, 'REQUEST_RECONCILIATION')).toBe('FORBIDDEN');
    });

    it('fraud_reviewer cannot request reconciliation', () => {
      expect(checkCorrectionPolicy('usr_1', UserRole.FRAUD_REVIEWER, 'REQUEST_RECONCILIATION')).toBe('FORBIDDEN');
    });

    it('customer cannot request reconciliation', () => {
      expect(checkCorrectionPolicy('usr_1', UserRole.CUSTOMER, 'REQUEST_RECONCILIATION')).toBe('FORBIDDEN');
    });
  });

  describe('unauthenticated', () => {
    it('no userId returns UNAUTHORIZED for any action', () => {
      expect(checkCorrectionPolicy(undefined, UserRole.ADMIN, 'TRIGGER_RECOMPUTE')).toBe('UNAUTHORIZED');
      expect(checkCorrectionPolicy(undefined, UserRole.ADMIN, 'REQUEST_RECONCILIATION')).toBe('UNAUTHORIZED');
    });
  });

  describe('role set completeness', () => {
    it('CORRECTION_AUTHORIZED_ROLES contains only admin', () => {
      expect(CORRECTION_AUTHORIZED_ROLES.size).toBe(1);
      expect(CORRECTION_AUTHORIZED_ROLES.has(UserRole.ADMIN)).toBe(true);
    });

    it('FINANCE_CORRECTION_ROLES contains admin + finance_operator', () => {
      expect(FINANCE_CORRECTION_ROLES.size).toBe(2);
      expect(FINANCE_CORRECTION_ROLES.has(UserRole.ADMIN)).toBe(true);
      expect(FINANCE_CORRECTION_ROLES.has(UserRole.FINANCE_OPERATOR)).toBe(true);
    });
  });
});

// ─── Cross-policy: full role matrix ─────────────────────────────────────────

describe('Full role matrix', () => {
  const roles = Object.values(UserRole);

  describe('wallet ownership is identity-only (no role bypass)', () => {
    for (const role of roles) {
      it(`${role} cannot access another user's wallet`, () => {
        expect(checkWalletOwnership(`usr_${role}`, 'usr_other')).toBe('FORBIDDEN');
      });
    }
  });

  describe('trade access is participant-only (no role bypass)', () => {
    for (const role of roles) {
      it(`${role} cannot access a trade they are not party to`, () => {
        // Use IDs that never match trade participants.
        expect(checkTradeAccess(`outsider_${role}`, 'usr_buyer_x', 'usr_seller_x')).toBe('FORBIDDEN');
      });
    }
  });

  describe('dispute resolution role coverage', () => {
    const allowed  = [UserRole.ADMIN, UserRole.FRAUD_REVIEWER, UserRole.CS_OPERATOR];
    const rejected = [UserRole.CUSTOMER, UserRole.SELLER, UserRole.FINANCE_OPERATOR];

    for (const role of allowed) {
      it(`${role} CAN resolve disputes`, () => {
        expect(checkDisputeResolutionPolicy('usr_1', role)).toBe('ALLOWED');
      });
    }
    for (const role of rejected) {
      it(`${role} CANNOT resolve disputes`, () => {
        expect(checkDisputeResolutionPolicy('usr_1', role)).toBe('FORBIDDEN');
      });
    }
  });
});
