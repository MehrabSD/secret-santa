# Secret Santa

A phone-first Secret Santa site. The host makes a game and shares a 6-letter code. Everyone joins on their own phone.

- Each player can block people, or choose "only these people", and the draw respects it.
- Budget mode gives every Santa their own random budget (₹, in steps of 50) inside the host's range.
- Starting 24 hours before the reveal, Santas send one anonymous cryptic hint, and receivers rate their gift.
- When the host taps Reveal, everyone sees who was whose Santa, the hints, the leaderboard and the dare for the lowest-rated Santa.

Assignments and hints are encrypted to each player's own key, so other players can't read them.
The host's phone runs the draw, so a host who opens developer tools could see the pairs.

## Run it locally (preview mode)

```
python -m http.server 8000
```

Open http://localhost:8000/?local. Data stays in that browser. Open extra tabs to play as other people.

## Tests

```
npm test
```

## Firebase setup (needed so phones can share a game)

1. Go to https://console.firebase.google.com, add a project (Analytics is not needed).
2. Under Build, open Realtime Database, create a database (any location), and start in locked mode.
3. On the database's Rules tab, paste the contents of `database.rules.json` and publish.
4. In Project settings, under Your apps, add a web app. Copy its `firebaseConfig` object into `js/firebase-config.js`
   (it must include `databaseURL`).
5. Push to GitHub. The site runs from GitHub Pages (Settings → Pages → main / root).

The Firebase web config is not a secret. It only identifies the project, and the database rules decide what's allowed.
