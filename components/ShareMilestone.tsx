"use client";
import { useState } from "react";
import { Button, ErrorNote, Field, Modal } from "@/components/ui";
import { errMsg, rpc, useQuery, useToast } from "@/lib/hooks";
import type { Badge, Group } from "@/lib/types";

type Shared = { badge_id: string; visibility: "private" | "friends" | "groups"; message: string | null; groups: string[] };

/** Choose who may see one milestone: nobody, your friends, or specific groups. Nothing else about you is shared. */
export function ShareMilestone({ badge, onClose }: { badge: Badge; onClose: () => void }) {
  const toast = useToast(); const groups = useQuery(() => rpc<Group[]>("my_groups"), []); const shared = useQuery(() => rpc<Shared[]>("my_shared_milestones"), []);
  const cur = shared.data?.find((s) => s.badge_id === badge.id);
  const [vis, setVis] = useState<"private" | "friends" | "groups" | null>(null); const [sel, setSel] = useState<string[] | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const v = vis ?? cur?.visibility ?? "groups"; const picked = sel ?? cur?.groups ?? []; const text = msg ?? cur?.message ?? "";
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function save() { setBusy(true); setError(null); try { await rpc("share_milestone", { p_badge: badge.id, p_visibility: v, p_groups: v === "groups" ? picked : [], p_message: text }); toast(v === "private" ? "Milestone is private" : "Milestone shared"); onClose(); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); } }
  async function stop() { setBusy(true); try { await rpc("unshare_milestone", { p_badge: badge.id }); toast("Sharing stopped"); onClose(); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); } }
  return (
    <Modal title="Share this milestone" onClose={onClose}>
      <div className="mb-4 flex items-center gap-3 rounded-md bg-sunk p-3"><span className="text-3xl" aria-hidden>{badge.icon}</span><div><p className="font-medium">{badge.name}</p><p className="text-xs text-mute">{badge.description}</p></div></div>
      <Field label="Who can see it?"><select className="field" value={v} onChange={(e) => setVis(e.target.value as "private" | "friends" | "groups")}><option value="private">Only me</option><option value="friends">My friends</option><option value="groups">Selected groups</option></select></Field>
      {v === "groups" && (
        <fieldset className="mt-3"><legend className="mb-1 text-xs font-medium text-mute">Groups</legend>
          {(groups.data ?? []).length === 0 ? <p className="text-sm text-mute">You are not in any group yet.</p> : (groups.data ?? []).map((g) => (
            <label key={g.id} className="flex items-center gap-2 py-1 text-sm"><input type="checkbox" checked={picked.includes(g.id)} onChange={(e) => setSel(e.target.checked ? [...picked, g.id] : picked.filter((x) => x !== g.id))} />{g.name}</label>))}
        </fieldset>)}
      <div className="mt-3"><Field label="Message (optional)"><input className="field" maxLength={140} value={text} onChange={(e) => setMsg(e.target.value)} placeholder="e.g. I've completed 100 study hours!" /></Field></div>
      <p className="mt-2 text-xs text-mute">Only the badge and your message are shared — never your sessions, goals or statistics.</p>
      <div className="mt-3"><ErrorNote message={error} /></div>
      <div className="mt-4 flex flex-wrap gap-2"><Button busy={busy} onClick={save}>Save</Button>{cur && cur.visibility !== "private" && <Button variant="secondary" busy={busy} onClick={stop}>Stop sharing</Button>}<Button variant="ghost" onClick={onClose}>Cancel</Button></div>
    </Modal>
  );
}
