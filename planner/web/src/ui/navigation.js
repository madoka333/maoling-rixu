// Primary tabs return to Today. A tool opened directly from Today or Settings
// should return to the screen that launched it. Deep links have a safe fallback.
const tabs = new Set(['today', 'plans', 'memos', 'ai']);
const fallback = {
  'wish-stats': ['today', 'more', 'rewards'],
  'important-days': ['today', 'more'],
  routines: ['today', 'more'], ledger: ['today', 'more'], rewards: ['today', 'more'],
  goals: ['today', 'plans']
};

export function enterRoute(trail, next) {
  if (next === 'today') return ['today'];
  if (tabs.has(next)) return ['today', next];
  if (!trail.length) return [...(fallback[next] || ['today']), next];
  const index = trail.indexOf(next);
  return index < 0 ? [...trail, next] : trail.slice(0, index + 1);
}

export function parentRoute(trail) {
  return trail.length > 1 ? trail[trail.length - 2] : null;
}
