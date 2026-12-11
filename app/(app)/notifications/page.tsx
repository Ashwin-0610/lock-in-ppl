"use client";
import { useRouter } from "next/navigation";
import { Button, Empty, ErrorNote, Loading, PageHeader, cn } from "@/components/ui";
import { errMsg, rpc, useQuery, useToast } from "@/lib/hooks";
import type { Notification } from "@/lib/types";

const ICON: Record<string, string> = { room_achievement: "🏆", badge: "🎖️", milestone: "📣", reaction: "🎉", exam_reminder: "⏰", exam_shared: "📝", recap: "📊" };
const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

export default function Notifications() {
  const router = useRouter(); const toast = useToast(); const q = useQuery(() => rpc<Notification[]>("my_notifications", { p_limit: 60 }), []);
  const refresh = () => { q.reload(true); window.dispatchEvent(new Event("notifications-changed")); };
  async function open(n: Notification) { try { if (!n.read_at) await rpc("mark_notifications_read", { p_ids: [n.id] }); refresh(); if (n.link) router.push(n.link); } catch (e) { toast(errMsg(e), "err"); } }
  const unread = (q.data ?? []).filter((n) => !n.read_at).length;
  return (
    <>
      <PageHeader title="Notifications" subtitle="Room milestones, badges, exam reminders and shared milestones." action={unread > 0 ? <Button variant="secondary" onClick={async () => { await rpc("mark_notifications_read"); refresh(); }}>Mark all read</Button> : undefined} />
      <ErrorNote message={q.error} />
      {q.loading && !q.data ? <Loading /> : q.data?.length === 0 ? <Empty title="You're all caught up">Achievements, reminders and shared milestones will show up here.</Empty> : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">{q.data?.map((n) => (
          <li key={n.id}><button onClick={() => open(n)} className={cn("flex w-full items-start gap-3 p-3.5 text-left hover:bg-sunk", !n.read_at && "bg-accent/5")}>
            <span className="text-xl" aria-hidden>{ICON[n.kind] ?? "🔔"}</span>
            <span className="min-w-0 flex-1"><span className={cn("block text-sm", !n.read_at && "font-semibold")}>{n.title}</span>{n.body && <span className="block truncate text-xs text-mute">{n.body}</span>}<span className="text-[11px] text-mute">{ago(n.created_at)}</span></span>
            {!n.read_at && <span className="mt-1.5 h-2 w-2 rounded-full bg-accent" aria-label="Unread" />}</button></li>))}</ul>)}
    </>
  );
}
