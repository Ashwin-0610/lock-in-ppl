import type { Config } from "tailwindcss";
const v = (n: string) => `rgb(var(--${n}) / <alpha-value>)`;
const config: Config = {
  darkMode: "class",
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: { bg: v("bg"), surface: v("surface"), sunk: v("sunk"), line: v("line"), ink: v("ink"), mute: v("mute"), accent: v("accent"), "accent-ink": v("accent-ink"), warn: v("warn"), good: v("good"), bad: v("bad") },
      fontFamily: { sans: ["Inter", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"] },
      boxShadow: { card: "0 1px 0 rgb(var(--line) / .6), 0 1px 2px rgb(0 0 0 / .04)" },
    },
  },
  plugins: [],
};
export default config;
