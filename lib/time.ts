/** Pure time helpers. The server is the source of truth for durations; these only format and convert. */

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  if (h === 0 && m === 0) return s > 0 ? "<1m" : "0m";
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function pad(n: number) { return String(n).padStart(2, "0"); }

/** "YYYY-MM-DD" for a Date in the browser's local timezone. */
export function localDateStr(d: Date): string { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
export function localTimeStr(d: Date): string { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }

/** Convert local date + "HH:MM" to a UTC ISO string. */
export function localToIso(date: string, time: string): string {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  return new Date(y, mo - 1, d, h, mi, 0, 0).toISOString();
}

/**
 * Build a UTC start/end range from manual form input.
 * If the end time is earlier than/equal to the start time, the record is assumed to cross midnight.
 */
export function manualRange(date: string, start: string, opts: { end?: string; durationMinutes?: number }): { start: string; end: string } {
  const s = new Date(localToIso(date, start));
  let e: Date;
  if (opts.durationMinutes !== undefined) e = new Date(s.getTime() + opts.durationMinutes * 60000);
  else {
    e = new Date(localToIso(date, opts.end ?? start));
    if (e.getTime() <= s.getTime()) { e = new Date(e); e.setDate(e.getDate() + 1); }
  }
  return { start: s.toISOString(), end: e.toISOString() };
}

/** Elapsed seconds to display: server value at fetch time + monotonic time since the fetch (never Date.now()). */
export function displayElapsed(serverSeconds: number, running: boolean, fetchedAtPerf: number, nowPerf: number): number {
  return serverSeconds + (running ? Math.max(0, (nowPerf - fetchedAtPerf) / 1000) : 0);
}

/** Clock offset for showing a shared room timer: server_now − local now at fetch. */
export function roomElapsed(startedAtIso: string, endedAtIso: string | null, serverNowIso: string, fetchedAtPerf: number, nowPerf: number): number {
  const base = (endedAtIso ? Date.parse(endedAtIso) : Date.parse(serverNowIso)) - Date.parse(startedAtIso);
  return Math.max(0, base / 1000 + (endedAtIso ? 0 : (nowPerf - fetchedAtPerf) / 1000));
}

export function isSafeNext(next: string | null | undefined): next is string { return !!next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\"); }
