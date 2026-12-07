// Game actions. Every function takes the store first; sessions are { code, playerId, privateJwk }.
import {
  drawAssignments, allowedReceivers, randomBudget, hintWindowOpen, leaderboard, dareTargets, makeCode, makeId,
} from './logic.js';
import { newKeyPair, encryptFor, decryptWith, loginKey } from './crypto.js';

const fail = (msg) => { throw new Error(msg); };
const g = (code) => `games/${code}`;
const normCode = (code) => String(code || '').trim().toUpperCase();
const normName = (name) => String(name || '').trim().replace(/\s+/g, ' ');

function checkName(name) {
  if (!name) fail('Please enter your name.');
  if (name.length > 30) fail('Keep your name under 30 characters.');
}
function checkPin(pin) {
  if (!/^\d{4}$/.test(String(pin))) fail('Your PIN must be a 4-digit PIN (numbers only).');
}
function checkBudget(budgetOn, min, max) {
  if (!budgetOn) return;
  if (!(Number.isFinite(min) && Number.isFinite(max) && min > 0 && min <= max)) {
    fail('Set a budget range where the minimum is above 0 and not more than the maximum.');
  }
}

async function getMeta(store, code) {
  const meta = await store.get(`${g(code)}/meta`);
  if (!meta) fail('No game with that code. Check it with your host.');
  return meta;
}
async function hostMeta(store, s) {
  const meta = await getMeta(store, s.code);
  if (meta.hostId !== s.playerId) fail('Only the host can do that.');
  return meta;
}

/** extra(playerId) returns more paths to write in the same update. */
async function addPlayer(store, code, name, pin, now, extra = () => ({})) {
  const { publicJwk, privateJwk } = await newKeyPair();
  const playerId = makeId();
  const lk = await loginKey(code, name, pin);
  await store.update({
    ...extra(playerId),
    [`${g(code)}/players/${playerId}`]: { name, publicJwk, mode: 'none', list: [], joinedAt: now },
    [`logins/${lk}`]: { code, playerId, privateJwk },
  });
  return { code, playerId, privateJwk };
}

export async function createGame(store, opts, now = Date.now()) {
  const name = normName(opts.name);
  checkName(name);
  checkPin(opts.pin);
  const budgetOn = !!opts.budgetOn;
  const min = Number(opts.min);
  const max = Number(opts.max);
  checkBudget(budgetOn, min, max);
  if (!(Number(opts.revealAt) > now)) fail('Pick a reveal date in the future.');
  let code;
  do code = makeCode(); while (await store.get(`${g(code)}/meta`));
  return addPlayer(store, code, name, opts.pin, now, (playerId) => ({
    [`${g(code)}/meta`]: {
      hostId: playerId, phase: 'lobby', budgetOn,
      min: budgetOn ? min : 0, max: budgetOn ? max : 0,
      dareOn: !!opts.dareOn, revealAt: Number(opts.revealAt), createdAt: now,
    },
  }));
}

export async function joinGame(store, rawCode, rawName, pin, now = Date.now()) {
  const code = normCode(rawCode);
  const name = normName(rawName);
  checkName(name);
  checkPin(pin);
  const meta = await getMeta(store, code);
  if (meta.phase !== 'lobby') fail('Names have already been drawn in this game. Ask the host to reopen the lobby.');
  const players = (await store.get(`${g(code)}/players`)) || {};
  if (Object.values(players).some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    fail("That name is taken. If it's you, use \"I've joined before\".");
  }
  return addPlayer(store, code, name, pin, now);
}

export async function rejoin(store, rawCode, rawName, pin) {
  const code = normCode(rawCode);
  await getMeta(store, code);
  const login = await store.get(`logins/${await loginKey(code, normName(rawName), String(pin))}`);
  if (!login || login.code !== code) fail('Wrong name or PIN for this game.');
  if (!(await store.get(`${g(code)}/players/${login.playerId}`))) fail('Wrong name or PIN for this game.');
  return { code, playerId: login.playerId, privateJwk: login.privateJwk };
}

