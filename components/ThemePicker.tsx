"use client";
import { useEffect, useState } from "react";
import { Button, cn } from "@/components/ui";
import { DEFAULT_CUSTOM, THEMES, applyTheme, getCustom, getTheme, type Custom, type ThemeId } from "@/lib/theme";

const Swatch = ({ c }: { c: readonly string[] }) => <span className="flex -space-x-1.5">{c.map((x, i) => <span key={i} className="h-5 w-5 rounded-full border border-black/15" style={{ background: x }} />)}</span>;

/** Pick a built-in theme (including the original look) or build your own from three colours. */
export function ThemePicker() {
  const [id, setId] = useState<ThemeId>("paper"); const [custom, setCustom] = useState<Custom>(DEFAULT_CUSTOM);
  useEffect(() => { setId(getTheme()); setCustom(getCustom()); }, []);
  const pick = (t: ThemeId) => { setId(t); applyTheme(t, custom); };
  const edit = (p: Partial<Custom>) => { const c = { ...custom, ...p }; setCustom(c); setId("custom"); applyTheme("custom", c); };
  const card = (active: boolean) => cn("flex items-center gap-3 rounded-md border p-3 text-left text-sm transition-colors", active ? "border-accent bg-accent/10" : "border-line hover:bg-sunk");
  return (
    <div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {THEMES.map((t) => <button key={t.id} onClick={() => pick(t.id)} aria-pressed={id === t.id} className={card(id === t.id)}><Swatch c={t.swatch} /><span className="font-medium">{t.name}</span></button>)}
        <button onClick={() => pick("custom")} aria-pressed={id === "custom"} className={card(id === "custom")}><Swatch c={[custom.bg, custom.surface, custom.accent]} /><span className="font-medium">Custom</span></button>
      </div>
      <div className="mt-4 rounded-md bg-sunk p-3">
        <p className="mb-2 text-xs text-mute">Choose your own colours. Text and borders adjust automatically; a dark background gives a dark theme.</p>
        <div className="flex flex-wrap items-end gap-4">
          {([["bg", "Background"], ["surface", "Panels"], ["accent", "Accent"]] as const).map(([k, label]) => (
            <label key={k} className="text-xs font-medium text-mute">{label}<span className="mt-1 flex items-center gap-2"><input type="color" value={custom[k]} onChange={(e) => edit({ [k]: e.target.value })} className="h-9 w-14 cursor-pointer rounded border border-line bg-transparent p-0.5" aria-label={label} /><span className="num font-mono text-ink">{custom[k]}</span></span></label>))}
          <Button variant="ghost" onClick={() => edit(DEFAULT_CUSTOM)}>Reset custom</Button>
        </div>
      </div>
      <p className="mt-2 text-xs text-mute">Saved on this device.</p>
    </div>
  );
}
