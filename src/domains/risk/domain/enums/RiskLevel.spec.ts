import { RiskLevel, riskLevelFromScore } from './RiskLevel.enum';

describe('riskLevelFromScore()', () => {
  it('returns LOW for 0', () => {
    expect(riskLevelFromScore(0)).toBe(RiskLevel.LOW);
  });

  it('returns LOW for 29', () => {
    expect(riskLevelFromScore(29)).toBe(RiskLevel.LOW);
  });

  it('returns MEDIUM for 30', () => {
    expect(riskLevelFromScore(30)).toBe(RiskLevel.MEDIUM);
  });

  it('returns MEDIUM for 59', () => {
    expect(riskLevelFromScore(59)).toBe(RiskLevel.MEDIUM);
  });

  it('returns HIGH for 60', () => {
    expect(riskLevelFromScore(60)).toBe(RiskLevel.HIGH);
  });

  it('returns HIGH for 84', () => {
    expect(riskLevelFromScore(84)).toBe(RiskLevel.HIGH);
  });

  it('returns CRITICAL for 85', () => {
    expect(riskLevelFromScore(85)).toBe(RiskLevel.CRITICAL);
  });

  it('returns CRITICAL for 100', () => {
    expect(riskLevelFromScore(100)).toBe(RiskLevel.CRITICAL);
  });

  it('clamps negative to LOW', () => {
    expect(riskLevelFromScore(-10)).toBe(RiskLevel.LOW);
  });

  it('clamps above 100 to CRITICAL', () => {
    expect(riskLevelFromScore(150)).toBe(RiskLevel.CRITICAL);
  });
});
