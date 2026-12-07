"use client";
import { useState } from "react";
import { Field } from "@/components/ui";
import { useProfile, useQuery } from "@/lib/hooks";
import { getSupabase } from "@/lib/supabase/client";
import { DEFAULT_ACTIVITIES, DEFAULT_SUBJECTS } from "@/lib/types";

export type ActivityValue = { subject: string; topic: string; activity: string; description: string };
export const emptyActivity: ActivityValue = { subject: "Physics", topic: "", activity: "Theory", description: "" };

function Combo({ label, options, value, onChange }: { label: string; options: string[]; value: string; onChange: (v: string) => void }) {
  const [custom, setCustom] = useState(false);
  const isCustom = custom || (value !== "" && !options.includes(value));
  if (isCustom) {
    return (
      <Field label={label}>
        <div className="flex gap-2">
          <input className="field" value={value} maxLength={40} placeholder={`Type a ${label.toLowerCase()}`} autoFocus onChange={(e) => onChange(e.target.value)} />
          <button type="button" className="shrink-0 text-xs text-mute hover:text-ink" onClick={() => { setCustom(false); onChange(options[0]); }}>Pick from list</button>
        </div>
      </Field>
    );
  }
  return (
    <Field label={label}>
      <select className="field" value={value} onChange={(e) => { if (e.target.value === "__custom__") { setCustom(true); onChange(""); } else onChange(e.target.value); }}>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
        <option value="__custom__">Add your own…</option>
      </select>
    </Field>
  );
}

/** Subject, topic, activity type and optional description — shared by the timer, manual log and edit forms. */
export function ActivityFields({ value, onChange }: { value: ActivityValue; onChange: (v: ActivityValue) => void }) {
  const { profile } = useProfile();
  const topics = useQuery(async () => {
    const { data } = await getSupabase().from("session_segments").select("topic").not("topic", "is", null).order("started_at", { ascending: false }).limit(200);
    return Array.from(new Set((data ?? []).map((r: { topic: string | null }) => r.topic as string)));
  }, []);
  const set = (p: Partial<ActivityValue>) => onChange({ ...value, ...p });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Combo label="Subject" options={[...DEFAULT_SUBJECTS, ...profile.custom_subjects]} value={value.subject} onChange={(subject) => set({ subject })} />
      <Combo label="Activity" options={[...DEFAULT_ACTIVITIES, ...profile.custom_activities]} value={value.activity} onChange={(activity) => set({ activity })} />
      <Field label="Topic">
        <input className="field" list="topic-suggestions" value={value.topic} maxLength={80} placeholder="e.g. Projectile motion" onChange={(e) => set({ topic: e.target.value })} />
        <datalist id="topic-suggestions">{(topics.data ?? []).map((t) => <option key={t} value={t} />)}</datalist>
      </Field>
      <Field label="Task (optional)"><input className="field" value={value.description} maxLength={300} placeholder="What exactly are you doing?" onChange={(e) => set({ description: e.target.value })} /></Field>
    </div>
  );
}
