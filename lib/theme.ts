export type Custom = { bg: string; surface: string; accent: string };
export const DEFAULT_CUSTOM: Custom = { bg: "#f3efe6", surface: "#fffdf8", accent: "#2e6e4e" };
export const THEMES = [
  { id: "paper", name: "Paper", dark: false, swatch: ["#f6f4ee", "#fffefa", "#2e6e4e"] },
  { id: "night", name: "Night desk", dark: true, swatch: ["#131513", "#1b1e1b", "#7ec092"] },
  { id: "classic-light", name: "Classic light", dark: false, swatch: ["#f4f5f7", "#ffffff", "#2c52e8"] },
  { id: "classic-dark", name: "Classic dark", dark: true, swatch: ["#0b0d11", "#13161c", "#7692ff"] },
] as const;
export type ThemeId = (typeof THEMES)[number]["id"] | "custom";

const hex2rgb = (h: string): number[] => { const m = /^#?([0-9a-f]{6})$/i.exec(h); const n = parseInt(m ? m[1] : "000000", 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const lum = (c: number[]) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const tri = (c: number[]) => c.join(" ");

/** Derives a full, readable palette from three colours (text colour and borders are computed for contrast). */
export function customVars(c: Custom): { css: string; dark: boolean } {
  const bg = hex2rgb(c.bg), sf = hex2rgb(c.surface), ac = hex2rgb(c.accent); const dark = lum(bg) < 0.5;
  const ink = dark ? [236, 238, 240] : [28, 32, 36];
  const css = `--bg:${tri(bg)};--surface:${tri(sf)};--sunk:${tri(mix(bg, ink, 0.07))};--line:${tri(mix(bg, ink, 0.16))};--ink:${tri(ink)};--mute:${tri(mix(ink, bg, 0.45))};--accent:${tri(ac)};--accent-ink:${lum(ac) > 0.55 ? "20 24 28" : "255 255 255"};--warn:${dark ? "228 170 82" : "178 108 18"};--good:${dark ? "126 192 146" : "38 128 88"};--bad:${dark ? "233 122 114" : "184 58 50"};color-scheme:${dark ? "dark" : "light"}`;
  return { css, dark };
}
export const getTheme = (): ThemeId => { try { return (localStorage.getItem("lockin:theme") as ThemeId) || (document.documentElement.dataset.theme as ThemeId) || "paper"; } catch { return "paper"; } };
export const getCustom = (): Custom => { try { return { ...DEFAULT_CUSTOM, ...JSON.parse(localStorage.getItem("lockin:custom-theme") ?? "{}") }; } catch { return DEFAULT_CUSTOM; } };

export function applyTheme(id: ThemeId, custom?: Custom) {
  const root = document.documentElement; let dark: boolean;
  if (id === "custom") {
    const c = custom ?? getCustom(); const v = customVars(c); dark = v.dark; root.style.cssText = v.css;
    try { localStorage.setItem("lockin:custom-theme", JSON.stringify(c)); localStorage.setItem("lockin:theme-css", v.css); localStorage.setItem("lockin:theme-dark", dark ? "1" : "0"); } catch { /* ignore */ }
  } else { dark = !!THEMES.find((t) => t.id === id)?.dark; root.style.cssText = ""; }
  root.setAttribute("data-theme", id); root.classList.toggle("dark", dark);
  try { localStorage.setItem("lockin:theme", id); } catch { /* ignore */ }
  window.dispatchEvent(new Event("lockin-theme"));
}
