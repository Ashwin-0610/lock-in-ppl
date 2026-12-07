import type { Metadata } from "next";
export const metadata: Metadata = { title: "Terms of service" };

export default function Terms() {
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-5 py-12 text-sm leading-relaxed">
      <h1 className="text-2xl font-semibold tracking-tight">Terms of service</h1>
      <p>Lock in ppl is provided free and as-is, for private study tracking among friends. By using it you agree to:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Use it lawfully and respectfully; no harassment, spam or illegal content in rooms or chat.</li>
        <li>Keep your login and invite links private; you are responsible for activity on your account.</li>
        <li>Understand that we may remove content or accounts that abuse the service, and that the service may change or be unavailable at times.</li>
      </ul>
      <p>We provide no warranty and are not liable for lost data or downtime. See the <a className="underline" href="/privacy">privacy policy</a> for how data is handled.</p>
      <p><a className="underline" href="/login">Back to Lock in ppl</a></p>
    </main>
  );
}
