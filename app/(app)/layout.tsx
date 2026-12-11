"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CelebrationProvider } from "@/components/Celebration";
import { NotificationWatcher } from "@/components/NotificationWatcher";
import { GoalWatcher } from "@/components/GoalWatcher";
import { MiniWindow } from "@/components/MiniWindow";
import { PresenceProvider } from "@/components/PresenceCheck";
import { Avatar, Button, ErrorNote, Icon, Loading, cn } from "@/components/ui";
import { VoicePanel } from "@/components/VoicePanel";
import { E2EEProvider } from "@/lib/e2ee";
import { ProfileProvider, errMsg, rpc } from "@/lib/hooks";
import { applyTheme } from "@/lib/theme";
import { TimerProvider } from "@/lib/timer";
import { getSupabase } from "@/lib/supabase/client";
import { VoiceProvider } from "@/lib/voice";
import type { Profile } from "@/lib/types";

const GROUPS = [
  { label: "Study", items: [
    { href: "/dashboard", label: "Dashboard", icon: "home", main: true }, { href: "/study", label: "Study", icon: "timer", main: true } ] },
  { label: "Prepare", items: [
    { href: "/planner", label: "Planner", icon: "calendar" }, { href: "/exams", label: "Exams", icon: "flag" },
    { href: "/flashcards", label: "Flashcards", icon: "cards" }, { href: "/notes", label: "Notes", icon: "note" }, { href: "/tests", label: "Tests", icon: "test" } ] },
  { label: "Progress", items: [
    { href: "/timeline", label: "Timeline", icon: "list" }, { href: "/stats", label: "Statistics", icon: "chart" }, { href: "/recap", label: "Weekly recap", icon: "recap" } ] },
  { label: "Together", items: [
    { href: "/rooms", label: "Rooms", icon: "room", main: true }, { href: "/messages", label: "Messages", icon: "chat", main: true },
    { href: "/leaderboard", label: "Leaderboard", icon: "trophy" }, { href: "/friends", label: "Friends", icon: "friend" }, { href: "/groups", label: "Groups", icon: "users" } ] },
  { label: "You", items: [{ href: "/notifications", label: "Notifications", icon: "bell" }, { href: "/profile", label: "Profile", icon: "user" }, { href: "/settings", label: "Settings", icon: "gear" }] },
];
const ALL = GROUPS.flatMap((g) => g.items); type Item = (typeof ALL)[number];

