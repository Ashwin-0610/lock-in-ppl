import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Luma", short_name: "Luma", description: "Private study tracking and competition for friends.",
    start_url: "/dashboard", display: "standalone", background_color: "#0b0d11", theme_color: "#2c52e8",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
