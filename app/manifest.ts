import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Lock in ppl", short_name: "Lock in", description: "Private study tracking and competition for friends.",
    start_url: "/dashboard", display: "standalone", background_color: "#0b0d11", theme_color: "#2c52e8",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
