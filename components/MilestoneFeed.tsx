"use client";
import { Avatar, Empty, ErrorNote, Loading } from "@/components/ui";
import { errMsg, rpc, useQuery, useToast } from "@/lib/hooks";
import type { FeedItem } from "@/lib/types";

const EMOJI = ["🎉", "🔥", "👏", "💪", "❤️"];
const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

/** Shared milestones with emoji reactions. `fn` is `group_feed` or `friends_feed`. */
export function MilestoneFeed({ fn, args, empty }: { fn: "group_feed" | "friends_feed"; args?: Record<string, unknown>; empty: string }) {
  const toast = useToast(); const q = useQuery(() => rpc<FeedItem[]>(fn, args), [fn, JSON.stringify(args)]);
  async function react(it: FeedItem, emoji: string, on: boolean) { try { await rpc("react_milestone", { p_id: it.id, p_emoji: emoji, p_on: on }); q.reload(true); } catch (e) { toast(errMsg(e), "err"); } }
  if (q.loading && !q.data) return <Loading />;
  return (
    <>
      <ErrorNote message={q.error} />
      {q.data?.length === 0 ? <Empty title="No milestones shared yet">{empty}</Empty> : (
        <ul className="divide-y divide-line">{q.data?.map((it) => (
          <li key={it.id} className="flex gap-3 py-3.5">
            <Avatar name={it.display_name} url={it.avatar_url} size={36} />
            <div className="min-w-0 flex-1">
              <p className="text-sm"><span className="font-semibold">{it.display_name}</span> reached a milestone <span className="text-xs text-mute">· {ago(it.created_at)}</span></p>
              <div className="mt-1.5 inline-flex items-center gap-2 rounded-md border border-line bg-sunk px-3 py-1.5"><span className="text-xl" aria-hidden>{it.badge.icon}</span><span><span className="block text-sm font-medium">{it.badge.name}</span><span className="block text-xs text-mute">{it.badge.description}</span></span></div>
              {it.message && <p className="mt-1.5 text-sm">“{it.message}”</p>}
              <div className="mt-2 flex flex-wrap gap-1.5">{EMOJI.map((e) => { const r = it.reactions.find((x) => x.emoji === e); return (
                <button key={e} onClick={() => react(it, e, !r?.mine)} aria-pressed={!!r?.mine} aria-label={`React ${e}`} className={`rounded-full border px-2 py-0.5 text-sm transition-colors ${r?.mine ? "border-accent bg-accent/10" : "border-line hover:bg-sunk"}`}>{e}{r ? <span className="num ml-1 text-xs text-mute">{r.count}</span> : null}</button>); })}</div>
            </div>
          </li>))}</ul>)}
    </>
  );
}
