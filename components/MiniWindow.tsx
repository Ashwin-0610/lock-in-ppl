"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import { MiniTimer } from "@/components/MiniTimer";
import { Button, Icon } from "@/components/ui";

type PipApi = { requestWindow: (o: { width: number; height: number }) => Promise<Window> };

/** Opens the timer in a small always-on-top window (Chrome/Edge Picture-in-Picture), or a small popup elsewhere. */
export function MiniWindow() {
  const [pip, setPip] = useState<Window | null>(null);
  async function toggle() {
    if (pip) { pip.close(); setPip(null); return; }
    const api = (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
    if (api) {
      try {
        const w = await api.requestWindow({ width: 320, height: 240 });
        Array.from(document.styleSheets).forEach((ss) => {
          try { const st = document.createElement("style"); st.textContent = Array.from(ss.cssRules).map((r) => r.cssText).join(""); w.document.head.appendChild(st); }
          catch { if (ss.href) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = ss.href; w.document.head.appendChild(l); } }
        });
        w.document.documentElement.className = document.documentElement.className; w.document.body.className = document.body.className;
        w.addEventListener("pagehide", () => setPip(null));
        setPip(w); return;
      } catch { /* fall back to a popup */ }
    }
    window.open("/mini", "lockin-mini", "popup=yes,width=340,height=290");
  }
  return (
    <>
      <Button variant="ghost" onClick={toggle} className="w-full justify-start text-xs"><Icon name="mini" className="h-4 w-4" />{pip ? "Close mini window" : "Mini window"}</Button>
      {pip && createPortal(<MiniTimer />, pip.document.body)}
    </>
  );
}
