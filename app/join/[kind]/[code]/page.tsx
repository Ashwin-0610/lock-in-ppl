"use client";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Button, Card, ErrorNote, Loading } from "@/components/ui";
import { errMsg, rpc } from "@/lib/hooks";

const COPY: Record<string, { fn: string; arg: string; verb: string; noun: string; to: (r: unknown) => string }> = {
  group: { fn: "join_group", arg: "p_code", verb: "Join group", noun: "a study group", to: () => "/groups" },
  room: { fn: "join_room", arg: "p_code", verb: "Join room", noun: "a study room", to: (id) => `/rooms/${id}` },
  friend: { fn: "send_friend_request", arg: "p_target", verb: "Send friend request", noun: "a friend request", to: () => "/friends" },
};

export default function JoinPage() {
  const { kind, code } = useParams<{ kind: string; code: string }>();
  const router = useRouter();
  const cfg = COPY[kind];
  const [preview, setPreview] = useState<{ name: string; status: string } | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);

  useEffect(() => { if (cfg) rpc<{ name: string; status: string } | null>("invite_preview", { p_kind: kind, p_code: code }).then(setPreview).catch((e) => { setError(errMsg(e)); setPreview(null); }); }, [kind, code]);

  if (!cfg) return <main className="p-8"><ErrorNote message="Unknown invite type." /></main>;
  async function join() {
    setBusy(true); setError(null);
    try { const r = await rpc<unknown>(cfg.fn, { [cfg.arg]: code }); router.replace(cfg.to(kind === "friend" ? null : r)); }
    catch (e) { setError(errMsg(e)); setBusy(false); }
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5">
      {preview === undefined ? <Loading /> : (
        <Card>
          {preview ? (<>
            <p className="text-sm text-mute">You were invited to {kind === "friend" ? "connect with" : "join"}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{preview.name}</h1>
            {preview.status === "ended" && <p className="mt-2 text-sm text-warn">This room has ended and can no longer be joined.</p>}
            <div className="mt-5 flex gap-2"><Button onClick={join} busy={busy} disabled={preview.status === "ended"}>{cfg.verb}</Button><Button variant="ghost" onClick={() => router.replace("/dashboard")}>Not now</Button></div>
          </>) : <><h1 className="text-lg font-semibold">This invite is not valid</h1><p className="mt-1 text-sm text-mute">The link may have been reset or mistyped. Ask for a new one.</p></>}
          <div className="mt-3"><ErrorNote message={error} /></div>
        </Card>
      )}
    </main>
  );
}
