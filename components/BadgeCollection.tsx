"use client";
import { useState } from "react";
import { ShareMilestone } from "@/components/ShareMilestone";
import { Badge as Pill, Button, Card, ErrorNote, Loading, cn } from "@/components/ui";
import { errMsg, rpc, useQuery, useToast } from "@/lib/hooks";
import type { Badge } from "@/lib/types";

/** Your badge collection: unlocked badges can be featured (shown next to your name) or shared as a milestone. Ownership is enforced by the server. */
export function BadgeCollection({ onChange }: { onChange: () => void }) {
  const toast = useToast(); const q = useQuery(() => rpc<{ featured: string | null; badges: Badge[] }>("my_badges"), []); const [sel, setSel] = useState<Badge | null>(null); const [share, setShare] = useState<Badge | null>(null);
  if (q.loading && !q.data) return <Loading />;
  const d = q.data; const unlocked = d?.badges.filter((b) => b.unlocked_at).length ?? 0;
  async function feature(b: Badge | null) { try { await rpc("set_featured_badge", { p_badge: b?.id ?? null }); toast(b ? `${b.name} is now featured` : "Featured badge removed"); q.reload(true); onChange(); } catch (e) { toast(errMsg(e), "err"); } }
  return (
    <Card className="mt-4" title={`Badges · ${unlocked} of ${d?.badges.length ?? 0}`}>
      <ErrorNote message={q.error} />
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-6">
        {d?.badges.map((b) => (
          <button key={b.id} onClick={() => setSel(b)} aria-pressed={sel?.id === b.id} className={cn("relative rounded-md border p-2.5 text-center transition-colors", b.unlocked_at ? "border-line hover:bg-sunk" : "border-dashed border-line opacity-50 grayscale", sel?.id === b.id && "ring-2 ring-accent", d.featured === b.id && "border-accent bg-accent/10")}>
            <span className="block text-2xl" aria-hidden>{b.icon}</span><span className="mt-1 block truncate text-[11px] font-medium">{b.name}</span>{d.featured === b.id && <span className="absolute right-1 top-1 text-[10px] text-accent">★</span>}
          </button>))}
      </div>
      {sel && (
        <div className="mt-3 rounded-md bg-sunk p-3"><div className="flex flex-wrap items-center gap-3"><span className="text-3xl" aria-hidden>{sel.icon}</span>
          <div className="min-w-0 flex-1"><p className="font-medium">{sel.name} {sel.unlocked_at ? <Pill tone="good">Unlocked {new Date(sel.unlocked_at).toLocaleDateString()}</Pill> : <Pill>Locked</Pill>}</p><p className="text-xs text-mute">{sel.description}</p></div>
          {sel.unlocked_at && <div className="flex gap-2">{d?.featured === sel.id ? <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => feature(null)}>Remove from profile</Button> : <Button className="px-3 py-1.5 text-xs" onClick={() => feature(sel)}>Feature on profile</Button>}<Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => setShare(sel)}>Share milestone</Button></div>}</div></div>)}
      {share && <ShareMilestone badge={share} onClose={() => setShare(null)} />}
    </Card>
  );
}
