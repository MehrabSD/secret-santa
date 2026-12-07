// Pure game rules: no storage, no DOM. Every random choice takes an rng() -> [0,1).

export const HOUR = 3600000;
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function cryptoRandom() {
  const a = new Uint32Array(1);
  globalThis.crypto.getRandomValues(a);
  return a[0] / 4294967296;
}

function pick(chars, len, rng) {
  let out = '';
  for (let i = 0; i < len; i++) out += chars[Math.floor(rng() * chars.length)];
  return out;
}

export const makeCode = (rng = cryptoRandom) => pick(CODE_ALPHABET, 6, rng);
export const makeId = (rng = cryptoRandom) =>
  pick('abcdefghijklmnopqrstuvwxyz0123456789', 12, rng);

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Ids this player may be assigned as receiver. Never themselves. */
export function allowedReceivers(player, players) {
  const others = players.map((p) => p.id).filter((id) => id !== player.id);
  const list = new Set(player.list || []);
  if (player.mode === 'block') return others.filter((id) => !list.has(id));
  if (player.mode === 'only') return others.filter((id) => list.has(id));
  return others;
}

/** Santas whose options are too narrow to all be satisfied (a Hall's-condition breach). */
function findTightest(players, allowed) {
  for (const p of players) {
    const mine = new Set(allowed[p.id]);
    const group = players.filter((q) => allowed[q.id].every((r) => mine.has(r)));
    if (group.length > mine.size) return group.map((q) => q.id);
  }
  const min = Math.min(...players.map((p) => allowed[p.id].length));
  return players.filter((p) => allowed[p.id].length === min).map((p) => p.id);
}

/**
 * One random valid assignment santaId -> receiverId.
 * @returns {{ok:true, pairs:Object}|{ok:false, tightest:string[], unreachable:string[], tooFew?:true}}
 */
export function drawAssignments(players, rng = Math.random) {
  if (players.length < 3) return { ok: false, tightest: [], unreachable: [], tooFew: true };
  const allowed = {};
  for (const p of players) allowed[p.id] = allowedReceivers(p, players);

  const reachable = new Set(Object.values(allowed).flat());
  const unreachable = players.map((p) => p.id).filter((id) => !reachable.has(id));
  if (unreachable.length) return { ok: false, tightest: [], unreachable };

  // Most-constrained Santa first; random tie order; random receiver order.
  const order = shuffle(players, rng).sort((a, b) => allowed[a.id].length - allowed[b.id].length);
  const options = order.map((p) => shuffle(allowed[p.id], rng));
  const taken = new Set();
  const pairs = {};
  let steps = 0;

  const place = (i) => {
    if (i === order.length) return true;
    if (++steps > 200000) return false;
    for (const r of options[i]) {
      if (taken.has(r)) continue;
      taken.add(r);
      pairs[order[i].id] = r;
      if (place(i + 1)) return true;
      taken.delete(r);
      delete pairs[order[i].id];
    }
    return false;
  };

  if (place(0)) return { ok: true, pairs };
  return { ok: false, tightest: findTightest(players, allowed), unreachable: [] };
}

/** Random budget in [min, max], on a multiple of 50 whenever one fits in the range. */
export function randomBudget(min, max, rng = Math.random) {
  const lo = Math.ceil(min / 50) * 50;
  const hi = Math.floor(max / 50) * 50;
  if (lo <= hi) return lo + 50 * Math.floor(rng() * ((hi - lo) / 50 + 1));
  return min + Math.floor(rng() * (max - min + 1));
}

export const hintWindowOpen = (revealAt, now = Date.now()) => now >= revealAt - 24 * HOUR;

/** ratings keyed by receiverId; pairs santaId -> receiverId. Unrated Santas are left out. */
export function leaderboard(ratings, pairs) {
  const board = [];
  for (const [santaId, receiverId] of Object.entries(pairs)) {
    const r = ratings?.[receiverId];
    if (!r || !r.stars) continue;
    board.push({ santaId, avg: r.stars, count: 1 });
  }
  return board.sort((a, b) => b.avg - a.avg);
}

export function dareTargets(board) {
  if (!board.length) return [];
  const low = Math.min(...board.map((b) => b.avg));
  return board.filter((b) => b.avg === low).map((b) => b.santaId);
}
