import * as game from './game.js';
import { hintWindowOpen, leaderboard, HOUR } from './logic.js';
import { decryptWith } from './crypto.js';
import { createMemoryStore } from './store-memory.js';
import { firebaseConfig } from './firebase-config.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
const preview = params.has('local') || !firebaseConfig;
// In preview mode each tab is its own player, so the session lives in sessionStorage.
const sessionBox = preview ? sessionStorage : localStorage;
const SESSION_KEY = 'ss-session';

let store;
const state = {
  session: null,
  game: undefined, // undefined = loading, null = missing
  mine: null,
  hintIn: null,
  hintOut: null,
  home: params.get('code') ? 'join' : 'menu',
  stars: 0,
  restriction: null, // local edit of my mode/list before it is saved
  msg: {},           // per-form messages: { key: {error|ok} }
  busy: null,
};
const drafts = {};
const cache = {};
let unsubscribe = null;

/* ---------- tiny DOM helper (all text goes in as text nodes) ---------- */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'value' || k === 'checked' || k === 'disabled') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
/** Append children, skipping null/false (Element.append would print "null"). */
const put = (el, ...kids) => el.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
const svg = (markup) => {
  const t = document.createElement('template');
  t.innerHTML = markup.trim(); // static markup only, never data
  return t.content.firstChild;
};
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6L2.5 9.4l6.6-.8z"/></svg>';
const SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M12 3v12M7 8l5-5 5 5M5 13v7h14v-7"/></svg>';

/* ---------- formatting ---------- */
const rupees = (n) => '₹' + Number(n).toLocaleString('en-IN');
const fmtDate = (ms) => new Date(ms).toLocaleString('en-IN', {
  weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
});
function fmtLeft(ms) {
  if (ms <= 0) return 'now';
  const d = Math.floor(ms / (24 * HOUR));
  const hr = Math.floor((ms % (24 * HOUR)) / HOUR);
  const m = Math.floor((ms % HOUR) / 60000);
  if (d) return `${d} day${d > 1 ? 's' : ''} ${hr} h`;
  if (hr) return `${hr} h ${m} min`;
  return `${Math.max(m, 1)} min`;
}
const toLocalInput = (ms) => {
  const d = new Date(ms);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};
const fromLocalInput = (v) => (v ? new Date(v).getTime() : NaN);
function defaultReveal() {
  const d = new Date(Date.now() + 7 * 24 * HOUR);
  d.setHours(19, 0, 0, 0);
  return d.getTime();
}

/* ---------- inputs that survive re-renders ---------- */
function input(id, props = {}, fallback = '') {
  const tag = props.multiline ? 'textarea' : 'input';
  const { multiline, ...rest } = props;
  return h(tag, {
    id, name: id, ...rest,
    value: id in drafts ? drafts[id] : fallback,
    oninput: (e) => { drafts[id] = e.target.value; },
  });
}
const val = (id, fallback = '') => (id in drafts ? drafts[id] : fallback);
function toggle(id, label, fallback) {
  const checked = id in drafts ? drafts[id] : fallback;
  return h('label', { class: 'switch' }, label,
    h('input', {
      type: 'checkbox', role: 'switch', id, checked,
      onchange: (e) => { drafts[id] = e.target.checked; render(); },
    }));
}
const isOn = (id, fallback) => (id in drafts ? drafts[id] : fallback);

/* ---------- actions ---------- */
async function act(key, fn) {
  if (state.busy) return;
  state.busy = key;
  state.msg[key] = null;
  render();
  try {
    const ok = await fn();
    state.msg[key] = ok ? { ok } : null;
  } catch (e) {
    console.error(e);
    state.msg[key] = { error: e.message || 'Something went wrong. Try again.' };
  } finally {
    state.busy = null;
    render();
  }
}
const message = (key) => {
  const m = state.msg[key];
  if (!m) return null;
  return m.error ? h('p', { class: 'error', role: 'alert' }, m.error) : h('p', { class: 'ok' }, m.ok);
};
const button = (key, label, onclick, cls = '') =>
  h('button', { class: `btn ${cls}`, type: 'button', disabled: !!state.busy, onclick: () => act(key, onclick) },
    state.busy === key ? 'Working…' : label);

