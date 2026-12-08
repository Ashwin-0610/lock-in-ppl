"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { checkPin, decryptText, encryptText, newRoomKey, unwrapRoomKey, wrapRoomKey } from "@/lib/crypto";
import { useE2EE } from "@/lib/e2ee";
import { rpc } from "@/lib/hooks";

type Info = { is_owner: boolean; any_keys: boolean; mine: { wrapped: string; iv: string; from_user: string } | null; keys: Record<string, string>; needs: { user_id: string; public_key: string }[] };

/**
 * Per-room end-to-end key. The owner creates it; any member who holds it wraps it for newcomers (the server cannot).
 * The same key authenticates + encrypts the voice signalling, so the server cannot read or alter call setup.
 */
export function useRoomCrypto(roomId: string, meId: string, active: boolean) {
  const e2 = useE2EE(); const [key, setKey] = useState<CryptoKey | null>(null); const [error, setError] = useState<string | null>(null);
  const ref = useRef<CryptoKey | null>(null); const busy = useRef(false);

  const sync = useCallback(async () => {
    if (!roomId || e2.status !== "ready" || busy.current) return; busy.current = true;
    try {
      const info = await rpc<Info>("room_key_info", { p_room: roomId });
      let rk = ref.current;
      if (!rk && info.mine) {
        const pub = info.keys[info.mine.from_user]; if (!pub) throw new Error("Sender key missing");
        checkPin(info.mine.from_user, pub);
        rk = await unwrapRoomKey(info.mine.wrapped, info.mine.iv, await e2.keyFromPub(pub));
      } else if (!rk && !info.mine && info.is_owner && !info.any_keys && active) {
        rk = await newRoomKey(); const w = await wrapRoomKey(rk, await e2.keyFromPub(e2.publicKey!));
        await rpc("put_room_key", { p_room: roomId, p_user: meId, p_wrapped: w.ct, p_iv: w.iv });
      }
      if (rk && rk !== ref.current) { ref.current = rk; setKey(rk); }
      if (rk && active) for (const n of info.needs) {
        if (n.user_id === meId) continue;
        const w = await wrapRoomKey(rk, await e2.keyFromPub(n.public_key));
        await rpc("put_room_key", { p_room: roomId, p_user: n.user_id, p_wrapped: w.ct, p_iv: w.iv }).catch(() => {});
      }
      setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load the room key"); } finally { busy.current = false; }
  }, [e2.status, e2.publicKey, roomId, meId, active]);

  useEffect(() => { ref.current = null; setKey(null); }, [roomId]);
  useEffect(() => { sync(); const i = setInterval(sync, 5000); return () => clearInterval(i); }, [sync]);

  return {
    ready: !!key, error, sync,
    encrypt: (t: string) => { if (!ref.current) throw new Error("Waiting for the room key"); return encryptText(ref.current, t); },
    decrypt: (ct: string, iv: string) => { if (!ref.current) throw new Error("Waiting for the room key"); return decryptText(ref.current, ct, iv); },
  };
}
export type RoomCrypto = ReturnType<typeof useRoomCrypto>;
