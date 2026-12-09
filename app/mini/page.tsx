"use client";
import { useEffect } from "react";
import { CelebrationProvider } from "@/components/Celebration";
import { MiniTimer } from "@/components/MiniTimer";
import { rememberSize } from "@/components/MiniWindow";
import { TimerProvider } from "@/lib/timer";

export default function Mini() {
  useEffect(() => { let t: ReturnType<typeof setTimeout>; const f = () => { clearTimeout(t); t = setTimeout(() => rememberSize(window), 300); }; window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  return <CelebrationProvider><TimerProvider><MiniTimer /></TimerProvider></CelebrationProvider>;
}
