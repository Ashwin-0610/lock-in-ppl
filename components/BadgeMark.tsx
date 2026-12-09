/** Tiny featured-badge marker shown next to a name (rooms, leaderboards, profiles). */
export function BadgeMark({ icon, name }: { icon?: string | null; name?: string | null }) {
  return icon ? <span title={name ?? "Badge"} aria-label={name ?? "Badge"} role="img" className="ml-1 cursor-default text-[0.95em] leading-none">{icon}</span> : null;
}
