"use client";
import { useEffect, useState } from "react";
import { Button, Card, ErrorNote } from "@/components/ui";
import { errMsg, rpc, useToast } from "@/lib/hooks";

type TokenClient = { requestAccessToken: (o?: { prompt?: string }) => void };
type Gis = { accounts: { oauth2: { initTokenClient: (c: { client_id: string; scope: string; callback: (r: { access_token?: string; error?: string }) => void; error_callback?: (e: { type?: string }) => void }) => TokenClient } } };
const gis = () => (window as unknown as { google?: Gis }).google;
const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

/** Study-meet link. The host can create a Google Meet with their own Google account, or paste one. Everyone else just joins. */
export function MeetCard({ roomId, meetUrl, isOwner }: { roomId: string; meetUrl: string | null; isOwner: boolean }) {
  const toast = useToast(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [paste, setPaste] = useState("");
  useEffect(() => { // preload Google Identity Services so the consent popup opens straight from the click
    if (!isOwner || !CLIENT_ID || gis() || document.getElementById("gsi")) return;
    const s = document.createElement("script"); s.id = "gsi"; s.src = "https://accounts.google.com/gsi/client"; s.async = true; document.head.appendChild(s);
  }, [isOwner]);

  const save = async (url: string | null) => { await rpc("set_room_meet", { p_room: roomId, p_url: url }); toast(url ? "Meeting link saved" : "Meeting link removed"); };

  function createWithGoogle() {
    setError(null);
    const g = gis(); if (!g || !CLIENT_ID) return setError("Google sign-in is still loading — try again in a moment.");
    setBusy(true);
    g.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID, scope: "https://www.googleapis.com/auth/meetings.space.created",
      error_callback: () => { setBusy(false); setError("The Google window was closed before finishing."); },
      callback: async (r) => {
        try {
          if (!r.access_token) throw new Error(r.error ?? "Google did not return access");
          const res = await fetch("/api/meet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: r.access_token }) });
          const data = await res.json(); if (!res.ok) throw new Error(data.error ?? "Could not create the meeting");
          await save(data.url);
        } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
      },
    }).requestAccessToken({ prompt: "" });
  }
  async function savePasted(e: React.FormEvent) { e.preventDefault(); setBusy(true); setError(null); try { await save(paste); setPaste(""); } catch (err) { setError(errMsg(err)); } finally { setBusy(false); } }

  return (
    <Card title="Study meet (Google Meet)">
      {meetUrl ? (
        <div className="flex flex-wrap items-center gap-2">
          <a href={meetUrl} target="_blank" rel="noopener noreferrer" className="btn bg-accent text-accent-ink hover:opacity-90">Join Google Meet</a>
          {isOwner && <Button variant="ghost" busy={busy} onClick={async () => { setBusy(true); try { await save(null); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); } }}>Remove</Button>}
        </div>
      ) : <p className="text-sm text-mute">{isOwner ? "No meeting yet. Create one with your Google account so people can join with video." : "The host has not added a meeting link yet."}</p>}
      {isOwner && !meetUrl && (
        <div className="mt-3 space-y-3">
          {CLIENT_ID ? <Button busy={busy} onClick={createWithGoogle}>Create with my Google account</Button> : <p className="text-xs text-mute">Set <code>NEXT_PUBLIC_GOOGLE_CLIENT_ID</code> to enable one-click creation.</p>}
          <form onSubmit={savePasted} className="flex gap-2"><input className="field" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="…or paste a meet.google.com link" aria-label="Meet link" /><Button type="submit" variant="secondary" busy={busy} disabled={!paste.trim()}>Save</Button></form>
        </div>
      )}
      <div className="mt-3"><ErrorNote message={error} /></div>
    </Card>
  );
}