export async function setRestriction(store, s, mode, list) {
  const meta = await getMeta(store, s.code);
  if (meta.phase !== 'lobby') fail('Choices are locked once names are drawn.');
  if (!['none', 'block', 'only'].includes(mode)) fail('Unknown choice.');
  if (mode === 'only' && !(list || []).length) fail('Tick at least one person you could get.');
  await store.update({
    [`${g(s.code)}/players/${s.playerId}/mode`]: mode,
    [`${g(s.code)}/players/${s.playerId}/list`]: mode === 'none' ? [] : [...new Set(list)],
  });
}

export async function updateSettings(store, s, patch, now = Date.now()) {
  const meta = await hostMeta(store, s);
  if (meta.phase === 'revealed') fail('The game is already revealed.');
  const next = { ...meta };
  if ('revealAt' in patch) {
    if (!(Number(patch.revealAt) > now)) fail('Pick a reveal date in the future.');
    next.revealAt = Number(patch.revealAt);
  }
  if ('dareOn' in patch) next.dareOn = !!patch.dareOn;
  if ('budgetOn' in patch || 'min' in patch || 'max' in patch) {
    if (meta.phase !== 'lobby') fail('Budgets are fixed once names are drawn.');
    next.budgetOn = 'budgetOn' in patch ? !!patch.budgetOn : meta.budgetOn;
    next.min = 'min' in patch ? Number(patch.min) : meta.min;
    next.max = 'max' in patch ? Number(patch.max) : meta.max;
    checkBudget(next.budgetOn, next.min, next.max);
  }
  await store.update({ [`${g(s.code)}/meta`]: next });
}

export async function removePlayer(store, s, playerId) {
  const meta = await hostMeta(store, s);
  if (meta.phase !== 'lobby') fail('Players can only be removed before the draw.');
  if (playerId === meta.hostId) fail("The host can't remove themselves.");
  await store.update({ [`${g(s.code)}/players/${playerId}`]: null });
}

const nameList = (ids, players) => ids.map((id) => players[id]?.name || '?').join(', ');

export async function runDraw(store, s, rng = Math.random, now = Date.now()) {
  const meta = await hostMeta(store, s);
  if (meta.phase !== 'lobby') fail('Names are already drawn.');
  const players = (await store.get(`${g(s.code)}/players`)) || {};
  const list = Object.entries(players).map(([id, p]) => ({ id, mode: p.mode, list: p.list || [] }));
  const result = drawAssignments(list, rng);
  if (!result.ok) {
    if (result.tooFew) fail('You need at least 3 players to draw names.');
    if (result.unreachable.length) {
      fail(`Can't draw: nobody is allowed to get ${nameList(result.unreachable, players)}. Someone needs to unblock them.`);
    }
    if (result.tightest.length === 1) {
      const [id] = result.tightest;
      const none = !allowedReceivers(list.find((p) => p.id === id), list).length;
      fail(`Can't draw: ${players[id].name}'s choices leave ${none ? 'nobody they can get' : 'too few people to get'}. Ask them to loosen their choices.`);
    }
    const names = result.tightest.map((id) => players[id]?.name || '?');
    fail(`Can't draw: ${names.slice(0, -1).join(', ')} and ${names.at(-1)} allow too few people between them. Ask them to loosen their choices.`);
  }
  const budgets = {};
  const secret = {};
  for (const [santaId, receiverId] of Object.entries(result.pairs)) {
    budgets[santaId] = meta.budgetOn ? randomBudget(meta.min, meta.max, rng) : null;
    secret[santaId] = await encryptFor(players[santaId].publicJwk, {
      receiverId, receiverName: players[receiverId].name, budget: budgets[santaId],
    });
  }
  const hostSecret = await encryptFor(players[meta.hostId].publicJwk, { pairs: result.pairs, budgets });
  await store.update({
    [`${g(s.code)}/secret`]: secret,
    [`${g(s.code)}/hostSecret`]: hostSecret,
    [`${g(s.code)}/hints`]: null,
    [`${g(s.code)}/ratings`]: null,
    [`${g(s.code)}/meta/phase`]: 'drawn',
    [`${g(s.code)}/meta/drawnAt`]: now,
  });
}

