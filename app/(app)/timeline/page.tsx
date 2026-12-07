"use client";
import { useState } from "react";
import { SegmentForm } from "@/components/SegmentForm";
import { SegmentItem, segSeconds } from "@/components/SegmentItem";
import { Button, Card, Empty, ErrorNote, Field, Loading, Modal, PageHeader } from "@/components/ui";
import { errMsg, rpc, useProfile, useQuery, useToast } from "@/lib/hooks";
import { getSupabase } from "@/lib/supabase/client";
import { formatDuration, localToIso } from "@/lib/time";
import { DEFAULT_SUBJECTS, type SegmentRow } from "@/lib/types";

export default function Timeline() {
  const { profile } = useProfile(); const toast = useToast();
  const [date, setDate] = useState(""); const [subject, setSubject] = useState(""); const [limit, setLimit] = useState(60);
  const [editing, setEditing] = useState<SegmentRow | null>(null); const [deleting, setDeleting] = useState<string | null>(null);
  const q = useQuery(async () => {
    let query = getSupabase().from("session_segments").select("*, study_sessions(room_id, status)").order("started_at", { ascending: false }).limit(limit);
    if (date) { const from = new Date(localToIso(date, "00:00")); const to = new Date(from); to.setDate(to.getDate() + 1); query = query.gte("started_at", from.toISOString()).lt("started_at", to.toISOString()); }
    if (subject) query = query.eq("subject", subject);
    const { data, error } = await query; if (error) throw error; return data as SegmentRow[];
  }, [date, subject, limit]);

  const groups = new Map<string, SegmentRow[]>();
  (q.data ?? []).forEach((r) => { const k = new Date(r.started_at).toLocaleDateString([], { weekday: "long", year: "numeric", month: "long", day: "numeric" }); groups.set(k, [...(groups.get(k) ?? []), r]); });

  async function remove(id: string) {
    try { await rpc("delete_segment", { p_id: id }); toast("Record deleted"); setDeleting(null); q.reload(true); } catch (e) { toast(errMsg(e), "err"); }
  }

  return (
    <>
      <PageHeader title="Timeline" subtitle="Every study segment, newest first." />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Date"><input type="date" className="field" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Subject"><select className="field" value={subject} onChange={(e) => setSubject(e.target.value)}><option value="">All subjects</option>{[...DEFAULT_SUBJECTS, ...profile.custom_subjects].map((s) => <option key={s}>{s}</option>)}</select></Field>
        {(date || subject) && <Button variant="ghost" onClick={() => { setDate(""); setSubject(""); }}>Clear filters</Button>}
      </div>
      <ErrorNote message={q.error} />
      {q.loading && !q.data ? <Loading /> : groups.size === 0 ? <Empty title="No records found">{date || subject ? "Try clearing the filters." : "Start the timer or log a past session to see it here."}</Empty> : (
        <div className="space-y-4">
          {Array.from(groups.entries()).map(([day, rows]) => (
            <Card key={day} title={day} action={<span className="num text-xs text-mute">{formatDuration(rows.reduce((a, r) => a + segSeconds(r), 0))} total</span>}>
              <div className="divide-y divide-line">
                {rows.map((r) => (
                  <SegmentItem key={r.id} s={r} actions={r.ended_at && r.study_sessions?.status === "finished" ? (
                    deleting === r.id ? <span className="flex gap-1"><Button variant="danger" className="px-2 py-1 text-xs" onClick={() => remove(r.id)}>Delete</Button><Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setDeleting(null)}>Keep</Button></span>
                      : <span className="flex gap-1"><Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setEditing(r)}>Edit</Button><Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setDeleting(r.id)}>Delete</Button></span>
                  ) : null} />
                ))}
              </div>
            </Card>
          ))}
          {(q.data?.length ?? 0) >= limit && <div className="text-center"><Button variant="secondary" onClick={() => setLimit((l) => l + 60)}>Load more</Button></div>}
        </div>
      )}
      {editing && <Modal title="Edit record" onClose={() => setEditing(null)}><SegmentForm initial={editing} onDone={() => { setEditing(null); q.reload(true); }} onCancel={() => setEditing(null)} /></Modal>}
    </>
  );
}
