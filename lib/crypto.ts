/** End-to-end encryption primitives (WebCrypto only — no third-party crypto). Private keys never leave the browser unwrapped. */
const enc = new TextEncoder(), dec = new TextDecoder();
const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;

export const b64 = (u: ArrayBuffer | Uint8Array): string => { const a = u instanceof Uint8Array ? u : new Uint8Array(u); let s = ""; a.forEach((c) => (s += String.fromCharCode(c))); return btoa(s); };
export const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export type Backup = { v: 1; salt: string; iv: string; ct: string; iters: number };
export const PBKDF2_ITERATIONS = 600_000;

/** New long-term identity: ECDH P-256 key pair. */
export async function generateIdentity() {
  const kp = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
  return { pkcs8: new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey)), pub: b64(await crypto.subtle.exportKey("raw", kp.publicKey)) };
}
/** Non-extractable private key object (safe to keep in IndexedDB). */
export const importPrivate = (pkcs8: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey("pkcs8", pkcs8, ECDH, false, ["deriveBits"]);

async function passphraseKey(pass: string, salt: Uint8Array<ArrayBuffer>, iters: number) {
  const base = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: iters, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
/** Passphrase-wrapped private key, safe to store on the server (the server never sees the passphrase). */
export async function wrapPrivate(pkcs8: Uint8Array<ArrayBuffer>, pass: string, iters = PBKDF2_ITERATIONS): Promise<Backup> {
  const salt = rand(16), iv = rand(12), key = await passphraseKey(pass, salt, iters);
  return { v: 1, salt: b64(salt), iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, pkcs8)), iters };
}
export async function unwrapPrivate(b: Backup, pass: string): Promise<Uint8Array<ArrayBuffer>> {
  if (!b || b.v !== 1 || b.iters < 100_000 || b.iters > 5_000_000) throw new Error("Unsupported key backup");
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(b.iv) }, await passphraseKey(pass, unb64(b.salt), b.iters), unb64(b.ct))); }
  catch { throw new Error("Wrong passphrase"); }
}

/** Symmetric key shared by two users: ECDH → HKDF → AES-GCM-256. Same key in both directions. */
export async function pairKey(myPriv: CryptoKey, theirPub: string): Promise<CryptoKey> {
  const pub = await crypto.subtle.importKey("raw", unb64(theirPub), ECDH, false, []);
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, myPriv, 256);
  const hk = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode("lockinppl-e2ee-v1") }, hk, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function encryptText(key: CryptoKey, text: string): Promise<{ ct: string; iv: string }> {
  const iv = rand(12);
  return { ct: b64(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(text))), iv: b64(iv) };
}
export async function decryptText(key: CryptoKey, ct: string, iv: string): Promise<string> {
  return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, key, unb64(ct)));
}

// Room keys: one random AES key per room, wrapped for each member with their pair key.
export const newRoomKey = () => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
export async function wrapRoomKey(room: CryptoKey, pair: CryptoKey) { return encryptText(pair, b64(await crypto.subtle.exportKey("raw", room))); }
export async function unwrapRoomKey(ct: string, iv: string, pair: CryptoKey) {
  return crypto.subtle.importKey("raw", unb64(await decryptText(pair, ct, iv)), { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

/** Human-comparable code for two public keys; friends compare it out-of-band to rule out a man-in-the-middle. */
export async function safetyNumber(a: string, b: string): Promise<string> {
  const [x, y] = [a, b].sort();
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(x + y)));
  return Array.from(h.slice(0, 15)).map((v) => String(v).padStart(3, "0")).join("").match(/.{5}/g)!.join(" ");
}

export type Pin = "new" | "ok" | "changed";
/** Trust-on-first-use: remember each person's key and flag it if it ever changes. */
export function checkPin(userId: string, pub: string): Pin {
  try {
    const map = JSON.parse(localStorage.getItem("e2ee-pins") ?? "{}") as Record<string, string>;
    if (!map[userId]) { map[userId] = pub; localStorage.setItem("e2ee-pins", JSON.stringify(map)); return "new"; }
    return map[userId] === pub ? "ok" : "changed";
  } catch { return "ok"; }
}
export function acceptPin(userId: string, pub: string) {
  try { const map = JSON.parse(localStorage.getItem("e2ee-pins") ?? "{}"); map[userId] = pub; localStorage.setItem("e2ee-pins", JSON.stringify(map)); } catch { /* ignore */ }
}

// Tiny IndexedDB store for the (non-extractable) private key so the passphrase is needed once per device.
const db = () => new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open("lockin-e2ee", 1); r.onupgradeneeded = () => r.result.createObjectStore("keys"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
export async function idbGet<T>(k: string): Promise<T | undefined> { const d = await db(); return new Promise((res, rej) => { const q = d.transaction("keys").objectStore("keys").get(k); q.onsuccess = () => res(q.result as T | undefined); q.onerror = () => rej(q.error); }); }
export async function idbSet(k: string, v: unknown) { const d = await db(); return new Promise<void>((res, rej) => { const q = d.transaction("keys", "readwrite").objectStore("keys").put(v, k); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); }
export async function idbDel(k: string) { const d = await db(); return new Promise<void>((res, rej) => { const q = d.transaction("keys", "readwrite").objectStore("keys").delete(k); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); }