function saveSession(s) {
  state.session = s;
  sessionBox.setItem(SESSION_KEY, JSON.stringify(s));
  for (const k of Object.keys(drafts)) delete drafts[k];
  watch();
}
function leave() {
  sessionBox.removeItem(SESSION_KEY);
  if (unsubscribe) unsubscribe();
  unsubscribe = null;
  Object.assign(state, { session: null, game: undefined, mine: null, hintIn: null, hintOut: null, home: 'menu', restriction: null, stars: 0, msg: {} });
  for (const k of Object.keys(cache)) delete cache[k];
  history.replaceState(null, '', location.pathname + (params.has('local') ? '?local' : ''));
  render();
}

/* ---------- live data ---------- */
async function decryptCached(key, box) {
  if (cache[key + ':box'] === box) return cache[key];
  cache[key + ':box'] = box;
  cache[key] = box ? await decryptWith(state.session.privateJwk, box).catch(() => null) : null;
  return cache[key];
}

function watch() {
  if (unsubscribe) unsubscribe();
  state.game = undefined;
  render();
  const { code, playerId } = state.session;
  unsubscribe = store.on(`games/${code}`, async (g) => {
    if (!state.session || state.session.code !== code) return;
    state.mine = await decryptCached('mine', g?.secret?.[playerId] || null);
    const hin = await decryptCached('hintIn', g?.hints?.[playerId]?.forReceiver || null);
    state.hintIn = hin ? hin.text : null;
    const out = state.mine ? g?.hints?.[state.mine.receiverId]?.forSanta : null;
    const hout = await decryptCached('hintOut', out || null);
    state.hintOut = hout ? hout.text : null;
    state.game = g;
    render();
  });
}