function useTheme() {
  const [dark, setDark] = useState(false);
  useEffect(() => { const f = () => setDark(document.documentElement.classList.contains("dark")); f(); window.addEventListener("lockin-theme", f); return () => window.removeEventListener("lockin-theme", f); }, []);
  return { dark, toggle: () => applyTheme(dark ? "paper" : "night") };
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter(); const path = usePathname();
  const [profile, setProfile] = useState<Profile | null>(null); const [error, setError] = useState<string | null>(null); const [more, setMore] = useState(false); const [unread, setUnread] = useState(0); const [reqs, setReqs] = useState(0); const [notif, setNotif] = useState(0);
  const { dark, toggle } = useTheme();

  const load = useCallback(async () => {
    try {
      const sb = getSupabase(); const { data: { user } } = await sb.auth.getUser();
      if (!user) { router.replace("/login"); return; }
      const { data, error } = await sb.from("profiles").select("*").eq("id", user.id).single(); if (error) throw error;
      setProfile(data as Profile);
    } catch (e) { setError(errMsg(e)); }
  }, [router]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setMore(false); }, [path]);
  useEffect(() => { // keep the profile timezone aligned with the device unless the user chose one manually
    if (profile && !profile.timezone_manual) { const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; if (tz && tz !== profile.timezone) rpc("sync_timezone", { p_tz: tz }).then(load).catch(() => {}); }
  }, [profile?.id, profile?.timezone_manual]);

  const refreshUnread = useCallback(() => { rpc<number>("unread_dm_count").then(setUnread).catch(() => {}); }, []);
  useEffect(() => {
    if (!profile) return; refreshUnread(); const sb = getSupabase();
    const ch = sb.channel(`dm-${profile.id}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${profile.id}` }, refreshUnread).subscribe();
    const refreshNotif = () => { rpc<number>("unread_notification_count").then(setNotif).catch(() => {}); }; refreshNotif(); window.addEventListener("notifications-changed", refreshNotif); const ni = setInterval(refreshNotif, 45000);
    const refreshReqs = () => { rpc<number>("friend_request_count").then(setReqs).catch(() => {}); }; refreshReqs();
    const rc = sb.channel(`fr-${profile.id}`).on("postgres_changes", { event: "*", schema: "public", table: "friend_requests" }, refreshReqs).subscribe();
    const i = setInterval(() => { refreshUnread(); refreshReqs(); }, 30000); window.addEventListener("dm-changed", refreshUnread); window.addEventListener("friends-changed", refreshReqs);
    return () => { sb.removeChannel(ch); sb.removeChannel(rc); clearInterval(i); window.removeEventListener("dm-changed", refreshUnread); window.removeEventListener("friends-changed", refreshReqs); window.removeEventListener("notifications-changed", refreshNotif); clearInterval(ni); };
  }, [profile?.id]);

  async function signOut() { await getSupabase().auth.signOut(); router.replace("/login"); router.refresh(); }
  if (error) return <main className="mx-auto max-w-md p-8"><ErrorNote message={error} /><Button className="mt-4" onClick={signOut}>Sign out</Button></main>;
  if (!profile) return <Loading />;

  const isActive = (n: Item) => path === n.href || path.startsWith(n.href + "/") || (n.href === "/profile" && path.startsWith("/u/"));
  const badge = (n: Item) => n.href === "/notifications" && notif > 0 ? <span className="num rounded-full bg-accent px-1.5 text-[10px] font-semibold text-accent-ink">{notif}</span> : n.href === "/friends" && reqs > 0 ? <span className="num rounded-full bg-accent px-1.5 text-[10px] font-semibold text-accent-ink">{reqs}</span> : n.href === "/messages" && unread > 0 ? <span className="num rounded-full bg-accent px-1.5 text-[10px] font-semibold text-accent-ink">{unread}</span> : null;

  return (
    <ProfileProvider value={{ profile, reload: load }}>
      <E2EEProvider userId={profile.id}><CelebrationProvider><TimerProvider><PresenceProvider><VoiceProvider meId={profile.id} meName={profile.display_name}>
        <div className="min-h-screen md:flex">
          <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-surface md:flex">
            <Link href="/dashboard" className="flex items-center gap-2.5 px-5 pb-4 pt-5"><span className="grid h-8 w-8 place-items-center rounded-md bg-accent text-accent-ink"><Icon name="lock" className="h-4 w-4" /></span><span className="font-display text-lg font-semibold">Lock in</span></Link>
            <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-3">
              {GROUPS.map((g) => (
                <div key={g.label}><p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-[.14em] text-mute/80">{g.label}</p>
                  {g.items.map((n) => (
                    <Link key={n.href} href={n.href} aria-current={isActive(n) ? "page" : undefined} className={cn("relative flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm", isActive(n) ? "bg-sunk font-medium text-ink before:absolute before:-left-3 before:top-1.5 before:h-5 before:w-[3px] before:rounded-r before:bg-accent" : "text-mute hover:bg-sunk/60 hover:text-ink")}>
                      <Icon name={n.icon} className="h-[17px] w-[17px]" />{n.label}<span className="ml-auto">{badge(n)}</span></Link>))}
                </div>))}
            </nav>
            <div className="space-y-1 border-t border-line p-3">
              <MiniWindow />
              <div className="flex items-center gap-2 px-2 py-1.5"><Avatar name={profile.display_name} url={profile.avatar_url} size={26} /><span className="min-w-0 flex-1 truncate text-sm font-medium">{profile.display_name}</span></div>
              <div className="flex gap-1"><Button variant="ghost" onClick={toggle} className="flex-1 text-xs" aria-label="Toggle theme"><Icon name={dark ? "sun" : "moon"} className="h-4 w-4" />{dark ? "Light" : "Dark"}</Button><Button variant="ghost" onClick={signOut} className="flex-1 text-xs"><Icon name="logout" className="h-4 w-4" />Sign out</Button></div>
            </div>
          </aside>
          <main className="mx-auto w-full max-w-5xl min-w-0 flex-1 px-4 pb-44 pt-6 sm:px-6 md:pb-40 md:pt-9">{children}</main>
          <nav className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden" aria-label="Primary">
            <div className="flex">
              {ALL.filter((n) => n.main).map((n) => (
                <Link key={n.href} href={n.href} aria-current={isActive(n) ? "page" : undefined} className={cn("relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px]", isActive(n) ? "text-accent" : "text-mute")}>
                  <Icon name={n.icon} />{n.label}{n.href === "/messages" && unread > 0 && <span className="absolute right-[22%] top-1 h-2 w-2 rounded-full bg-accent" />}</Link>))}
              <button onClick={() => setMore((m) => !m)} className={cn("flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px]", more ? "text-accent" : "text-mute")} aria-expanded={more}><span className="relative"><Icon name="more" />{notif > 0 && <span className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-accent" />}</span>More</button>
            </div>
            {more && (
              <div className="grid grid-cols-2 gap-1 border-t border-line p-3">
                {ALL.filter((n) => !n.main).map((n) => <Link key={n.href} href={n.href} className="flex items-center gap-2 rounded-md px-3 py-2.5 text-sm hover:bg-sunk"><Icon name={n.icon} className="h-4 w-4" />{n.label}</Link>)}
                <button onClick={toggle} className="flex items-center gap-2 rounded-md px-3 py-2.5 text-sm hover:bg-sunk"><Icon name={dark ? "sun" : "moon"} className="h-4 w-4" />{dark ? "Light theme" : "Dark theme"}</button>
                <button onClick={signOut} className="flex items-center gap-2 rounded-md px-3 py-2.5 text-sm text-bad hover:bg-sunk"><Icon name="logout" className="h-4 w-4" />Sign out</button>
              </div>)}
          </nav>
        </div>
        <VoicePanel /><GoalWatcher /><NotificationWatcher />
      </VoiceProvider></PresenceProvider></TimerProvider></CelebrationProvider></E2EEProvider>
    </ProfileProvider>
  );
}
