"use client";
import Link from "next/link";
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";

export const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

const PATHS: Record<string, string> = {
  home: "M3 11l9-8 9 8M5 10v10h14V10",
  timer: "M12 8v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18zM9 1h6",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  chart: "M4 20V10M10 20V4M16 20v-8M22 20H2",
  trophy: "M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0V4zM17 5h3v2a3 3 0 01-3 3M7 5H4v2a3 3 0 003 3",
  users: "M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M10 11a4 4 0 100-8 4 4 0 000 8M21 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8",
  friend: "M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8M19 8v6M22 11h-6",
  room: "M4 21V4a1 1 0 011-1h9a1 1 0 011 1v17M2 21h20M11 12h.01",
  gear: "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z",
  sun: "M12 17a5 5 0 100-10 5 5 0 000 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z",
  logout: "M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  lock: "M6 11h12v10H6zM8 11V7a4 4 0 118 0v4",
  chat: "M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z",
  mini: "M3 5h18v14H3zM12 12h7v5h-7z",
  mic: "M12 14a3 3 0 003-3V6a3 3 0 10-6 0v5a3 3 0 003 3zM19 11a7 7 0 01-14 0M12 18v3",
  micoff: "M12 14a3 3 0 003-3V6a3 3 0 10-6 0v5a3 3 0 003 3zM19 11a7 7 0 01-14 0M12 18v3M3 3l18 18",
  headphones: "M4 14v-2a8 8 0 0116 0v2M4 14h3v6H5a1 1 0 01-1-1v-5zM20 14h-3v6h2a1 1 0 001-1v-5z",
  headphonesoff: "M4 14v-2a8 8 0 0116 0v2M4 14h3v6H5a1 1 0 01-1-1v-5zM20 14h-3v6h2a1 1 0 001-1v-5zM3 3l18 18",
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z",
  bell: "M6 8a6 6 0 1112 0c0 7 3 9 3 9H3s3-2 3-9M10 21a2 2 0 004 0",
  flag: "M5 21V4M5 4h12l-2 4 2 4H5",
  recap: "M3 12a9 9 0 109-9 9 9 0 00-7 3.3M5 3v4h4M12 8v4l3 2",
  user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  cards: "M7 7h13v13H7zM4 4h13v2M4 4v13h2",
  note: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7",
  test: "M9 11l2 2 4-4M5 3h14v18H5z",
  chevup: "M6 15l6-6 6 6", chevdown: "M6 9l6 6 6-6",
  pip: "M3 5h18v14H3zM12 12h7v5h-7z",
};
export function Icon({ name, className = "h-5 w-5" }: { name: keyof typeof PATHS | string; className?: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden><path d={PATHS[name]} /></svg>;
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost"; busy?: boolean };
const VARIANT = {
  primary: "bg-accent text-accent-ink hover:opacity-90",
  secondary: "border border-line bg-surface text-ink hover:bg-sunk",
  danger: "border border-bad/40 text-bad hover:bg-bad/10",
  ghost: "text-mute hover:bg-sunk hover:text-ink",
};
export function Button({ variant = "primary", busy, className, children, disabled, ...p }: BtnProps) {
  return <button {...p} type={p.type ?? "button"} disabled={disabled || busy} className={cn("btn", VARIANT[variant], className)}>{busy && <Spinner className="h-4 w-4" />}{children}</button>;
}
export function LinkButton({ href, children, variant = "secondary", className }: { href: string; children: ReactNode; variant?: keyof typeof VARIANT; className?: string }) {
  return <Link href={href} className={cn("btn", VARIANT[variant], className)}>{children}</Link>;
}

export function Spinner({ className = "h-5 w-5" }: { className?: string }) {
  return <svg className={cn("animate-spin", className)} viewBox="0 0 24 24" fill="none" role="status" aria-label="Loading"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" /><path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>;
}
export const Loading = () => <div className="flex justify-center py-16 text-mute"><Spinner className="h-6 w-6" /></div>;

export function Card({ children, className, title, action }: { children: ReactNode; className?: string; title?: ReactNode; action?: ReactNode }) {
  return (
    <section className={cn("rounded-lg border border-line bg-surface p-4 sm:p-5", className)}>
      {(title || action) && <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-sm font-semibold">{title}</h2>{action}</div>}
      {children}
    </section>
  );
}
export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="font-display text-2xl font-semibold">{title}</h1>{subtitle && <p className="mt-1 text-sm text-mute">{subtitle}</p>}</div>
      {action}
    </div>
  );
}
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="block"><span className="mb-1 block text-xs font-medium text-mute">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-mute">{hint}</span>}</label>;
}
export function ErrorNote({ message }: { message?: string | null }) {
  return message ? <p role="alert" className="rounded-lg border border-bad/30 bg-bad/10 px-3 py-2 text-sm text-bad">{message}</p> : null;
}
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-line px-6 py-10 text-center"><p className="font-medium">{title}</p>{children && <p className="mx-auto mt-1 max-w-sm text-sm text-mute">{children}</p>}{action && <div className="mt-4 flex justify-center">{action}</div>}</div>;
}
export function Avatar({ name, url, size = 32 }: { name: string; url?: string | null; size?: number }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
  return url
    ? <img src={url} alt="" referrerPolicy="no-referrer" width={size} height={size} className="shrink-0 rounded-full bg-sunk object-cover" style={{ width: size, height: size }} />
    : <span className="grid shrink-0 place-items-center rounded-full bg-accent/15 text-xs font-semibold text-accent" style={{ width: size, height: size }}>{initials}</span>;
}
export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "accent" | "good" | "warn" }) {
  const t = { neutral: "bg-sunk text-mute", accent: "bg-accent/15 text-accent", good: "bg-good/15 text-good", warn: "bg-warn/15 text-warn" }[tone];
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", t)}>{children}</span>;
}
export function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div role="tablist" className="inline-flex rounded-md bg-sunk p-0.5">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} onClick={() => onChange(o.value)}
          className={cn("rounded px-3 py-1.5 text-sm font-medium transition-colors", value === o.value ? "bg-surface text-ink shadow-sm" : "text-mute hover:text-ink")}>{o.label}</button>
      ))}
    </div>
  );
}
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-line bg-surface p-5 shadow-xl sm:max-w-lg sm:rounded-2xl">
        <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold">{title}</h2><Button variant="ghost" onClick={onClose} aria-label="Close" className="px-2 py-1">✕</Button></div>
        {children}
      </div>
    </div>
  );
}
export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return <div className="rounded-lg border border-line bg-surface p-4"><p className="text-[11px] font-medium uppercase tracking-wider text-mute">{label}</p><p className="num mt-1.5 text-2xl font-semibold tracking-tight">{value}</p>{sub && <p className="mt-0.5 text-xs text-mute">{sub}</p>}</div>;
}
export function Bar({ value, max, className }: { value: number; max: number; className?: string }) {
  return <div className="h-2 w-full overflow-hidden rounded-full bg-sunk"><div className={cn("h-full rounded-full bg-accent", className)} style={{ width: `${max > 0 ? Math.max(2, (value / max) * 100) : 0}%` }} /></div>;
}
