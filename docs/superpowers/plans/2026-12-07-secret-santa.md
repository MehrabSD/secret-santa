# Secret Santa Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A phone-first Secret Santa site (GitHub Pages + Firebase Realtime Database) with join codes, per-player restrictions, random budgets, hint day, ratings, dare and reveal.

**Architecture:** Static ES-module site, no build step. Pure game rules in `logic.js`, encryption in `crypto.js`, all reads/writes through a small store interface (`memory` for tests and `?local` preview, `firebase` for real), game actions in `game.js`, UI in `app.js`. Assignments and hints are RSA-encrypted to the reader's public key, so normal players cannot see each other's secrets even though game data is readable.

**Tech Stack:** HTML/CSS/vanilla JS, Firebase JS SDK v11 modular from `https://www.gstatic.com/firebasejs/11.0.2/`, WebCrypto (RSA-OAEP 2048, SHA-256), `node --test` (Node 24) for tests.

**Spec:** `docs/superpowers/specs/2026-12-07-secret-santa-design.md`

## Global Constraints
- Rupees only; budgets are whole numbers rounded to the nearest 50, inside [min, max].
- Hint window and rating window open at `revealAt - 24h`; close at reveal.
- Join code: 6 chars from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`. PIN: exactly 4 digits.
- Phases: `lobby` → `drawn` → `revealed`. Restrictions editable only in `lobby`. Host may reopen lobby only while `now < revealAt - 24h`.
- Dare goes to every Santa tied for the lowest average rating (Santas with no ratings are excluded).
- Shared data is untrusted: render all player text with `textContent`.

## Review Focus
1. Restrictions that make a draw impossible (e.g. two people who each allow only the same third person) → host sees a clear error naming the most restrictive players; nothing is written. Test in Task 1.
2. A player who joins on a second phone (cleared storage) → rejoin with code + name + PIN gets their assignment and hints back. Test in Task 3.
3. Two players with the same name (case-insensitive) → second join is refused. Test in Task 3.
4. Reveal with some ratings missing → leaderboard shows only rated Santas, the dare still picks the lowest; with zero ratings there is no dare target. Test in Task 1.
5. Budget mode where min == max, or the range is narrower than 50 → budget is still within [min, max]. Test in Task 1.

---

### Task 1: Game rules (`logic.js`)

**Files:** Create `js/logic.js`, `tests/logic.test.js`, `package.json` (`{"type":"module","scripts":{"test":"node --test tests/"}}`), `.gitignore`.

**Interfaces (produces):**
- `allowedReceivers(player, players) -> string[]` (player: `{id, mode:'none'|'block'|'only', list:string[]}`; never includes self)
- `drawAssignments(players, rng=Math.random) -> {ok:true, pairs:{[santaId]:receiverId}} | {ok:false, tightest:string[]}` (randomized backtracking, most-constrained Santa first; receivers form a permutation)
- `randomBudget(min, max, rng) -> number`
- `HOUR=3600000`; `hintWindowOpen(revealAt, now) -> bool`
- `leaderboard(ratings:{[receiverId]:{stars}}, pairs) -> [{santaId, avg, count}]` sorted desc by avg
- `dareTargets(board) -> string[]`
- `makeCode(rng) -> string`, `makeId(rng) -> string` (12 chars)

- [ ] Step 1: Write tests: draw never self-assigns and respects block/only across 200 seeded runs of a 6-player set; impossible set (A only→C, B only→C) returns `ok:false` with `tightest` containing A and B; `randomBudget(500,500)` = 500, `randomBudget(510,540)` in range, `randomBudget(500,2000)` multiple of 50; hint window false at 25 h before, true at 23 h; leaderboard skips unrated Santas; dare ties return both; empty ratings → `[]`.
- [ ] Step 2: `npm test` → fails (module missing).
- [ ] Step 3: Implement. Budget: pick a random multiple of 50 within [ceil(min/50)*50, floor(max/50)*50]; if that interval is empty, random integer in [min,max].
- [ ] Step 4: `npm test` → pass. `git init`, commit.

### Task 2: Encryption (`crypto.js`)

**Files:** Create `js/crypto.js`, `tests/crypto.test.js`.

**Interfaces (produces):** `newKeyPair() -> {publicJwk, privateJwk}`; `encryptFor(publicJwk, obj) -> string` (base64); `decryptWith(privateJwk, b64) -> obj`; `loginKey(code, name, pin) -> string` (hex SHA-256 of `code|name.trim().toLowerCase()|pin`). All async, use `globalThis.crypto.subtle`.

- [ ] Step 1: Tests: round-trip `{receiverId:'x', budget:1500}`; decrypt with another key rejects; `loginKey` is case-insensitive on name and differs by pin.
- [ ] Step 2–4: fail, implement, pass, commit.

### Task 3: Store + game actions (`store.js`, `game.js`)

**Files:** Create `js/store-memory.js`, `js/store-firebase.js`, `js/game.js`, `tests/game.test.js`.

**Interfaces:**
- Store: `{get(path)->Promise<any>, update(rootUpdates:{[path]:value})->Promise, on(path, cb)->unsubscribe}`. `createMemoryStore({persist?: 'localStorage'})` (optional localStorage + BroadcastChannel sync for `?local` multi-tab preview). `createFirebaseStore(config)`.
- Data paths: `games/{code}/meta` `{hostId, phase, budgetOn, min, max, dareOn, revealAt, createdAt}`; `games/{code}/players/{id}` `{name, publicJwk, mode, list, joinedAt}`; `games/{code}/secret/{id}` (encrypted `{receiverId, budget}`); `games/{code}/hostSecret` (encrypted pairs+budgets for host); `games/{code}/hints/{receiverId}` (encrypted to receiver); `games/{code}/ratings/{receiverId}` `{stars, comment}`; `games/{code}/reveal` `{pairs, budgets, hints, dare}`; `logins/{loginKey}` `{code, playerId, privateJwk}`.
- `game.js` (all take `store` first, return the session `{code, playerId, privateJwk}` where relevant): `createGame(store, {name, pin, budgetOn, min, max, dareOn, revealAt})`, `joinGame(store, code, name, pin)`, `rejoin(store, code, name, pin)`, `setRestriction(store, s, mode, list)`, `updateSettings(store, s, patch)`, `runDraw(store, s)`, `reopenLobby(store, s)`, `readMine(store, s) -> {receiverId, budget}`, `sendHint(store, s, text)`, `readHint(store, s) -> string|null`, `rate(store, s, stars, comment)`, `reveal(store, s, dareText)`.
- Errors thrown as `Error` with user-readable messages ("No game with that code", "That name is taken", "Wrong name or PIN", "Can't draw: …").

- [ ] Step 1: Tests with memory store simulating 4 players: create/join/duplicate name refused; restrictions saved; draw writes secrets each player can decrypt only with own key; rejoin restores session; hint send/read before window refused, inside window works; rate then reveal produces pairs, leaderboard-ready ratings and dare.
- [ ] Step 2–4: fail, implement, pass, commit. `store-firebase.js` is a thin mapping to `ref/get/update/onValue`; no node test (verified in Task 5).

### Task 4: UI (`index.html`, `css/style.css`, `js/app.js`)

**Files:** Create `index.html`, `css/style.css`, `js/app.js`, `js/firebase-config.js` (placeholder export `firebaseConfig = null`).

Screens: Home (Host a game / Join / I've joined before) → Lobby (players, my restrictions: none / block these / only these with checkboxes; host: budget toggle + min/max, dare toggle, reveal date-time, Draw button, share-code button) → Drawn (my receiver, my budget, countdown, hint box when open, received hint, star rating; host: reveal button with "x of n rated", reopen lobby) → Revealed (pairs list, leaderboard, dare card). Store choice: `?local` or missing config → memory store with a "preview mode" banner. Session saved to localStorage key `ss-session`. Festive dark-green/cream/red palette, phone-first, large tap targets.

- [ ] Step 1: Build it.
- [ ] Step 2: Verify in preview mode: host + 3 players in separate tabs go lobby → draw → hint → rate → reveal; screenshot each screen at 390×844 with headless Edge; check no console errors.
- [ ] Step 3: Commit.

### Task 5: Firebase + deploy

**Files:** Create `database.rules.json`, `README.md` (setup steps).

Rules: `games/$code` read/write true (no read at `games`), `logins/$k` read/write true (no read at `logins`), validators on string lengths (names ≤ 30, hints ≤ 300, comment ≤ 120, stars 1–5).

- [ ] Step 1: Guide the user through creating the Firebase project + Realtime DB, paste rules, fill `js/firebase-config.js`.
- [ ] Step 2: Create GitHub repo `secret-santa` (Chrome), push, enable Pages.
- [ ] Step 3: Verify live: two devices/tabs play a game end to end.
