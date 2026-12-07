# Secret Santa web app: design

## Intent
A phone-first Secret Santa site for a friend group. One person hosts from their phone and also plays.
Everyone else joins on their own phone with a code. The game runs over several days: join, draw,
a cryptic hint the day before the reveal, the gift exchange, ratings, then a reveal with a leaderboard
and a dare for the lowest-rated Santa.

## Goals
- Host creates a game, gets a 6-character join code, shares it. Host is also a player.
- Each player can restrict who they may be assigned: either **block** specific people or choose
  **only from** a specific list.
- Optional **budget mode** (host toggle): host sets min-max; every Santa gets their own random budget
  in that range (whole numbers, rounded to the nearest 50; rupees only).
- Draw respects every player's restriction, never assigns someone to themselves, and is a single
  random valid assignment. If no valid draw exists, the host is told and shown who is most restrictive.
- **Hint day:** starting 24 h before the reveal date the host set, each Santa can send one cryptic
  message (editable until the reveal) to their receiver. The receiver sees it immediately, anonymously.
- **Rating:** after the gift exchange, each receiver rates their still-anonymous Santa 1-5 stars
  (with an optional one-line comment). Rating before the reveal keeps it honest.
- **Dare (host toggle):** host types the dare. It is shown at the reveal against the lowest-average Santa
  (ties: all tied Santas get it).
- **Reveal (host button):** everyone's screen shows who was whose Santa, the hints, the rating
  leaderboard and the dare.
- Works from anywhere, any time, on any phone browser; nobody needs an account.

## Non-goals
- No accounts, email or push notifications. No wishlists or chat (can come later).
- Not tamper-proof against a technical friend opening browser dev tools.

## Anti-goals
- A player accidentally seeing someone else's assignment in normal use.
- Losing a player's identity if they close the tab (they must be able to come back days later).

## Constraints
- Free hosting only: static files on GitHub Pages (account MehrabSD), data in Firebase Realtime Database
  (Spark free plan). No server code; all logic runs in the browser.
- The user creates the Firebase project (about 5 minutes, guided) and pastes its web config into one file.

## Approaches considered
1. **GitHub Pages + Firebase Realtime Database (chosen by the user).** Always on, live updates, free.
   Cost: one-time Firebase setup; secrecy relies on unguessable keys, not a server.
2. Python server on the laptop. No signup, but same Wi-Fi only and the laptop must run for days.
3. Claude artifact with built-in database. Rejected: only people signed into the user's Claude org can write.

## Design
- **Stack:** plain HTML/CSS/JS (ES modules, no build step), Firebase JS SDK from the official CDN.
  Single page with hash-free view switching. Festive but readable, phone-first.
- **Identity (revised during planning):** joining asks for a name + 4-digit PIN. The browser makes an
  RSA key pair; the public key goes in the player record, the private key stays in localStorage and in
  an unlistable `logins/{sha256(code|name|pin)}` record so "I've joined before" works on a new phone.
  Assignments and hints are encrypted to the reader's public key (see the plan for exact paths).
- **Data (Realtime DB):**
  - `games/{code}`: settings (host token hash, budget on/off/min/max (₹), dare on/off, reveal date),
    phase (`lobby` → `drawn` → `revealed`), dare text (written at reveal).
  - `games/{code}/players/{playerId}`: name, PIN hash, restriction mode + list, joinedAt.
  - `games/{code}/secret/{playerToken}`: that player's assignment (receiver id, budget). The token is the
    key, so a player reads only their own path; players cannot list `secret`.
  - `games/{code}/hints/{receiverId}`: hint text (keyed by receiver, so the receiver can read it without
    learning who wrote it).
  - `games/{code}/ratings/{receiverId}`: stars + comment.
  - `games/{code}/reveal`: written by the host at reveal time: full pairs + budgets.
- **Phases & screens:** Home (Host / Join / Rejoin) → Lobby (player list, my restrictions; host sees
  settings) → Drawn (my receiver, my budget, countdown to hint day / reveal, hint box when open,
  received hint, rate-my-Santa) → Revealed (pairs, leaderboard, dare).
- **Draw:** host phone runs randomized backtracking over the allowed-receiver graph
  (shuffle, most-constrained Santa first), then writes each `secret/{token}`. Restrictions lock once drawn;
  host may "re-open lobby" to redraw before hint day.
- **Security rules:** lists and secret paths are not enumerable by players; known limit: the host's
  phone computes the draw, so a host using dev tools could see pairs. Acceptable for a friend group.

## Left to the builder
- Visual styling details, copy, animations for the reveal.
- Exact Firebase rules syntax, within the access model above.
