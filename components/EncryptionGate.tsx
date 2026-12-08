"use client";
import { useState, type ReactNode } from "react";
import { Button, Card, ErrorNote, Field, Loading } from "@/components/ui";
import { useE2EE } from "@/lib/e2ee";
import { errMsg } from "@/lib/hooks";

/** Shows children once this device holds the user's encryption key; otherwise asks to set up or unlock. */
export function EncryptionGate({ children }: { children: ReactNode }) {
  const e = useE2EE(); const [pass, setPass] = useState(""); const [pass2, setPass2] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [forgot, setForgot] = useState(false);
  if (e.status === "ready") return <>{children}</>;
  if (e.status === "loading") return <Loading />;
  if (e.status === "unsupported") return <Card title="Encryption unavailable"><p className="text-sm text-mute">This browser cannot do secure encryption here (HTTPS and a modern browser are required).</p></Card>;

  const creating = e.status === "setup" || forgot;
  async function submit(ev: React.FormEvent) {
    ev.preventDefault(); setError(null);
    if (creating && pass !== pass2) return setError("The passphrases do not match");
    setBusy(true);
    try { if (creating) await e.setup(pass); else await e.unlock(pass); } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Card title={creating ? "Set up end-to-end encryption" : "Unlock your messages"}>
      <p className="mb-3 text-sm text-mute">{creating
        ? "Your messages are locked with a key that only you hold. Choose an encryption passphrase — it is never sent to the server, and it cannot be recovered. If you forget it, older messages become unreadable."
        : "Enter your encryption passphrase to read your messages on this device. You only need to do this once per device."}</p>
      <form onSubmit={submit} className="max-w-sm space-y-3">
        <Field label={creating ? "New encryption passphrase (10+ characters)" : "Encryption passphrase"}><input className="field" type="password" required minLength={creating ? 10 : 1} value={pass} onChange={(x) => setPass(x.target.value)} autoComplete="off" /></Field>
        {creating && <Field label="Repeat passphrase"><input className="field" type="password" required value={pass2} onChange={(x) => setPass2(x.target.value)} autoComplete="off" /></Field>}
        <ErrorNote message={error} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" busy={busy}>{creating ? "Enable encryption" : "Unlock"}</Button>
          {e.status === "locked" && !forgot && <Button variant="ghost" onClick={() => setForgot(true)}>Forgot passphrase?</Button>}
          {forgot && <Button variant="ghost" onClick={() => setForgot(false)}>Back</Button>}
        </div>
        {forgot && <p className="text-xs text-warn">Creating a new key replaces the old one: messages encrypted with the old key can no longer be read by anyone.</p>}
      </form>
    </Card>
  );
}
