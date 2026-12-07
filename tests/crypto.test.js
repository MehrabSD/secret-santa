import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newKeyPair, encryptFor, decryptWith, loginKey } from '../js/crypto.js';

test('encryptFor / decryptWith round-trip', async () => {
  const k = await newKeyPair();
  const box = await encryptFor(k.publicJwk, { receiverId: 'x', budget: 1500 });
  assert.equal(typeof box, 'string');
  assert.deepEqual(await decryptWith(k.privateJwk, box), { receiverId: 'x', budget: 1500 });
});

test('a different key cannot decrypt', async () => {
  const a = await newKeyPair();
  const b = await newKeyPair();
  const box = await encryptFor(a.publicJwk, { secret: 1 });
  await assert.rejects(() => decryptWith(b.privateJwk, box));
});

test('long text (a 300-char hint) round-trips', async () => {
  const k = await newKeyPair();
  const text = 'ho '.repeat(100);
  assert.deepEqual(await decryptWith(k.privateJwk, await encryptFor(k.publicJwk, { text })), { text });
});

test('loginKey ignores name case/spaces and depends on pin and code', async () => {
  const a = await loginKey('ABC123', ' Riya ', '1234');
  assert.equal(a, await loginKey('ABC123', 'riya', '1234'));
  assert.notEqual(a, await loginKey('ABC123', 'riya', '1235'));
  assert.notEqual(a, await loginKey('ABC124', 'riya', '1234'));
  assert.match(a, /^[0-9a-f]{64}$/);
});
