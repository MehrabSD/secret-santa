// Firebase Realtime Database store: same interface as store-memory.js.
const SDK = 'https://www.gstatic.com/firebasejs/11.0.2';

export async function createFirebaseStore(config) {
  const { initializeApp } = await import(`${SDK}/firebase-app.js`);
  const { getDatabase, ref, get, update, onValue } = await import(`${SDK}/firebase-database.js`);
  const db = getDatabase(initializeApp(config));
  return {
    kind: 'firebase',
    async get(path) {
      const snap = await get(ref(db, path));
      return snap.exists() ? snap.val() : null;
    },
    async update(updates) {
      await update(ref(db), updates);
    },
    on(path, cb) {
      return onValue(ref(db, path), (snap) => cb(snap.exists() ? snap.val() : null));
    },
  };
}
