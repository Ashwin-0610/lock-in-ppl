"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase/client";
import { Button, ErrorNote, Field } from "@/components/ui";
import { errMsg } from "@/lib/hooks";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [pw, setPw] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    if (pw.length < 8) return setError("Password must be at least 8 characters");
    setBusy(true);
    try { const { error } = await getSupabase().auth.updateUser({ password: pw }); if (error) throw error; router.replace("/dashboard"); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-5">
      <h1 className="mb-1 text-xl font-semibold">Choose a new password</h1>
      <p className="mb-4 text-sm text-mute">You are signed in through your reset link. Set a new password to finish.</p>
      <form onSubmit={submit} className="space-y-3">
        <Field label="New password"><input className="field" type="password" required minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></Field>
        <ErrorNote message={error} />
        <Button type="submit" busy={busy} className="w-full">Update password</Button>
      </form>
    </main>
  );
}
