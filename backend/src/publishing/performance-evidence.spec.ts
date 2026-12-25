import { normalizeCounters, performanceEvidence } from './performance-evidence';
describe('performance evidence', () => {
  const snapshot = (views: string, hours: number) => ({ observedAt: new Date(hours * 3600_000), statistics: { viewCount: views } });
  it('preserves exact counters and never invents absent metrics', () => {
    expect(normalizeCounters({ viewCount: '9007199254740993', likeCount: -1, commentCount: 'invalid', extra: '3' }))
      .toEqual({ viewCount: '9007199254740993' });
  });
  it('computes a measured delta with its observation window', () => {
    expect(performanceEvidence([snapshot('9007199254740993', 6), snapshot('9007199254740983', 0)])?.viewChange)
      .toEqual({ views: '10', elapsedHours: 6 });
  });
  it('does not claim growth for counter corrections, missing observations or short windows', () => {
    expect(performanceEvidence([snapshot('5', 6), snapshot('10', 0)])?.viewChange).toBeUndefined();
    expect(performanceEvidence([snapshot('5', .5), snapshot('2', 0)])?.viewChange).toBeUndefined();
    expect(performanceEvidence([snapshot('5', 6)])?.viewChange).toBeUndefined();
    expect(performanceEvidence([])).toBeUndefined();
  });
});
