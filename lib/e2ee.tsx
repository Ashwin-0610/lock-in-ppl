"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { acceptPin, checkPin, generateIdentity, idbDel, idbGet, idbSet, importPrivate, pairKey, unwrapPrivate, wrapPrivate, type Backup, type Pin } from "@/lib/crypto";
import { rpc } from "@/lib/hooks";

type Status = "loading" | "setup" | "locked" | "ready" | "unsupported";
type Peer = { key: CryptoKey; pub: string; pin: Pin };
type Ctx = {
  status: Status; publicKey: string | null;
  setup: (pass: string) => Promise<void>; unlock: (pass: string) => Promise<void>;
  peer: (userId: string) => Promise<Peer>; keyFromPub: (pub: string) => Promise<CryptoKey>; trust: (userId: string, pub: string) => void;
};
const E2EECtx = createContext<Ctx | null>(null);
export const useE2EE = () => { const c = useContext(E2EECtx); if (!c) throw new Error("E2EEProvider missing"); return c; };
type Stored = { priv: CryptoKey; pub: string };
const MIN_PASS = 10;

/** Holds this device's unlocked identity key. The server only ever sees the public key and a passphrase-wrapped backup. */
export function E2EEProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading"); const [publicKey, setPublicKey] = useState<string | null>(null);
  const priv = useRef<CryptoKey | null>(null); const backup = useRef<Backup | null>(null); const peers = useRef(new Map<string, Peer>());

  useEffect(() => {
    (async () => {
      if (typeof crypto === "undefined" || !crypto.subtle || typeof indexedDB === "undefined") return setStatus("unsupported");
      try {
        const remote = await rpc<{ public_key: string; key_backup: Backup } | null>("my_keys");
        const local = await idbGet<Stored>(`identity:${userId}`);
        if (!remote) { if (local) await idbDel(`identity:${userId}`); return setStatus("setup"); }
        backup.current = remote.key_backup; setPublicKey(remote.public_key);
        if (local && local.pub === remote.public_key) { priv.current = local.priv; return setStatus("ready"); }
        setStatus("locked");
      } catch { setStatus("unsupported"); }
    })();
  }, [userId]);

  const setup = useCallback(async (pass: string) => {
    if (pass.length < MIN_PASS) throw new Error(`Use at least ${MIN_PASS} characters`);
    const id = await generateIdentity(); const wrapped = await wrapPrivate(id.pkcs8, pass);
    await rpc("set_my_keys", { p_public: id.pub, p_backup: wrapped });
    const p = await importPrivate(id.pkcs8); await idbSet(`identity:${userId}`, { priv: p, pub: id.pub } satisfies Stored);
    priv.current = p; backup.current = wrapped; peers.current.clear(); setPublicKey(id.pub); setStatus("ready");
  }, [userId]);

  const unlock = useCallback(async (pass: string) => {
    if (!backup.current || !publicKey) throw new Error("Nothing to unlock");
    const p = await importPrivate(await unwrapPrivate(backup.current, pass));
    await idbSet(`identity:${userId}`, { priv: p, pub: publicKey } satisfies Stored); priv.current = p; setStatus("ready");
  }, [userId, publicKey]);

  const keyFromPub = useCallback(async (pub: string) => { if (!priv.current) throw new Error("Encryption is locked"); return pairKey(priv.current, pub); }, []);
  const peer = useCallback(async (id: string): Promise<Peer> => {
    const hit = peers.current.get(id); if (hit) return hit;
    const rows = await rpc<{ user_id: string; public_key: string }[]>("public_keys", { p_ids: [id] });
    if (!rows[0]) throw new Error("This person has not set up encryption yet");
    const p = { key: await keyFromPub(rows[0].public_key), pub: rows[0].public_key, pin: checkPin(id, rows[0].public_key) };
    peers.current.set(id, p); return p;
  }, [keyFromPub]);
  const trust = useCallback((id: string, pub: string) => { acceptPin(id, pub); peers.current.delete(id); }, []);

  return <E2EECtx.Provider value={{ status, publicKey, setup, unlock, peer, keyFromPub, trust }}>{children}</E2EECtx.Provider>;
}
