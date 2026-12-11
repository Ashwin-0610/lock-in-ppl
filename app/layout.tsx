import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ToastProvider } from "@/lib/hooks";

export const metadata: Metadata = { title: { default: "Luma", template: "%s · Luma" }, description: "Private study tracking and competition for friends.", applicationName: "Luma", icons: { icon: [{ url: "/favicon.ico" }, { url: "/favicon.png", type: "image/png" }], apple: "/apple-touch-icon.png" } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f4f5f7" }, { media: "(prefers-color-scheme: dark)", color: "#0b0d11" }] };

const themeScript = `try{var d=document.documentElement,t=localStorage.getItem('lockin:theme'),k;if(!t){var o=localStorage.getItem('theme');t=(o==='dark'||(!o&&matchMedia('(prefers-color-scheme: dark)').matches))?'night':'paper'}k=(t==='night'||t==='classic-dark');if(t==='custom'){var c=localStorage.getItem('lockin:theme-css');if(c)d.style.cssText=c;k=localStorage.getItem('lockin:theme-dark')==='1'}d.setAttribute('data-theme',t);if(k)d.classList.add('dark')}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body><ToastProvider>{children}</ToastProvider></body>
    </html>
  );
}
