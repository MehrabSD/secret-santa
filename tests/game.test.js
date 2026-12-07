import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../js/store-memory.js';
import * as g from '../js/game.js';
import { HOUR } from '../js/logic.js';
import { decryptWith } from '../js/crypto.js';

const T0 = 1_800_000_000_000;
const REVEAL = T0 + 72 * HOUR;
const HINT_TIME = REVEAL - 2 * HOUR;

async function setup({ budgetOn = true, dareOn = true } = {}) {
  const store = createMemoryStore();
  const host = await g.createGame(store, {
    name: 'Host', pin: '1111', budgetOn, min: 500, max: 1500, dareOn, revealAt: REVEAL,
  }, T0);
  const asha = await g.joinGame(store, host.code, 'Asha', '2222', T0);
  const ben = await g.joinGame(store, host.code, 'Ben', '3333', T0);
  const cara = await g.joinGame(store, host.code, 'Cara', '4444', T0);
  return { store, host, asha, ben, cara, all: [host, asha, ben, cara] };
}

test('createGame gives a 6-char code and a lobby with the host as a player', async () => {
  const { store, host } = await setup();
  assert.match(host.code, /^[A-Z2-9]{6}$/);
  const meta = await store.get(`games/${host.code}/meta`);
  assert.equal(meta.phase, 'lobby');
  assert.equal(meta.hostId, host.playerId);
  const players = await store.get(`games/${host.code}/players`);
  assert.equal(Object.keys(players).length, 4);
});

test('createGame never leaves a game without meta (Firebase rule: games/$code needs meta)', async () => {
  const inner = createMemoryStore();
  const store = {
    ...inner,
    async update(u) {
      await inner.update(u);
      const games = (await inner.get('games')) || {};
      for (const [code, gm] of Object.entries(games)) assert.ok(gm.meta, `game ${code} written without meta`);
    },
  };
  await g.createGame(store, { name: 'H', pin: '1234', budgetOn: false, dareOn: false, revealAt: REVEAL }, T0);
});

test('createGame validates pin, name, budget and reveal date', async () => {
  const store = createMemoryStore();
  const base = { name: 'H', pin: '1234', budgetOn: true, min: 500, max: 1000, dareOn: false, revealAt: REVEAL };
  await assert.rejects(g.createGame(store, { ...base, pin: '12a4' }, T0), /4-digit PIN/);
  await assert.rejects(g.createGame(store, { ...base, name: '  ' }, T0), /name/i);
  await assert.rejects(g.createGame(store, { ...base, min: 2000 }, T0), /budget/i);
  await assert.rejects(g.createGame(store, { ...base, revealAt: T0 - 1 }, T0), /future/i);
});

test('join with unknown code or a taken name is refused', async () => {
  const { store, host } = await setup();
  await assert.rejects(g.joinGame(store, 'ZZZZZZ', 'X', '1234', T0), /No game with that code/);
  await assert.rejects(g.joinGame(store, host.code, ' asha ', '9999', T0), /That name is taken/);
});

test('join code is case-insensitive', async () => {
  const { store, host } = await setup();
  const s = await g.joinGame(store, host.code.toLowerCase(), 'Dev', '5555', T0);
  assert.equal(s.code, host.code);
});

test('rejoin restores the same session; wrong pin refused', async () => {
  const { store, host, ben } = await setup();
  const again = await g.rejoin(store, host.code, 'BEN', '3333');
  assert.equal(again.playerId, ben.playerId);
  await assert.rejects(g.rejoin(store, host.code, 'Ben', '0000'), /Wrong name or PIN/);
});

test('restrictions are saved and only editable in the lobby', async () => {
  const { store, host, asha, ben } = await setup();
  await g.setRestriction(store, asha, 'block', [ben.playerId]);
  const p = await store.get(`games/${host.code}/players/${asha.playerId}`);
  assert.equal(p.mode, 'block');
  assert.deepEqual(p.list, [ben.playerId]);
  await g.runDraw(store, host);
  await assert.rejects(g.setRestriction(store, asha, 'none', []), /locked/i);
});

test('"only these" with nobody ticked is refused', async () => {
  const { store, asha } = await setup();
  await assert.rejects(g.setRestriction(store, asha, 'only', []), /Tick at least one person/);
});

test('impossible draw caused by one player names them in a readable sentence', async () => {
  const { store, host, asha, ben, cara } = await setup();
  await g.setRestriction(store, asha, 'block', [host.playerId, ben.playerId, cara.playerId]);
  await assert.rejects(g.runDraw(store, host), /Can't draw: Asha's choices leave nobody they can get\./);
});

test('only the host can draw', async () => {
  const { store, asha } = await setup();
  await assert.rejects(g.runDraw(store, asha), /Only the host/);
});

test('draw: each player can decrypt only their own assignment, which respects restrictions', async () => {
  const { store, host, asha, ben, cara, all } = await setup();
  await g.setRestriction(store, asha, 'only', [cara.playerId]);
  await g.runDraw(store, host);
  const mine = await g.readMine(store, asha);
  assert.equal(mine.receiverId, cara.playerId);
  assert.equal(mine.receiverName, 'Cara');
  assert.ok(mine.budget >= 500 && mine.budget <= 1500 && mine.budget % 50 === 0);
  const bensBox = await store.get(`games/${host.code}/secret/${ben.playerId}`);
  await assert.rejects(decryptWith(asha.privateJwk, bensBox));
  const receivers = await Promise.all(all.map(async (s) => (await g.readMine(store, s)).receiverId));
  assert.equal(new Set(receivers).size, 4);
});

