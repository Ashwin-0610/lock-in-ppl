"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { MiniTimer } from "@/components/MiniTimer";
import { Button, Icon } from "@/components/ui";
import { useVoice } from "@/lib/voice";

type PipApi = { requestWindow: (o: { width: number; height: number }) => Promise<Window> };
const KEY = "lockin:mini-size";
const readSize = (voice: boolean) => { try { const s = JSON.parse(localStorage.getItem(KEY) ?? "null"); if (s?.w >= 200 && s?.h >= 100) return s as { w: number; h: number }; } catch { /* ignore */ } return { w: voice ? 420 : 340, h: voice ? 300 : 250 }; };
export const rememberSize = (w: Window) => { try { localStorage.setItem(KEY, JSON.stringify({ w: Math.round(w.innerWidth), h: Math.round(w.innerHeight) })); } catch { /* ignore */ } };

/** Opens the timer + voice controls in a small, resizable, always-on-top window (Chrome/Edge Picture-in-Picture), or a popup elsewhere. Remembers its size. */
export function MiniWindow() {
  const [pip, setPip] = useState<Window | null>(null); const voice = useVoice();
  const copyTheme = (w: Window) => { const d = document.documentElement; w.document.documentElement.className = d.className; w.document.documentElement.setAttribute("data-theme", d.getAttribute("data-theme") ?? ""); w.document.documentElement.style.cssText = d.style.cssText; w.document.body.className = document.body.className; };
  useEffect(() => { if (!pip) return; const f = () => copyTheme(pip); window.addEventListener("lockin-theme", f); return () => window.removeEventListener("lockin-theme", f); }, [pip]);

  async function toggle() {
    if (pip) { rememberSize(pip); pip.close(); setPip(null); return; }
    const size = readSize(!!voice.roomId); const api = (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
    if (api) {
      try {
        const w = await api.requestWindow({ width: size.w, height: size.h });
        Array.from(document.styleSheets).forEach((ss) => {
          try { const st = document.createElement("style"); st.textContent = Array.from(ss.cssRules).map((r) => r.cssText).join(""); w.document.head.appendChild(st); }
          catch { if (ss.href) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = ss.href; w.document.head.appendChild(l); } }
        });
        copyTheme(w); let t: ReturnType<typeof setTimeout>; w.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => rememberSize(w), 300); });
        w.addEventListener("pagehide", () => setPip(null)); setPip(w); return;
      } catch { /* fall back to a popup */ }
    }
    window.open("/mini", "lockin-mini", `popup=yes,width=${size.w},height=${size.h},resizable=yes`);
  }
  return (
    <>
      <Button variant="ghost" onClick={toggle} className="w-full justify-start text-xs"><Icon name="mini" className="h-4 w-4" />{pip ? "Close mini window" : "Mini window"}</Button>
      {pip && createPortal(<MiniTimer />, pip.document.body)}
    </>
  );
}
