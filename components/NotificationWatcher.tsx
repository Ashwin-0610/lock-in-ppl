"use client";
import { useEffect } from "react";
import { useCelebrate } from "@/components/Celebration";
import { useProfile, useToast } from "@/lib/hooks";
import { getSupabase } from "@/lib/supabase/client";

/** New notifications arrive over Realtime: toast them, celebrate unlocks, and tell the nav to refresh its count. */
export function NotificationWatcher() {
  const { profile } = useProfile(); const toast = useToast(); const { celebrate } = useCelebrate();
  useEffect(() => {
    const sb = getSupabase();
    const ch = sb.channel(`notif-${profile.id}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${profile.id}` }, (p) => {
      const n = p.new as { kind: string; title: string };
      toast(n.title); if (n.kind === "room_achievement") celebrate("achievement"); else if (n.kind === "badge") celebrate("badge");
      window.dispatchEvent(new Event("notifications-changed"));
    }).subscribe();
    return () => { sb.removeChannel(ch); };
  }, [profile.id]);
  return null;
}
