import { getServerSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// Creates a Google Meet space as the *host's* Google account. The access token comes from the host's own consent
// popup (scope meetings.space.created), is used once, and is never stored.
export async function POST(req: Request) {
  const { data: { user } } = await (await getServerSupabase()).auth.getUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const token = body?.token;
  if (typeof token !== "string" || token.length < 20 || token.length > 4096) return Response.json({ error: "Missing Google token" }, { status: 400 });

  const call = (config: object) => fetch("https://meet.googleapis.com/v2/spaces", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(config), signal: AbortSignal.timeout(10000),
  });
  try {
    let r = await call({ config: { accessType: "OPEN" } });          // anyone with the link can join without knocking
    if (!r.ok) r = await call({});                                    // some accounts/organisations disallow OPEN
    const data = await r.json().catch(() => ({}));
    const url = String(data?.meetingUri ?? "");
    if (!r.ok || !url.startsWith("https://meet.google.com/")) return Response.json({ error: data?.error?.message ?? "Google could not create the meeting" }, { status: 502 });
    return Response.json({ url });
  } catch { return Response.json({ error: "Could not reach Google Meet" }, { status: 502 }); }
}
