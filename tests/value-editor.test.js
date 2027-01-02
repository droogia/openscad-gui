// v005.1: what the box of a value says while typing.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {}; // (state.js puts the program there)
const M = await import('../web/js/core/model.js');
const { num, parse } = await import('../web/js/core/expr.js');
const { checkExpr, commaParts, suggest } = await import('../web/js/ui/value-editor.js');

const project = () => {
  const p = M.newProject();
  M.addParam(p, 'wall', num(3)); M.addParam(p, 'half', parse('wall / 2')); M.addParam(p, 'part', parse('"lid"'));
  M.addProfile(p, 'clip', [[num(0), num(0)], [num(1), num(0)], [num(0), num(1)]]);
  return p;
};

test('a value, a mistake, a name that is not there yet', () => {
  const p = project(), ev = (e) => M.valueOf(p, e), check = (t, more = {}) => checkExpr(p, t, { ev, ...more });
  assert.deepEqual(check('wall * 2 + half'), { value: '7.5' });
  assert.deepEqual(check('part == "lid"'), { value: 'true' });
  assert.deepEqual(check('"squat"'), { value: '"squat"' });
  assert.ok(check('wall *').error);
  assert.match(check('clip + 1').error, /profile/);
  assert.match(check('fresh + 1').info, /^fresh: not defined/);
  assert.match(check('cube + 1').error, /keyword|built-in/);
});

test('a parameter cannot use itself, nor one made from it', () => {
  const p = project(), ev = (e) => M.valueOf(p, e);
  assert.match(checkExpr(p, 'wall + 1', { ev, own: 'wall' }).error, /itself/);
  assert.match(checkExpr(p, 'half + 1', { ev, own: 'wall' }).error, /circle/);
  assert.equal(checkExpr(p, 'wall + 1', { ev, own: 'half' }).value, '4');
});

test('lists, and the names offered', () => {
  assert.deepEqual(commaParts('0, max(1, 2), [3, 4], "a, b",'), ['0', 'max(1, 2)', '[3, 4]', '"a, b"']);
  assert.deepEqual(suggest(['inner_wall', 'wall_h', 'Wall_w', 'top'], 'wall'), ['wall_h', 'Wall_w', 'inner_wall']);
  assert.deepEqual(suggest(['top'], 'top'), []); // all typed
});
