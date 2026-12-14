// Merged wishes retain their original ledger IDs. Resolve only for balance/reporting.
export function resolveRewardId(life, id) {
  const seen = new Set();
  while (id) {
    if (seen.has(id)) return null;
    seen.add(id);
    const row = life.rewards.find(r => r.id === id);
    if (!row) return null;
    if (!row.mergedInto) return id;
    id = row.mergedInto;
  }
  return null;
}
export const rewardBalance = (life, id) => life.entries.reduce((sum, e) => sum + (resolveRewardId(life, e.rewardId) === id ? e.units : 0), 0);
export const currentWish = life => life.rewards.find(r => r.id === life.primaryRewardId && !r.mergedInto) ?? null;
