"use client";
import { CelebrationProvider } from "@/components/Celebration";
import { MiniTimer } from "@/components/MiniTimer";
import { TimerProvider } from "@/lib/timer";
export default function Mini() { return <CelebrationProvider><TimerProvider><MiniTimer /></TimerProvider></CelebrationProvider>; }
