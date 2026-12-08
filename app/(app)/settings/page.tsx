"use client";
import { useMemo, useState } from "react";
import { Avatar, Badge, Button, Card, ErrorNote, Field, PageHeader } from "@/components/ui";
import { errMsg, rpc, useProfile, useToast } from "@/lib/hooks";
import { usePref } from "@/lib/prefs";

export default function Settings() {
  const { profile, reload } = useProfile(); const toast = useToast();
  const [name, setName] = useState(profile.display_name); const [bio, setBio] = useState(profile.bio ?? ""); const [avatar, setAvatar] = useState(profile.avatar_url ?? "");
  const [tz, setTz] = useState(profile.timezone); const [goal, setGoal] = useState(String(profile.daily_goal_minutes));
  const [vis, setVis] = useState(profile.profile_visibility); const [panda, setPanda] = usePref<"on" | "min" | "off">("panda", "on"); const [sound, setSound] = usePref("sound", true);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const zones = useMemo(() => { const z = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? []; return z.includes(tz) ? z : [tz, ...z]; }, [tz]);

  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await rpc("update_profile", { p_display_name: name, p_avatar_url: avatar, p_timezone: tz, p_goal_minutes: Number(goal) }); await rpc("set_profile_visibility", { p_value: vis }); await rpc("set_bio", { p_bio: bio }); toast("Settings saved"); reload(); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  async function removeLabel(kind: "subject" | "activity", label: string) { try { await rpc("remove_custom_label", { p_kind: kind, p_label: label }); reload(); } catch (e) { toast(errMsg(e), "err"); } }

  return (
    <>
      <PageHeader title="Settings" />
      <Card title="Profile and goals">
        <form onSubmit={save} className="space-y-4">
          <div className="flex items-center gap-3"><Avatar name={name || "?"} url={avatar || null} size={48} /><div className="text-sm text-mute"><p>Friends see your name and picture on leaderboards.</p><p className="mt-0.5">Your ID: <code className="num rounded bg-sunk px-1.5 py-0.5 font-mono text-xs text-ink">{profile.short_id}</code></p></div></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Display name"><input className="field" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Avatar image URL (optional)" hint="A direct https:// link to an image."><input className="field" type="url" value={avatar} onChange={(e) => setAvatar(e.target.value)} placeholder="https://…" /></Field>
            <div className="sm:col-span-2"><Field label="Bio (optional)" hint={`Shown on your profile · ${bio.length}/160`}><input className="field" maxLength={160} value={bio} onChange={(e) => setBio(e.target.value)} placeholder="e.g. Physics + CS, finals in March" /></Field></div>
            <Field label="Daily study goal (minutes)" hint="Used for your consistency score."><input className="field" type="number" required min={5} max={1440} value={goal} onChange={(e) => setGoal(e.target.value)} /></Field>
            <Field label="Timezone" hint="Defines when your day and week start."><select className="field" value={tz} onChange={(e) => setTz(e.target.value)}>{zones.map((z) => <option key={z}>{z}</option>)}</select></Field>
          </div>
          <Field label="Who can see my profile (hours, streak, friends)" hint="Friends can always see it. Totals only — never your subjects or sessions."><select className="field" value={vis} onChange={(e) => setVis(e.target.value as "friends" | "extended")}><option value="extended">Friends, friends of friends and group mates</option><option value="friends">Friends only</option></select></Field>
          <ErrorNote message={error} /><Button type="submit" busy={busy}>Save settings</Button>
        </form>
      </Card>
      <Card className="mt-4" title="Companion and sounds">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Panda companion"><select className="field" value={panda} onChange={(e) => setPanda(e.target.value as "on" | "min" | "off")}><option value="on">Show</option><option value="min">Minimised</option><option value="off">Hidden</option></select></Field>
          <Field label="Celebration sound"><select className="field" value={sound ? "on" : "off"} onChange={(e) => setSound(e.target.value === "on")}><option value="on">On</option><option value="off">Off</option></select></Field>
        </div>
        <p className="mt-2 text-xs text-mute">Saved on this device. Celebrations are purely visual — there are no points or rewards.</p>
      </Card>
      <Card className="mt-4" title="Your custom subjects and activities">
        {profile.custom_subjects.length + profile.custom_activities.length === 0 ? <p className="text-sm text-mute">Custom labels you type while studying are saved here.</p> : (
          <div className="space-y-3">
            {([["subject", "Subjects", profile.custom_subjects], ["activity", "Activities", profile.custom_activities]] as const).map(([kind, title, list]) => list.length > 0 && (
              <div key={kind}><p className="mb-1.5 text-xs font-medium text-mute">{title}</p><div className="flex flex-wrap gap-2">{list.map((l) => <span key={l} className="inline-flex items-center gap-1 rounded-full bg-sunk py-1 pl-3 pr-1 text-sm">{l}<button aria-label={`Remove ${l}`} onClick={() => removeLabel(kind, l)} className="grid h-5 w-5 place-items-center rounded-full text-mute hover:bg-line hover:text-ink">✕</button></span>)}</div></div>))}
          </div>)}
        <p className="mt-3 text-xs text-mute">Removing a label does not change past records.</p>
      </Card>
      <p className="mt-4 text-xs text-mute"><Badge>Privacy</Badge> &nbsp;There is no public user directory. People only see you if you are friends, share a group, or are in the same room.</p>
    </>
  );
}
