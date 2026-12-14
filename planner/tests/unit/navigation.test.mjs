import test from 'node:test';
import assert from 'node:assert/strict';
import { enterRoute, parentRoute } from '../../web/src/ui/navigation.js';

function visit(...routes) { return routes.reduce(enterRoute, []); }

test('a shortcut returns to its source instead of detouring through More', () => {
  for (const tab of ['today', 'plans', 'memos', 'ai']) {
    for (const tool of ['settings', 'goals', 'routines', 'ledger', 'steps']) {
      assert.equal(parentRoute(visit(tab, tool)), tab);
      assert.equal(parentRoute(visit(tab, 'more', tool)), 'more');
    }
  }
});

test('back and forward never form a cycle, even when entered from a deep link', () => {
  for (const route of ['more', 'ledger', 'important-days', 'routines', 'wish-stats', 'goals', 'settings']) {
    let trail = visit(route);
    const seen = new Set();
    while (parentRoute(trail)) {
      assert.ok(!seen.has(trail.at(-1)));
      seen.add(trail.at(-1));
      trail = enterRoute(trail, parentRoute(trail));
    }
    assert.deepEqual(trail, ['today']);
  }
  assert.deepEqual(visit('memos', 'more', 'rewards', 'steps', 'rewards', 'more'), ['today', 'memos', 'more']);
  assert.deepEqual(visit('plans', 'more', 'ledger', 'ai', 'settings'), ['today', 'ai', 'settings']);
});
