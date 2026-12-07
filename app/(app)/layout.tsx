"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import { MiniWindow } from "@/components/MiniWindow";
import { Avatar, Button, ErrorNote, Icon, Loading, cn } from "@/components/ui";
import { ProfileProvider, errMsg, rpc } from "@/lib/hooks";
import type { Profile } from "@/lib/types";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: "home", main: true },
  { href: "/study", label: "Study", icon: "timer", main: true },
  { href: "/rooms", label: "Rooms", icon: "room", main: true },
  { href: "/messages", label: "Messages", icon: "chat", main: true },
  { href: "/leaderboard", label: "Leaderboard", icon: "trophy" },
  { href: "/timeline", label: "Timeline", icon: "list" },
  { href: "/profile", label: "Profile", icon: "friend" },
  { href: "/stats", label: "Statistics", icon: "chart" },
  { href: "/friends", label: "Friends", icon: "friend" },
  { href: "/groups", label: "Groups", icon: "users" },
  { href: "/settings", label: "Settings", icon: "gear" },
];

function useTheme() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  const toggle = () => { const d = !dark; setDark(d); document.documentElement.classList.toggle("dark", d); try { localStorage.setItem("theme", d ? "dark" : "light"); } catch {} };
  return { dark, toggle };
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter(); const path = usePathname();
  const [profile, setProfile] = useState<Profile | null>(null); const [error, setError] = useState<string | null>(null); const [more, setMore] = useState(false); const [unread, setUnread] = useState(0);
  const { dark, toggle } = useTheme();

  const load = useCallback(async () => {
    try {
      const sb = getSupabase();
      const { data: { user } } = await sb.auth.getUser();
      if (!user) { router.replace("/login"); return; }
      const { data, error } = await sb.from("profiles").select("*").eq("id", user.id).single();
      if (error) throw error;
      setProfile(data as Profile);
    } catch (e) { setError(errMsg(e)); }
  }, [router]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setMore(false); }, [path]);
  useEffect(() => { // keep the profile timezone aligned with the device unless the user chose one manually
    if (profile && !profile.timezone_manual) {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz && tz !== profile.timezone) rpc("sync_timezone", { p_tz: tz }).then(load).catch(() => {});
    }
  }, [profile?.id, profile?.timezone_manual]);

  const refreshUnread = useCallback(() => { rpc<number>("unread_dm_count").then(setUnread).catch(() => {}); }, []);
  useEffect(() => {
    if (!profile) return; refreshUnread(); const sb = getSupabase();
    const ch = sb.channel(`dm-${profile.id}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${profile.id}` }, refreshUnread).subscribe();
    const i = setInterval(refreshUnread, 30000); window.addEventListener("dm-changed", refreshUnread);
    return () => { sb.removeChannel(ch); clearInterval(i); window.removeEventListener("dm-changed", refreshUnread); };
  }, [profile?.id]);

  async function signOut() { await getSupabase().auth.signOut(); router.replace("/login"); router.refresh(); }

  if (error) return <main className="mx-auto max-w-md p-8"><ErrorNote message={error} /><Button className="mt-4" onClick={signOut}>Sign out</Button></main>;
  if (!profile) return <Loading />;

  const item = (n: (typeof NAV)[number], mobile = false) => {
    const active = path === n.href || path.startsWith(n.href + "/") || (n.href === "/profile" && path.startsWith("/u/"));
    return (
      <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined}
        className={cn(mobile ? "flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px]" : "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium", active ? "text-accent" : "text-mute hover:text-ink", !mobile && active && "bg-accent/10")}>
        <Icon name={n.icon} className={mobile ? "h-5 w-5" : "h-[18px] w-[18px]"} />{n.label}{n.href === "/messages" && unread > 0 && <span className="rounded-full bg-accent px-1.5 text-[10px] font-semibold text-accent-ink">{unread}</span>}
      </Link>
    );
  };

  return (
    <ProfileProvider value={{ profile, reload: load }}>
      <div className="min-h-screen md:flex">
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-surface p-4 md:flex">
          <Link href="/dashboard" className="mb-6 flex items-center gap-2.5 px-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-accent text-accent-ink"><Icon name="lock" className="h-4 w-4" /></span><span className="font-semibold tracking-tight">Lock in ppl</span></Link>
          <nav className="flex flex-1 flex-col gap-0.5">{NAV.map((n) => item(n))}</nav>
          <div className="space-y-2 border-t border-line pt-3">
            <MiniWindow />
            <MiniWindow />
            <div className="flex items-center gap-2 px-2"><Avatar name={profile.display_name} url={profile.avatar_url} /><span className="truncate text-sm font-medium">{profile.display_name}</span></div>
            <div className="flex gap-1"><Button variant="ghost" onClick={toggle} className="flex-1 text-xs" aria-label="Toggle theme"><Icon name={dark ? "sun" : "moon"} className="h-4 w-4" />{dark ? "Light" : "Dark"}</Button><Button variant="ghost" onClick={signOut} className="flex-1 text-xs"><Icon name="logout" className="h-4 w-4" />Sign out</Button></div>
          </div>
        </aside>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-6 sm:px-6 md:pb-10 md:pt-10">{children}</main>
        <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden" aria-label="Primary">
          <div className="flex">
            {NAV.filter((n) => n.main).map((n) => item(n, true))}
            <button onClick={() => setMore((m) => !m)} className={cn("flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px]", more ? "text-accent" : "text-mute")} aria-expanded={more}><Icon name="more" />More</button>
          </div>
          {more && (
            <div className="grid grid-cols-2 gap-1 border-t border-line p-3">
              {NAV.filter((n) => !n.main).map((n) => <Link key={n.href} href={n.href} className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-sunk"><Icon name={n.icon} className="h-4 w-4" />{n.label}</Link>)}
              <button onClick={toggle} className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-sunk"><Icon name={dark ? "sun" : "moon"} className="h-4 w-4" />{dark ? "Light theme" : "Dark theme"}</button>
              <button onClick={signOut} className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm text-bad hover:bg-sunk"><Icon name="logout" className="h-4 w-4" />Sign out</button>
            </div>
          )}
        </nav>
      </div>
    </ProfileProvider>
  );
}
