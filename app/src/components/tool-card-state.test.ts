import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canExpandToolCard,
  toggleToolCardExpanded,
  visibleToolCardText,
} from './tool-card-state';

test('a truncated tool summary expands in place to its full detail and back', () => {
  const summary = 'pnpm test --filter…';
  const detail = 'pnpm test --filter companion --reporter verbose';
  const canExpand = canExpandToolCard(detail, true);
  let expanded = false;

  assert.equal(visibleToolCardText(summary, detail, canExpand, expanded), summary);
  expanded = toggleToolCardExpanded(canExpand, expanded);
  assert.equal(visibleToolCardText(summary, detail, canExpand, expanded), detail);
  expanded = toggleToolCardExpanded(canExpand, expanded);
  assert.equal(visibleToolCardText(summary, detail, canExpand, expanded), summary);
});

test('an unclipped summary is not expandable even when detail was transmitted', () => {
  const detail = '/Users/example/Documents/private/secret.txt';
  const canExpand = canExpandToolCard(detail, false);

  assert.equal(canExpand, false);
  assert.equal(toggleToolCardExpanded(canExpand, false), false);
  assert.equal(visibleToolCardText('secret.txt', detail, canExpand, true), 'secret.txt');
  assert.equal(canExpandToolCard(undefined, true), false);
});
