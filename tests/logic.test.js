import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedReceivers, drawAssignments, randomBudget, HOUR, hintWindowOpen,
  leaderboard, dareTargets, makeCode, makeId,
} from '../js/logic.js';

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const p = (id, mode = 'none', list = []) => ({ id, mode, list });

const six = [
  p('a', 'block', ['b']),
  p('b', 'only', ['c', 'd']),
  p('c'),
  p('d', 'block', ['a', 'e']),
  p('e', 'only', ['a', 'f', 'b']),
  p('f'),
];

test('allowedReceivers never includes self and applies block/only', () => {
  const ids = six.map((x) => x.id);
  assert.deepEqual(allowedReceivers(six[2], six).sort(), ids.filter((i) => i !== 'c'));
  assert.deepEqual(allowedReceivers(six[0], six).sort(), ['c', 'd', 'e', 'f']);
  assert.deepEqual(allowedReceivers(six[1], six).sort(), ['c', 'd']);
  assert.deepEqual(allowedReceivers(p('x', 'only', ['x', 'a']), [p('x'), p('a')]), ['a']);
});

test('allowedReceivers ignores listed ids that are no longer players', () => {
  assert.deepEqual(allowedReceivers(p('a', 'only', ['gone', 'b']), [p('a'), p('b')]), ['b']);
});

test('drawAssignments respects restrictions and is a permutation over 200 seeded runs', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const r = drawAssignments(six, seeded(seed));
    assert.equal(r.ok, true);
    const receivers = Object.values(r.pairs);
    assert.equal(new Set(receivers).size, six.length);
    for (const pl of six) {
      const rec = r.pairs[pl.id];
      assert.notEqual(rec, pl.id);
      assert.ok(allowedReceivers(pl, six).includes(rec), `${pl.id}->${rec} not allowed`);
    }
  }
});

test('drawAssignments is random (more than one outcome)', () => {
  const outs = new Set();
  for (let seed = 1; seed <= 50; seed++) outs.add(JSON.stringify(drawAssignments(six, seeded(seed)).pairs));
  assert.ok(outs.size > 1);
});

test('impossible draw names the most restrictive players', () => {
  const r = drawAssignments([p('A', 'only', ['C']), p('B', 'only', ['C']), p('C'), p('D')], seeded(3));
  assert.equal(r.ok, false);
  assert.ok(r.tightest.includes('A'));
  assert.ok(r.tightest.includes('B'));
});

test('drawAssignments needs at least 3 players', () => {
  assert.equal(drawAssignments([p('a'), p('b')]).ok, false);
});

test('randomBudget stays in range and rounds to 50', () => {
  assert.equal(randomBudget(500, 500, seeded(1)), 500);
  for (let s = 1; s < 100; s++) {
    const narrow = randomBudget(510, 540, seeded(s));
    assert.ok(narrow >= 510 && narrow <= 540, String(narrow));
    const wide = randomBudget(500, 2000, seeded(s));
    assert.ok(wide >= 500 && wide <= 2000);
    assert.equal(wide % 50, 0);
  }
});

test('hint window opens 24 hours before reveal', () => {
  const reveal = 1_000_000_000_000;
  assert.equal(hintWindowOpen(reveal, reveal - 25 * HOUR), false);
  assert.equal(hintWindowOpen(reveal, reveal - 23 * HOUR), true);
});

test('leaderboard averages per santa, skips unrated, sorts high first', () => {
  const pairs = { a: 'b', b: 'c', c: 'a' };
  const ratings = { b: { stars: 4 }, c: { stars: 2 } }; // a rated nobody's... a's santa (c) unrated
  const board = leaderboard(ratings, pairs);
  assert.deepEqual(board, [
    { santaId: 'a', avg: 4, count: 1 },
    { santaId: 'b', avg: 2, count: 1 },
  ]);
});

test('dareTargets returns every santa tied for lowest', () => {
  const board = [
    { santaId: 'x', avg: 5, count: 1 },
    { santaId: 'y', avg: 2, count: 1 },
    { santaId: 'z', avg: 2, count: 1 },
  ];
  assert.deepEqual(dareTargets(board).sort(), ['y', 'z']);
  assert.deepEqual(dareTargets([]), []);
});

test('makeCode uses the unambiguous alphabet and length 6; makeId length 12', () => {
  const code = makeCode(seeded(9));
  assert.match(code, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
  assert.equal(makeId(seeded(9)).length, 12);
});
