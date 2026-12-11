import next from "eslint-config-next/core-web-vitals";

const config = [
  { ignores: [".next/**", "node_modules/**", "next-env.d.ts"] },
  ...next,
  { rules: { "@next/next/no-img-element": "off", "react-hooks/exhaustive-deps": "off" } },
  // New in eslint-config-next 16. Existing code predates them: warn for now, fix gradually.
  { rules: { "react-hooks/set-state-in-effect": "warn", "react-hooks/refs": "warn", "react-hooks/purity": "warn" } },
];
export default config;
