// v005.1: how a title becomes a tooltip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tipParts } from '../web/js/ui/tooltips.js';

test('tooltips: the first sentence, its key, the rest as a list', () => {
  assert.deepEqual(tipParts('Measure distances (M). Click corners, edges or holes.'), { lead: 'Measure distances', key: 'M', items: ['Click corners, edges or holes'], lines: [] });
  assert.equal(tipParts('Save (Ctrl+Shift+S)').key, 'Ctrl+Shift+S');
  assert.deepEqual(tipParts('Move up'), { lead: 'Move up', key: null, items: [], lines: [] });
});

test('tooltips: not cut inside brackets, after e.g., or in names and values', () => {
  assert.equal(tipParts('A factor (25.4: inches. Or 1/10), e.g. 2.5 for a small one').items.length, 0);
  assert.deepEqual(tipParts('Used by:\nPrism 1\nCube. Two').lines, ['Prism 1', 'Cube. Two']);
  assert.deepEqual(tipParts('x + 2 = 4.5'), { lead: 'X + 2 = 4.5', key: null, items: [], lines: [] });
});
