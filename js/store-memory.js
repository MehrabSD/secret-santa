// In-memory store with the same shape as the Firebase store.
// With { persistKey }, it saves to localStorage and syncs between tabs (preview mode).

const split = (path) => path.split('/').filter(Boolean);
const clone = (v) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));
const related = (a, b) => a === b || a.startsWith(b + '/') || b.startsWith(a + '/');

function read(tree, path) {
  let node = tree;
  for (const k of split(path)) {
    if (node === null || typeof node !== 'object' || !(k in node)) return null;
    node = node[k];
  }
  return clone(node);
}

function write(tree, path, value) {
  const keys = split(path);
  const last = keys.pop();
  const parents = [];
  let node = tree;
  for (const k of keys) {
    if (node[k] === null || typeof node[k] !== 'object') {
      if (value === null) return;
      node[k] = {};
    }
    parents.push([node, k]);
    node = node[k];
  }
  if (value === null) delete node[last];
  else node[last] = clone(value);
  // Prune empty objects, as Firebase does.
  for (let i = parents.length - 1; i >= 0; i--) {
    const [p, k] = parents[i];
    if (Object.keys(p[k]).length === 0) delete p[k];
    else break;
  }
}

export function createMemoryStore({ persistKey } = {}) {
  let tree = {};
  const storage = persistKey && globalThis.localStorage;
  if (storage) {
    try { tree = JSON.parse(storage.getItem(persistKey)) || {}; } catch { tree = {}; }
  }
  const subs = new Set();

  const notify = (changedPaths) => {
    for (const sub of [...subs]) {
      if (changedPaths && !changedPaths.some((p) => related(p, sub.path))) continue;
      const v = read(tree, sub.path);
      const s = JSON.stringify(v);
      if (s === sub.last) continue;
      sub.last = s;
      sub.cb(v);
    }
  };

  if (storage && globalThis.addEventListener) {
    globalThis.addEventListener('storage', (e) => {
      if (e.key !== persistKey) return;
      try { tree = JSON.parse(e.newValue) || {}; } catch { tree = {}; }
      notify(null);
    });
  }

  return {
    kind: 'memory',
    async get(path) {
      return read(tree, path);
    },
    async update(updates) {
      for (const [path, value] of Object.entries(updates)) write(tree, path, value ?? null);
      if (storage) storage.setItem(persistKey, JSON.stringify(tree));
      notify(Object.keys(updates));
    },
    on(path, cb) {
      const v = read(tree, path);
      const sub = { path, cb, last: JSON.stringify(v) };
      subs.add(sub);
      cb(v);
      return () => subs.delete(sub);
    },
  };
}
