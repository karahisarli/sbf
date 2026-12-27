// The 2D pictures of Wende and Halse are made from the same steps as the simulator lessons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { film, norm, side } from '../site/basics-film.js';

const D = JSON.parse(readFileSync(new URL('../site/sim/data/manoeuvres.json', import.meta.url)));
const get = id => Object.values(D.manoeuvres).find(m => m.id === id);
const step = (m, f) => m.sequence.findIndex(f);

for (const [id, from, to] of [['wende', 48, -48], ['halse', 140, -140]]) test(`${id}: from one tack to the other`, () => {
  const m = get(id), f = film(m, D.commands), at = i => f.frames[f.ends[i]];
  assert.equal(f.ends.length, m.sequence.length);
  assert.ok(Math.abs(norm(at(0).h) - from) < 1);
  assert.ok(Math.abs(norm(f.frames.at(-1).h) - to) < 1);
  const last = f.frames.at(-1), lee = side(last.h);
  assert.equal(Math.sign(last.boom), lee, 'boom to leeward'); assert.equal(Math.sign(last.jib), lee, 'jib to leeward'); assert.equal(Math.sign(last.crew), -lee, 'crew to windward');
});
test('Wende: the bow goes through the wind and the jib is backed until its command', () => {
  const m = get('wende'), f = film(m, D.commands), turn = f.frames[f.ends[step(m, s => s.until?.event === 'tack')]], jib = f.frames[f.ends[step(m, s => s.command === 'ueber-die-fock')]];
  assert.ok(norm(turn.h) < 0); assert.ok(turn.jib > 0); assert.ok(jib.jib < 0);
  assert.ok(f.frames.every(p => Math.abs(norm(p.h)) < 90), 'never through the stern');
});
test('Halse: the stern goes through the wind with the main sheeted in', () => {
  const m = get('halse'), f = film(m, D.commands), i = f.frames.findIndex(p => p.h > 180);
  assert.ok(Math.abs(f.frames[i].boom) < 12); assert.ok(f.frames.every(p => Math.abs(norm(p.h)) > 90), 'never through the bow');
  assert.ok(Math.abs(f.frames.at(-1).boom) > 60, 'eased afterwards');
});
