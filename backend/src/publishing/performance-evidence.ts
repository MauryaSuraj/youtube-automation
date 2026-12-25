/** Preserve YouTube's integer-string counters exactly; absent counters are not zero. */
export function normalizeCounters(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {};
  const v = value as Record<string, unknown>;
  return Object.fromEntries(['viewCount', 'likeCount', 'commentCount']
    .filter(key => typeof v[key] === 'string' && /^\d{1,30}$/.test(v[key] as string))
    .map(key => [key, v[key] as string]));
}

type Snapshot = { observedAt: Date; statistics: unknown };
export function performanceEvidence(snapshots: Snapshot[]) {
  const [latest, previous] = snapshots;
  if (!latest) return undefined;
  const counters = normalizeCounters(latest.statistics);
  if (!Object.keys(counters).length) return undefined;
  const elapsedHours = previous ? (latest.observedAt.getTime() - previous.observedAt.getTime()) / 3600_000 : 0;
  const before = previous ? normalizeCounters(previous.statistics).viewCount : undefined;
  const now = counters.viewCount;
  // Do not claim growth from negative corrections or missing/too-close observations.
  const viewChange = before !== undefined && now !== undefined && elapsedHours >= 1 && BigInt(now) >= BigInt(before)
    ? { views: (BigInt(now) - BigInt(before)).toString(), elapsedHours: Math.round(elapsedHours * 100) / 100 } : undefined;
  return { observedAt: latest.observedAt.toISOString(), counters, ...(viewChange ? { viewChange } : {}) };
}