test('budget off: no budget in assignment', async () => {
  const { store, host, ben } = await setup({ budgetOn: false });
  await g.runDraw(store, host);
  assert.equal((await g.readMine(store, ben)).budget, null);
});

test('impossible restrictions: error names the players, nothing written', async () => {
  const { store, host, asha, ben, cara } = await setup();
  await g.setRestriction(store, asha, 'only', [cara.playerId]);
  await g.setRestriction(store, ben, 'only', [cara.playerId]);
  await assert.rejects(g.runDraw(store, host), /Asha.*Ben|Ben.*Asha/);
  assert.equal((await store.get(`games/${host.code}/meta`)).phase, 'lobby');
  assert.equal(await store.get(`games/${host.code}/secret`), null);
});

test('reopen lobby allowed before hint day, refused after', async () => {
  const { store, host } = await setup();
  await g.runDraw(store, host);
  await g.reopenLobby(store, host, T0);
  assert.equal((await store.get(`games/${host.code}/meta`)).phase, 'lobby');
  assert.equal(await store.get(`games/${host.code}/secret`), null);
  await g.runDraw(store, host);
  await assert.rejects(g.reopenLobby(store, host, HINT_TIME), /hints are open/i);
});

test('host can remove a player in the lobby', async () => {
  const { store, host, cara } = await setup();
  await g.removePlayer(store, host, cara.playerId);
  assert.equal(await store.get(`games/${host.code}/players/${cara.playerId}`), null);
  await assert.rejects(g.rejoin(store, host.code, 'Cara', '4444'), /Wrong name or PIN/);
});

test('hints: refused before the window, delivered anonymously inside it, editable', async () => {
  const { store, host, all } = await setup();
  await g.runDraw(store, host);
  const santa = all[1];
  const mine = await g.readMine(store, santa);
  const receiver = all.find((s) => s.playerId === mine.receiverId);
  await assert.rejects(g.sendHint(store, santa, 'it glows', T0), /24 hours before/);
  await g.sendHint(store, santa, 'it glows', HINT_TIME);
  await g.sendHint(store, santa, 'it glows in the dark', HINT_TIME);
  assert.equal(await g.readHint(store, receiver), 'it glows in the dark');
  assert.equal(await g.readSentHint(store, santa), 'it glows in the dark');
  const other = all.find((s) => s !== santa && s !== receiver);
  assert.equal(await g.readHint(store, other) === 'it glows in the dark', false);
});

test('rating needs 1-5 stars and the rating window', async () => {
  const { store, host, asha } = await setup();
  await g.runDraw(store, host);
  await assert.rejects(g.rate(store, asha, 4, '', T0), /24 hours before/);
  await assert.rejects(g.rate(store, asha, 6, '', HINT_TIME), /1 to 5/);
  await g.rate(store, asha, 4, 'nice', HINT_TIME);
  assert.deepEqual(
    { ...(await store.get(`games/${host.code}/ratings/${asha.playerId}`)), at: 0 },
    { stars: 4, comment: 'nice', at: 0 },
  );
});

test('reveal publishes pairs, hints, and the dare for the lowest-rated santa(s)', async () => {
  const { store, host, all } = await setup();
  await g.runDraw(store, host);
  const santaOf = {};
  for (const s of all) santaOf[(await g.readMine(store, s)).receiverId] = s.playerId;
  // Three receivers rate; one does not.
  const stars = [5, 4, 2];
  for (let i = 0; i < 3; i++) await g.rate(store, all[i], stars[i], '', HINT_TIME);
  const firstSanta = all.find((s) => s.playerId === santaOf[all[0].playerId]);
  await g.sendHint(store, firstSanta, 'shiny', HINT_TIME);
  await assert.rejects(g.reveal(store, host, '  ', HINT_TIME), /Write the dare/);
  await g.reveal(store, host, 'Sing a carol', HINT_TIME);
  const r = await store.get(`games/${host.code}/reveal`);
  assert.equal(Object.keys(r.pairs).length, 4);
  assert.equal(r.hints[all[0].playerId], 'shiny');
  assert.deepEqual(r.dare, { text: 'Sing a carol', targets: [santaOf[all[2].playerId]] });
  assert.equal((await store.get(`games/${host.code}/meta`)).phase, 'revealed');
});

test('reveal with dare off or no ratings has no dare targets', async () => {
  const { store, host } = await setup({ dareOn: false });
  await g.runDraw(store, host);
  await g.reveal(store, host, '', HINT_TIME);
  assert.equal((await store.get(`games/${host.code}/reveal`)).dare, null);
});

test('memory store notifies subscribers on change', async () => {
  const store = createMemoryStore();
  const seen = [];
  const off = store.on('games/X/meta', (v) => seen.push(v && v.phase));
  await store.update({ 'games/X/meta': { phase: 'lobby' } });
  await store.update({ 'games/X/meta/phase': 'drawn' });
  await store.update({ 'games/Y/meta': { phase: 'lobby' } });
  off();
  await store.update({ 'games/X/meta/phase': 'revealed' });
  assert.deepEqual(seen, [null, 'lobby', 'drawn']);
});
