// Hybrid encryption: a fresh AES-GCM key per message, wrapped with the reader's RSA-OAEP public key.
// Box format: base64(wrappedKey) "." base64(iv) "." base64(ciphertext)

const subtle = () => globalThis.crypto.subtle;
const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };

const toB64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export async function newKeyPair() {
  const pair = await subtle().generateKey(
    { ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['encrypt', 'decrypt'],
  );
  return {
    publicJwk: await subtle().exportKey('jwk', pair.publicKey),
    privateJwk: await subtle().exportKey('jwk', pair.privateKey),
  };
}

export async function encryptFor(publicJwk, obj) {
  const pub = await subtle().importKey('jwk', publicJwk, RSA, false, ['encrypt']);
  const aes = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(obj));
  const cipher = await subtle().encrypt({ name: 'AES-GCM', iv }, aes, data);
  const wrapped = await subtle().encrypt(RSA, pub, await subtle().exportKey('raw', aes));
  return [toB64(wrapped), toB64(iv), toB64(cipher)].join('.');
}

export async function decryptWith(privateJwk, box) {
  const [w, iv, c] = String(box).split('.').map(fromB64);
  const priv = await subtle().importKey('jwk', privateJwk, RSA, false, ['decrypt']);
  const raw = await subtle().decrypt(RSA, priv, w);
  const aes = await subtle().importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const plain = await subtle().decrypt({ name: 'AES-GCM', iv }, aes, c);
  return JSON.parse(new TextDecoder().decode(plain));
}

export async function loginKey(code, name, pin) {
  const text = `${code}|${String(name).trim().toLowerCase()}|${pin}`;
  const hash = await subtle().digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
