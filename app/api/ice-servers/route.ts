import { getServerSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const FALLBACK = { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478"] }] };

// WebRTC servers for room voice. TURN credentials (optional) stay on the server and are issued short-lived.
export async function GET() {
  const { data: { user } } = await (await getServerSupabase()).auth.getUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const keyId = process.env.CLOUDFLARE_TURN_KEY_ID, token = process.env.CLOUDFLARE_TURN_API_TOKEN;
  if (!keyId || !token) return Response.json(FALLBACK);
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ ttl: 14400 }), signal: AbortSignal.timeout(8000),
    });
    const data = await r.json();
    if (r.ok && Array.isArray(data.iceServers)) return Response.json({ iceServers: data.iceServers });
  } catch { /* fall through to STUN */ }
  return Response.json(FALLBACK);
}
