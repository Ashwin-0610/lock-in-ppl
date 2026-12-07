"use client";
import { useEffect, useState } from "react";
import { Button, Icon } from "@/components/ui";
import { useToast } from "@/lib/hooks";

export function CopyLink({ path }: { path: string }) {
  const toast = useToast(); const [url, setUrl] = useState("");
  useEffect(() => setUrl(window.location.origin + path), [path]);
  async function copy() {
    try { await navigator.clipboard.writeText(url); toast("Link copied"); }
    catch { const el = document.getElementById("copy-" + path) as HTMLInputElement | null; el?.select(); toast("Press Ctrl/Cmd+C to copy"); }
  }
  return (
    <div className="flex gap-2">
      <input id={"copy-" + path} readOnly value={url} onFocus={(e) => e.target.select()} className="field num" aria-label="Invite link" />
      <Button variant="secondary" onClick={copy} className="shrink-0"><Icon name="copy" className="h-4 w-4" />Copy</Button>
    </div>
  );
}
