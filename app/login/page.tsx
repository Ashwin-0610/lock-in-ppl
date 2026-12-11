"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase/client";
import { Button, ErrorNote, Field } from "@/components/ui";
import { errMsg } from "@/lib/hooks";
import { isSafeNext } from "@/lib/time";

type Mode = "signin" | "signup" | "forgot";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [info, setInfo] = useState<string | null>(null);
  const [next, setNext] = useState("/dashboard");

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const n = p.get("next"); if (isSafeNext(n)) setNext(n);
    if (p.get("error")) setError(p.get("error"));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null); setInfo(null);
    const sb = getSupabase(); const origin = window.location.origin;
    try {
      if (mode === "signin") {
        const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error;
        router.replace(next); router.refresh();
      } else if (mode === "signup") {
        if (password.length < 8) throw new Error("Password must be at least 8 characters");
        const { data, error } = await sb.auth.signUp({ email, password, options: { data: { display_name: name.trim() || undefined }, emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}` } });
        if (error) throw error;
        if (data.session) { router.replace(next); router.refresh(); } else setInfo("Check your inbox for a confirmation link, then sign in.");
      } else {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: `${origin}/auth/callback?next=/reset-password` }); if (error) throw error;
        setInfo("If that email has an account, a reset link is on its way.");
      }
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }

  async function google() {
    setError(null);
    const { error } = await getSupabase().auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` } });
    if (error) setError(error.message);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-5 py-10">
      <div className="mb-8 flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#0b0d11]"><img src="/logo-icon.png" alt="" className="h-6 w-6" /></span><div><h1 className="text-xl font-semibold tracking-tight">Luma</h1><p className="text-sm text-mute">Study together. Stay consistent.</p></div></div>
      <h2 className="mb-4 text-lg font-semibold">{mode === "signin" ? "Sign in" : mode === "signup" ? "Create your account" : "Reset your password"}</h2>
      <form onSubmit={submit} className="space-y-3">
        {mode === "signup" && <Field label="Display name"><input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="How friends will see you" autoComplete="nickname" /></Field>}
        <Field label="Email"><input className="field" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></Field>
        {mode !== "forgot" && <Field label="Password"><input className="field" type="password" required minLength={mode === "signup" ? 8 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "signin" ? "current-password" : "new-password"} /></Field>}
        <ErrorNote message={error} />
        {info && <p className="rounded-lg border border-good/30 bg-good/10 px-3 py-2 text-sm text-good">{info}</p>}
        <Button type="submit" busy={busy} className="w-full">{mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : "Send reset link"}</Button>
      </form>
      {mode !== "forgot" && (<>
        <div className="my-5 flex items-center gap-3 text-xs text-mute"><span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" /></div>
        <Button variant="secondary" onClick={google} className="w-full">
          <svg viewBox="0 0 48 48" className="h-4 w-4" aria-hidden><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.100 0 24s.9 7.600 2.600 10.800l7.900-6.100z"/><path fill="#34A853" d="M24 48c6.500 0 11.900-2.100 15.900-5.800l-7.500-5.800c-2.100 1.400-4.800 2.300-8.400 2.300-6.300 0-11.600-4.100-13.500-9.800l-7.900 6.100C6.500 42.600 14.600 48 24 48z"/></svg>
          Continue with Google
        </Button>
      </>)}
      <div className="mt-6 flex justify-between text-sm text-mute">
        {mode === "signin" ? (<><button className="hover:text-ink" onClick={() => { setMode("signup"); setError(null); setInfo(null); }}>Create an account</button><button className="hover:text-ink" onClick={() => { setMode("forgot"); setError(null); setInfo(null); }}>Forgot password?</button></>)
          : <button className="hover:text-ink" onClick={() => { setMode("signin"); setError(null); setInfo(null); }}>Back to sign in</button>}
      </div>
      <p className="mt-8 text-center text-xs text-mute"><a href="/privacy" className="underline">Privacy policy</a> · <a href="/terms" className="underline">Terms</a></p>
    </main>
  );
}