export async function reopenLobby(store, s, now = Date.now()) {
  const meta = await hostMeta(store, s);
  if (meta.phase !== 'drawn') fail('Names have not been drawn.');
  if (hintWindowOpen(meta.revealAt, now)) fail('Too late to redraw: hints are open.');
  await store.update({
    [`${g(s.code)}/secret`]: null,
    [`${g(s.code)}/hostSecret`]: null,
    [`${g(s.code)}/hints`]: null,
    [`${g(s.code)}/ratings`]: null,
    [`${g(s.code)}/meta/phase`]: 'lobby',
  });
}

/** This player's own assignment { receiverId, receiverName, budget }, or null before the draw. */
export async function readMine(store, s) {
  const box = await store.get(`${g(s.code)}/secret/${s.playerId}`);
  return box ? decryptWith(s.privateJwk, box) : null;
}

function openWindow(meta, now, what) {
  if (meta.phase !== 'drawn') fail(meta.phase === 'lobby' ? 'Names have not been drawn yet.' : 'The game is already revealed.');
  if (!hintWindowOpen(meta.revealAt, now)) fail(`${what} open 24 hours before the reveal.`);
}

export async function sendHint(store, s, rawText, now = Date.now()) {
  const meta = await getMeta(store, s.code);
  openWindow(meta, now, 'Hints');
  const text = String(rawText || '').trim();
  if (!text) fail('Write a hint first.');
  if (text.length > 300) fail('Keep the hint under 300 characters.');
  const mine = await readMine(store, s);
  const players = await store.get(`${g(s.code)}/players`);
  const msg = { text };
  await store.update({
    [`${g(s.code)}/hints/${mine.receiverId}`]: {
      forReceiver: await encryptFor(players[mine.receiverId].publicJwk, msg),
      forSanta: await encryptFor(players[s.playerId].publicJwk, msg),
      forHost: await encryptFor(players[meta.hostId].publicJwk, msg),
      at: now,
    },
  });
}

/** The hint this player received, or null. */
export async function readHint(store, s) {
  const h = await store.get(`${g(s.code)}/hints/${s.playerId}`);
  return h ? (await decryptWith(s.privateJwk, h.forReceiver)).text : null;
}

/** The hint this player sent to their receiver, or null. */
export async function readSentHint(store, s) {
  const mine = await readMine(store, s);
  if (!mine) return null;
  const h = await store.get(`${g(s.code)}/hints/${mine.receiverId}`);
  return h ? (await decryptWith(s.privateJwk, h.forSanta)).text : null;
}

export async function rate(store, s, stars, rawComment = '', now = Date.now()) {
  const meta = await getMeta(store, s.code);
  openWindow(meta, now, 'Ratings');
  const n = Number(stars);
  if (!Number.isInteger(n) || n < 1 || n > 5) fail('Pick 1 to 5 stars.');
  const comment = String(rawComment || '').trim().slice(0, 120);
  await store.update({ [`${g(s.code)}/ratings/${s.playerId}`]: { stars: n, comment, at: now } });
}

export async function reveal(store, s, rawDare = '', now = Date.now()) {
  const meta = await hostMeta(store, s);
  if (meta.phase !== 'drawn') fail('Names have not been drawn yet.');
  const dareText = String(rawDare || '').trim();
  if (meta.dareOn && !dareText) fail('Write the dare first.');
  const { pairs, budgets } = await decryptWith(s.privateJwk, await store.get(`${g(s.code)}/hostSecret`));
  const ratings = (await store.get(`${g(s.code)}/ratings`)) || {};
  const rawHints = (await store.get(`${g(s.code)}/hints`)) || {};
  const hints = {};
  for (const [receiverId, h] of Object.entries(rawHints)) {
    hints[receiverId] = (await decryptWith(s.privateJwk, h.forHost)).text;
  }
  const targets = dareTargets(leaderboard(ratings, pairs));
  await store.update({
    [`${g(s.code)}/reveal`]: {
      pairs, budgets, hints, at: now,
      dare: meta.dareOn ? { text: dareText.slice(0, 200), targets } : null,
    },
    [`${g(s.code)}/meta/phase`]: 'revealed',
  });
}