/* ---------- screens ---------- */
function homeScreen() {
  const wrap = h('div', null,
    h('h1', { class: 'brand' }, 'Secret', h('span', null, 'Santa')),
    h('p', { class: 'lede' }, 'Draw names, set budgets, swap hints, and find out who your Santa was.'),
  );
  const back = h('button', { class: 'linkish', type: 'button', onclick: () => { state.home = 'menu'; state.msg = {}; render(); } }, 'Back');

  if (state.home === 'menu') {
    wrap.append(h('div', { class: 'home-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => { state.home = 'host'; render(); } }, 'Host a game'),
      h('button', { class: 'btn gold', type: 'button', onclick: () => { state.home = 'join'; render(); } }, 'Join with a code'),
      h('button', { class: 'btn plain', type: 'button', onclick: () => { state.home = 'rejoin'; render(); } }, "I've joined before"),
    ));
    return wrap;
  }

  if (state.home === 'host') {
    const budgetOn = isOn('h-budget', false);
    wrap.append(h('section', { class: 'sheet' },
      h('h2', null, 'Host a game'),
      h('p', { class: 'muted small' }, 'You play too. You get a code to share with everyone.'),
      h('label', { for: 'h-name' }, 'Your name'),
      input('h-name', { type: 'text', autocomplete: 'given-name', maxlength: 30 }),
      h('label', { for: 'h-pin' }, 'Pick a 4-digit PIN'),
      input('h-pin', { type: 'password', inputmode: 'numeric', maxlength: 4, autocomplete: 'off' }),
      h('p', { class: 'field-note' }, 'You need your name and PIN to get back in on another phone.'),
      h('label', { for: 'h-reveal' }, 'Reveal date and time'),
      input('h-reveal', { type: 'datetime-local' }, toLocalInput(defaultReveal())),
      h('p', { class: 'field-note' }, 'Hints and ratings open 24 hours before this.'),
      toggle('h-budget', 'Random budget for each Santa', false),
      budgetOn ? h('div', { class: 'row' },
        h('div', null, h('label', { for: 'h-min' }, 'From ₹'), input('h-min', { type: 'number', inputmode: 'numeric', min: 1 }, '500')),
        h('div', null, h('label', { for: 'h-max' }, 'To ₹'), input('h-max', { type: 'number', inputmode: 'numeric', min: 1 }, '1500')),
      ) : null,
      toggle('h-dare', 'Dare for the lowest-rated Santa', true),
      button('host', 'Create game', async () => {
        const s = await game.createGame(store, {
          name: val('h-name'), pin: val('h-pin'),
          revealAt: fromLocalInput(val('h-reveal', toLocalInput(defaultReveal()))),
          budgetOn, min: Number(val('h-min', '500')), max: Number(val('h-max', '1500')),
          dareOn: isOn('h-dare', true),
        });
        saveSession(s);
      }),
      message('host'),
    ), back);
    return wrap;
  }

  const rejoining = state.home === 'rejoin';
  const key = rejoining ? 'rejoin' : 'join';
  wrap.append(h('section', { class: 'sheet' },
    h('h2', null, rejoining ? 'Log back in' : 'Join a game'),
    rejoining ? h('p', { class: 'muted small' }, 'Use the same name and PIN you joined with.') : null,
    h('label', { for: 'j-code' }, 'Game code'),
    input('j-code', { type: 'text', class: 'code-input', maxlength: 6, autocomplete: 'off', autocapitalize: 'characters' },
      (params.get('code') || '').toUpperCase()),
    h('label', { for: 'j-name' }, 'Your name'),
    input('j-name', { type: 'text', autocomplete: 'given-name', maxlength: 30 }),
    h('label', { for: 'j-pin' }, rejoining ? 'Your PIN' : 'Pick a 4-digit PIN'),
    input('j-pin', { type: 'password', inputmode: 'numeric', maxlength: 4, autocomplete: 'off' }),
    rejoining ? null : h('p', { class: 'field-note' }, 'You need your name and PIN to get back in on another phone.'),
    button(key, rejoining ? 'Log in' : 'Join', async () => {
      const code = val('j-code', params.get('code') || '');
      const s = rejoining
        ? await game.rejoin(store, code, val('j-name'), val('j-pin'))
        : await game.joinGame(store, code, val('j-name'), val('j-pin'));
      saveSession(s);
    }),
    message(key),
  ), back);
  return wrap;
}

function header(g, me) {
  const shareUrl = `${location.origin}${location.pathname}?${params.has('local') ? 'local&' : ''}code=${g.code}`;
  return h('header', { class: 'top' },
    h('div', { class: 'top-title' }, 'Secret Santa', h('small', null, `You're ${me.name}`)),
    h('button', {
      class: 'sticker', type: 'button', 'aria-label': `Share game code ${g.code}`,
      onclick: async () => {
        const text = `Join our Secret Santa! Code ${g.code}`;
        try {
          if (navigator.share) await navigator.share({ title: 'Secret Santa', text, url: shareUrl });
          else { await navigator.clipboard.writeText(`${text}: ${shareUrl}`); state.msg.share = { ok: 'Invite link copied.' }; render(); }
        } catch { /* share sheet closed */ }
      },
    }, g.code, svg(SHARE)),
  );
}

function playersOf(g) {
  return Object.entries(g.players || {})
    .map(([id, p]) => ({ id, ...p }))
    .sort((a, b) => a.joinedAt - b.joinedAt);
}

function lobbyScreen(g, me, isHost, players) {
  const others = players.filter((p) => p.id !== me.id);
  const r = state.restriction || { mode: me.mode || 'none', list: me.list || [] };
  const dirty = state.restriction && (state.restriction.mode !== (me.mode || 'none')
    || JSON.stringify([...state.restriction.list].sort()) !== JSON.stringify([...(me.list || [])].sort()));
  const setMode = (mode) => { state.restriction = { mode, list: mode === r.mode ? r.list : [] }; render(); };
  const host = players.find((p) => p.id === g.meta.hostId);

  const out = [
    h('section', { class: 'sheet' },
      h('h2', null, 'Waiting for the draw'),
      h('p', null, isHost ? 'Share the code. When everyone is in, draw names below.' : `${host?.name || 'The host'} will draw names once everyone is in.`),
      h('dl', { class: 'when' },
        h('div', null, h('dt', null, 'Reveal'), h('dd', null, fmtDate(g.meta.revealAt))),
        h('div', null, h('dt', null, 'Budget'), h('dd', null, g.meta.budgetOn ? `Random, ${rupees(g.meta.min)} to ${rupees(g.meta.max)}` : 'Your call')),
        h('div', null, h('dt', null, 'Dare'), h('dd', null, g.meta.dareOn ? 'For the lowest-rated Santa' : 'Off')),
      ),
      message('share'),
    ),
    h('section', { class: 'sheet' },
      h('h2', null, `Players (${players.length})`),
      h('ul', { class: 'people' }, players.map((p) => h('li', null,
        h('span', null, p.name, p.id === g.meta.hostId ? h('span', { class: 'host-mark' }, 'host') : null,
          p.id === me.id ? h('span', { class: 'you' }, ' (you)') : null),
        isHost && p.id !== me.id
          ? h('button', { class: 'linkish', type: 'button', onclick: () => act('remove', () => game.removePlayer(store, state.session, p.id)) }, 'Remove')
          : null,
      ))),
      message('remove'),
    ),
    h('section', { class: 'sheet' },
      h('h2', null, 'Who can you get?'),
      h('p', { class: 'muted small' }, 'Nobody sees your choice. It only shapes the draw.'),
      h('div', { class: 'segments', role: 'group', 'aria-label': 'Who you can get' },
        [['none', 'Anyone'], ['block', 'Anyone except'], ['only', 'Only these']].map(([mode, label]) =>
          h('button', { type: 'button', 'aria-pressed': String(r.mode === mode), onclick: () => setMode(mode) }, label)),
      ),
      r.mode === 'none'
        ? h('p', { class: 'muted small' }, 'You can be given anyone in the game.')
        : others.length
          ? h('div', { class: 'choices' }, others.map((p) => {
            const on = r.list.includes(p.id);
            return h('label', { class: `choice${on ? ' on' : ''}` },
              h('input', {
                type: 'checkbox', checked: on,
                onchange: () => {
                  const list = on ? r.list.filter((x) => x !== p.id) : [...r.list, p.id];
                  state.restriction = { mode: r.mode, list };
                  render();
                },
              }), p.name);
          }))
          : h('p', { class: 'muted small' }, 'Nobody else has joined yet.'),
      r.mode !== 'none' && others.length
        ? h('p', { class: 'field-note' }, r.mode === 'block' ? 'Ticked people will not be your receiver.' : 'Your receiver will be one of the ticked people.')
        : null,
      dirty || state.msg.restrict
        ? button('restrict', 'Save my choice', async () => {
          await game.setRestriction(store, state.session, r.mode, r.list);
          state.restriction = null;
          return 'Saved.';
        })
        : null,
      message('restrict'),
    ),
  ];

  if (isHost) {
    const budgetOn = isOn('s-budget', g.meta.budgetOn);
    out.push(h('section', { class: 'sheet host' },
      h('h2', null, 'Host controls'),
      h('label', { for: 's-reveal' }, 'Reveal date and time'),
      input('s-reveal', { type: 'datetime-local' }, toLocalInput(g.meta.revealAt)),
      toggle('s-budget', 'Random budget for each Santa', g.meta.budgetOn),
      budgetOn ? h('div', { class: 'row' },
        h('div', null, h('label', { for: 's-min' }, 'From ₹'), input('s-min', { type: 'number', inputmode: 'numeric', min: 1 }, String(g.meta.min || 500))),
        h('div', null, h('label', { for: 's-max' }, 'To ₹'), input('s-max', { type: 'number', inputmode: 'numeric', min: 1 }, String(g.meta.max || 1500))),
      ) : null,
      toggle('s-dare', 'Dare for the lowest-rated Santa', g.meta.dareOn),
      button('settings', 'Save settings', async () => {
        await game.updateSettings(store, state.session, {
          revealAt: fromLocalInput(val('s-reveal', toLocalInput(g.meta.revealAt))),
          budgetOn, min: Number(val('s-min', String(g.meta.min || 500))), max: Number(val('s-max', String(g.meta.max || 1500))),
          dareOn: isOn('s-dare', g.meta.dareOn),
        });
        for (const k of ['s-reveal', 's-budget', 's-min', 's-max', 's-dare']) delete drafts[k];
        return 'Settings saved.';
      }, 'plain'),
      message('settings'),
      button('draw', `Draw names for ${players.length} players`, () => game.runDraw(store, state.session), 'gold'),
      h('p', { class: 'field-note' }, 'Everyone sees their person right away. You can redraw until hints open.'),
      message('draw'),
    ));
  }
  return out;
}

function starPicker(current, onPick) {
  return h('div', { class: 'stars', role: 'group', 'aria-label': 'Rating' },
    [1, 2, 3, 4, 5].map((n) => h('button', {
      type: 'button', class: n <= current ? 'lit' : '', 'aria-label': `${n} star${n > 1 ? 's' : ''}`,
      'aria-pressed': String(n === current), onclick: () => onPick(n),
    }, svg(STAR))));
}
const starText = (n) => h('span', { class: 'stars-static', 'aria-label': `${n} of 5 stars` },
  '★'.repeat(n), h('span', { class: 'dim' }, '★'.repeat(5 - n)));

function drawnScreen(g, me, isHost, players) {
  const now = Date.now();
  const open = hintWindowOpen(g.meta.revealAt, now);
  const opensAt = g.meta.revealAt - 24 * HOUR;
  const mine = state.mine;
  const myRating = g.ratings?.[me.id];
  const out = [];

  out.push(mine
    ? h('div', { class: 'tag', role: 'group', 'aria-label': 'Your assignment' },
      h('p', { class: 'tag-for' }, "You're the Secret Santa for"),
      h('p', { class: 'tag-name' }, mine.receiverName),
      mine.budget ? h('p', { class: 'tag-budget' }, 'Spend about ', h('strong', null, rupees(mine.budget))) : null)
    : h('section', { class: 'sheet' }, h('p', null, 'Opening your gift tag…')));

  out.push(h('section', { class: 'sheet' },
    h('dl', { class: 'when' },
      h('div', null, h('dt', null, open ? 'Hints and ratings' : 'Hints open in'), h('dd', null, open ? 'Open now' : fmtLeft(opensAt - now))),
      h('div', null, h('dt', null, 'Reveal'), h('dd', null, fmtDate(g.meta.revealAt))),
    ),
  ));

  // Hint to my receiver
  const hintSheet = h('section', { class: 'sheet' }, h('h2', null, mine ? `Your hint for ${mine.receiverName}` : 'Your hint'));
  if (!open) {
    put(hintSheet, h('p', { class: 'muted' }, `Send one cryptic clue about the gift from ${fmtDate(opensAt)}. It arrives without your name.`));
  } else {
    if (state.hintOut) put(hintSheet, h('p', { class: 'muted small' }, 'Sent:'), h('p', { class: 'received' }, state.hintOut));
    put(hintSheet, 
      h('label', { for: 'hint' }, state.hintOut ? 'Change your hint' : 'Write a cryptic clue about the gift'),
      input('hint', { multiline: true, class: 'hand', maxlength: 300, placeholder: 'It is round, but not a ball…' }),
      button('hint', state.hintOut ? 'Update hint' : 'Send hint', async () => {
        await game.sendHint(store, state.session, val('hint'));
        delete drafts.hint;
        return 'Hint sent.';
      }),
      message('hint'),
    );
  }
  out.push(hintSheet);

  // Hint from my Santa
  out.push(h('section', { class: 'sheet' },
    h('h2', null, 'A hint from your Santa'),
    state.hintIn ? h('p', { class: 'received' }, state.hintIn)
      : h('p', { class: 'muted' }, open ? 'Nothing yet. Check back later.' : `Hints arrive from ${fmtDate(opensAt)}.`),
  ));

  // Rate my Santa
  const rateSheet = h('section', { class: 'sheet' }, h('h2', null, "Rate your Santa's gift"));
  if (!open) {
    put(rateSheet, h('p', { class: 'muted' }, 'Once you have your gift, rate it here. Your Santa stays anonymous until the reveal.'));
  } else {
    const stars = state.stars || myRating?.stars || 0;
    put(rateSheet, 
      starPicker(stars, (n) => { state.stars = n; render(); }),
      input('comment', { type: 'text', maxlength: 120, placeholder: 'Add a note (optional)' }, myRating?.comment || ''),
      button('rate', myRating ? 'Update rating' : 'Save rating', async () => {
        await game.rate(store, state.session, stars, val('comment', myRating?.comment || ''));
        state.stars = 0;
        return 'Rating saved.';
      }),
      message('rate'),
    );
  }
  out.push(rateSheet);

  if (isHost) {
    const rated = Object.keys(g.ratings || {}).length;
    const hinted = Object.keys(g.hints || {}).length;
    const box = h('section', { class: 'sheet host' },
      h('h2', null, 'Host controls'),
      h('dl', { class: 'when' },
        h('div', null, h('dt', null, 'Hints sent'), h('dd', null, `${hinted} of ${players.length}`)),
        h('div', null, h('dt', null, 'Ratings in'), h('dd', null, `${rated} of ${players.length}`)),
      ),
    );
    if (g.meta.dareOn) {
      put(box, 
        h('label', { for: 'dare' }, 'The dare for the lowest-rated Santa'),
        input('dare', { multiline: true, maxlength: 200, placeholder: 'Sing a carol in front of everyone' }),
      );
    }
    put(box, 
      button('reveal', 'Reveal everyone', async () => {
        await game.reveal(store, state.session, val('dare'));
      }, 'gold'),
      rated < players.length ? h('p', { class: 'field-note' }, 'Ratings still missing are left off the leaderboard.') : null,
      message('reveal'),
    );
    if (!open) {
      put(box, 
        h('label', { for: 'd-reveal' }, 'Move the reveal'),
        input('d-reveal', { type: 'datetime-local' }, toLocalInput(g.meta.revealAt)),
        button('move', 'Save reveal date', async () => {
          await game.updateSettings(store, state.session, { revealAt: fromLocalInput(val('d-reveal', toLocalInput(g.meta.revealAt))) });
          delete drafts['d-reveal'];
          return 'Reveal date saved.';
        }, 'plain'),
        message('move'),
        button('reopen', 'Reopen lobby and redraw', () => game.reopenLobby(store, state.session), 'plain'),
        message('reopen'),
      );
    }
    out.push(box);
  }
  return out;
}

function revealScreen(g, me, players) {
  const r = g.reveal || {};
  const pairs = r.pairs || {};
  const name = (id) => players.find((p) => p.id === id)?.name || 'Someone who left';
  const board = leaderboard(g.ratings || {}, pairs);
  const out = [];
  let i = 0;

  const targets = r.dare?.targets || [];
  if (r.dare && targets.length) {
    out.push(h('section', { class: 'dare reveal-in', style: `--i:${i++}` },
      h('h2', null, targets.length > 1 ? 'Tied for the lowest rating, the dare goes to' : 'Lowest rating, so the dare goes to'),
      h('p', { class: 'who' }, targets.map(name).join(' & ')),
      h('p', { class: 'what' }, r.dare.text),
    ));
  }

  out.push(h('h2', { style: 'margin:8px 0 12px' }, 'Who was whose Santa'));
  const mineFirst = Object.entries(pairs).sort(([a], [b]) => (a === me.id ? -1 : b === me.id ? 1 : name(a).localeCompare(name(b))));
  out.push(h('div', { class: 'pairs' }, mineFirst.map(([santa, receiver]) => h('div', { class: 'tag pair reveal-in', style: `--i:${i++}` },
    h('p', { class: 'tag-for' }, `${name(receiver)}'s Santa was`),
    h('p', { class: 'tag-name' }, name(santa)),
    r.budgets?.[santa] ? h('p', { class: 'small muted' }, `Budget ${rupees(r.budgets[santa])}`) : null,
    r.hints?.[receiver] ? h('p', { class: 'hint-line' }, 'Hint: ', h('span', { class: 'hand' }, r.hints[receiver])) : null,
  ))));

  out.push(h('section', { class: 'sheet' },
    h('h2', null, 'Santa leaderboard'),
    board.length
      ? h('ol', { class: 'board' }, board.map((b) => {
        const rating = g.ratings[pairs[b.santaId]];
        return h('li', null,
          h('span', { class: 'name' }, name(b.santaId)),
          starText(b.avg),
          rating?.comment ? h('span', { class: 'comment' }, `“${rating.comment}” from ${name(pairs[b.santaId])}`) : null);
      }))
      : h('p', { class: 'muted' }, 'Nobody rated their gift.'),
  ));
  return out;
}

function gameScreen() {
  const g = state.game;
  if (g === undefined) return h('p', { class: 'loading' }, 'Unwrapping…');
  const { playerId, code } = state.session;
  if (!g || !g.meta) {
    return h('section', { class: 'sheet' }, h('h2', null, 'Game not found'),
      h('p', null, `There is no game with code ${code} any more.`),
      h('button', { class: 'btn', type: 'button', onclick: leave }, 'Start over'));
  }
  g.code = code;
  const players = playersOf(g);
  const me = players.find((p) => p.id === playerId);
  if (!me) {
    return h('section', { class: 'sheet' }, h('h2', null, "You're not in this game"),
      h('p', null, 'The host removed you from the player list. Ask them, then join again.'),
      h('button', { class: 'btn', type: 'button', onclick: leave }, 'Start over'));
  }
  const isHost = g.meta.hostId === playerId;
  const body = g.meta.phase === 'lobby' ? lobbyScreen(g, me, isHost, players)
    : g.meta.phase === 'drawn' ? drawnScreen(g, me, isHost, players)
      : revealScreen(g, me, players);
  return h('div', null, header(g, me), body,
    h('div', { class: 'foot' },
      h('button', { class: 'linkish', type: 'button', onclick: () => { if (confirmLeave()) leave(); } }, 'Log out on this phone')));
}

function confirmLeave() {
  return window.confirm('Log out on this phone? You can get back in with the game code, your name and PIN.');
}

/* ---------- render with focus kept ---------- */
let lastPhase = null;
function render() {
  const active = document.activeElement;
  const activeId = active && app.contains(active) ? active.id : null;
  const sel = activeId && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
  const view = state.session ? gameScreen() : homeScreen();
  const phase = state.game?.meta?.phase;
  // Only animate the reveal the first time it is shown.
  if (phase === 'revealed' && lastPhase === 'revealed') {
    view.querySelectorAll('.reveal-in').forEach((el) => el.classList.remove('reveal-in'));
  }
  if (phase) lastPhase = phase;
  app.replaceChildren(view);
  if (activeId) {
    const el = document.getElementById(activeId);
    if (el) {
      el.focus({ preventScroll: true });
      if (sel && el.setSelectionRange) { try { el.setSelectionRange(...sel); } catch { /* number inputs */ } }
    }
  }
}

/* ---------- start ---------- */
async function start() {
  if (preview) {
    store = createMemoryStore({ persistKey: 'ss-preview-db' });
    const banner = document.getElementById('banner');
    banner.textContent = firebaseConfig
      ? 'Preview mode: games stay in this browser only.'
      : 'Preview mode: Firebase is not set up yet, so games stay in this browser only. Open more tabs to play as other people.';
    banner.hidden = false;
  } else {
    const { createFirebaseStore } = await import('./store-firebase.js');
    store = await createFirebaseStore(firebaseConfig);
  }
  try { state.session = JSON.parse(sessionBox.getItem(SESSION_KEY)); } catch { state.session = null; }
  if (state.session && params.get('code') && params.get('code').toUpperCase() !== state.session.code) {
    state.session = null; // invite link for a different game
  }
  if (state.session) watch(); else render();
  // Keep countdowns and "hints open" fresh.
  setInterval(() => { if (state.session && !state.busy && !document.activeElement?.matches('input, textarea')) render(); }, 30000);
}

start().catch((e) => {
  console.error(e);
  app.replaceChildren(h('section', { class: 'sheet' }, h('h2', null, "Couldn't connect"),
    h('p', null, 'Check your internet connection and reload the page.')));
});
