import { PlatformStabilityDiagnosticsService } from './PlatformStabilityDiagnosticsService';
import {
  IDiagnosticCheck,
  DiagnosticFinding,
  DiagnosticSeverity,
}                                               from './DiagnosticModels';

// ─── Stub checks ────────────────────────────────────────────────────────────

function stubCheck(
  checkId: string,
  domain: string,
  severity: DiagnosticSeverity,
  affectedCount = 0,
): IDiagnosticCheck {
  return {
    checkId,
    domain,
    run: async (): Promise<DiagnosticFinding> => ({
      checkId,
      domain,
      severity,
      description:     `${checkId}: ${severity}`,
      affectedCount,
      sampleEntityIds: affectedCount > 0 ? ['entity-1'] : [],
      recommendation:  severity === 'HEALTHY' ? 'No action needed.' : 'Investigate.',
    }),
  };
}

function throwingCheck(checkId: string, domain: string): IDiagnosticCheck {
  return {
    checkId,
    domain,
    run: async () => { throw new Error('DB connection lost'); },
  };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('PlatformStabilityDiagnosticsService', () => {
  // ─── All healthy ──────────────────────────────────────────────────────

  describe('all checks healthy', () => {
    it('reports isHealthy = true', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        stubCheck('CHECK_A', 'wallet',  'HEALTHY'),
        stubCheck('CHECK_B', 'trade',   'HEALTHY'),
        stubCheck('CHECK_C', 'dispute', 'HEALTHY'),
      ]);

      const report = await service.runAll();

      expect(report.isHealthy).toBe(true);
      expect(report.summary.healthy).toBe(3);
      expect(report.summary.warning).toBe(0);
      expect(report.summary.critical).toBe(0);
    });

    it('includes all findings', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        stubCheck('A', 'wallet', 'HEALTHY'),
        stubCheck('B', 'trade',  'HEALTHY'),
      ]);

      const report = await service.runAll();
      expect(report.findings).toHaveLength(2);
    });
  });

  // ─── Mixed results ────────────────────────────────────────────────────

  describe('mixed severity findings', () => {
    it('reports isHealthy = false when WARNING present', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        stubCheck('A', 'wallet', 'HEALTHY'),
        stubCheck('B', 'trade',  'WARNING', 3),
      ]);

      const report = await service.runAll();

      expect(report.isHealthy).toBe(false);
      expect(report.summary.warning).toBe(1);
    });

    it('reports isHealthy = false when CRITICAL present', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        stubCheck('A', 'wallet', 'HEALTHY'),
        stubCheck('B', 'trade',  'CRITICAL', 15),
      ]);

      const report = await service.runAll();

      expect(report.isHealthy).toBe(false);
      expect(report.summary.critical).toBe(1);
    });

    it('INFO does not fail isHealthy', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        stubCheck('A', 'listing', 'INFO', 5),
      ]);

      const report = await service.runAll();
      expect(report.isHealthy).toBe(true);
      expect(report.summary.info).toBe(1);
    });

    it('counts all severity levels', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        stubCheck('A', 'wallet',  'HEALTHY'),
        stubCheck('B', 'trade',   'INFO', 1),
        stubCheck('C', 'dispute', 'WARNING', 3),
        stubCheck('D', 'payment', 'CRITICAL', 10),
      ]);

      const report = await service.runAll();
      expect(report.summary.total).toBe(4);
      expect(report.summary.healthy).toBe(1);
      expect(report.summary.info).toBe(1);
      expect(report.summary.warning).toBe(1);
      expect(report.summary.critical).toBe(1);
    });
  });

  // ─── Check failure isolation ──────────────────────────────────────────

  describe('check failure isolation', () => {
    it('captures thrown errors as CRITICAL findings', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        throwingCheck('BROKEN_CHECK', 'wallet'),
        stubCheck('GOOD_CHECK', 'trade', 'HEALTHY'),
      ]);

      const report = await service.runAll();

      expect(report.findings).toHaveLength(2);
      const broken = report.findings.find((f) => f.checkId === 'BROKEN_CHECK');
      expect(broken!.severity).toBe('CRITICAL');
      expect(broken!.description).toContain('DB connection lost');

      const good = report.findings.find((f) => f.checkId === 'GOOD_CHECK');
      expect(good!.severity).toBe('HEALTHY');
    });

    it('does not abort remaining checks after failure', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        throwingCheck('FAIL_1', 'a'),
        throwingCheck('FAIL_2', 'b'),
        stubCheck('OK', 'c', 'HEALTHY'),
      ]);

      const report = await service.runAll();
      expect(report.findings).toHaveLength(3);
    });
  });

  // ─── Report metadata ──────────────────────────────────────────────────

  describe('report metadata', () => {
    it('includes ISO timestamp', async () => {
      const service = new PlatformStabilityDiagnosticsService([]);
      const report  = await service.runAll();
      expect(report.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('includes durationMs', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        stubCheck('A', 'x', 'HEALTHY'),
      ]);
      const report = await service.runAll();
      expect(report.durationMs).toBeGreaterThanOrEqual(0);
    });

    it('empty checks produce empty healthy report', async () => {
      const service = new PlatformStabilityDiagnosticsService([]);
      const report  = await service.runAll();
      expect(report.isHealthy).toBe(true);
      expect(report.findings).toHaveLength(0);
      expect(report.summary.total).toBe(0);
    });
  });

  // ─── registeredChecks ─────────────────────────────────────────────────

  describe('registeredChecks', () => {
    it('lists all check IDs and domains', () => {
      const service = new PlatformStabilityDiagnosticsService([
        stubCheck('CHECK_A', 'wallet', 'HEALTHY'),
        stubCheck('CHECK_B', 'trade',  'HEALTHY'),
      ]);

      expect(service.registeredChecks).toEqual([
        { checkId: 'CHECK_A', domain: 'wallet' },
        { checkId: 'CHECK_B', domain: 'trade' },
      ]);
    });
  });

  // ─── runCheck (single) ────────────────────────────────────────────────

  describe('runCheck()', () => {
    it('runs a single check by ID', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        stubCheck('A', 'wallet', 'WARNING', 2),
        stubCheck('B', 'trade',  'HEALTHY'),
      ]);

      const finding = await service.runCheck('A');
      expect(finding).toBeDefined();
      expect(finding!.checkId).toBe('A');
      expect(finding!.severity).toBe('WARNING');
    });

    it('returns undefined for unknown checkId', async () => {
      const service = new PlatformStabilityDiagnosticsService([]);
      expect(await service.runCheck('UNKNOWN')).toBeUndefined();
    });

    it('captures thrown error as CRITICAL', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        throwingCheck('BROKEN', 'wallet'),
      ]);

      const finding = await service.runCheck('BROKEN');
      expect(finding!.severity).toBe('CRITICAL');
    });
  });

  // ─── Finding structure ────────────────────────────────────────────────

  describe('finding structure', () => {
    it('includes sample entity IDs', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        stubCheck('A', 'wallet', 'WARNING', 5),
      ]);

      const report  = await service.runAll();
      const finding = report.findings[0];
      expect(finding.sampleEntityIds.length).toBeGreaterThan(0);
    });

    it('includes recommendation', async () => {
      const service = new PlatformStabilityDiagnosticsService([
        stubCheck('A', 'trade', 'CRITICAL', 10),
      ]);

      const report = await service.runAll();
      expect(report.findings[0].recommendation).toBeTruthy();
    });
  });
});
