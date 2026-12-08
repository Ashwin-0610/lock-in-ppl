import type { Metadata } from "next";
export const metadata: Metadata = { title: "Privacy policy" };
const EMAIL = "uashwin.win06@gmail.com";

export default function Privacy() {
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-5 py-12 text-sm leading-relaxed">
      <h1 className="text-2xl font-semibold tracking-tight">Privacy policy</h1>
      <p className="text-mute">Lock in ppl is a private study-tracking app for groups of friends. Last updated: December 2026.</p>
      <h2 className="pt-2 text-base font-semibold">What we collect</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>Account details: email address, display name and profile picture (from Google sign-in or that you enter).</li>
        <li>Study data you create: sessions, subjects, topics, durations, goals and your timezone.</li>
        <li>Social data: friends, groups and study rooms.</li>
        <li>Chat messages (room chat, whispers and direct messages) are end-to-end encrypted in your browser. We store only ciphertext, your public key and a copy of your private key that is locked with a passphrase we never see, so we cannot read your messages.</li>
        <li>Voice in study rooms is peer-to-peer, encrypted audio between participants; call setup data is encrypted too. We do not record or store it.</li>
      </ul>
      <h2 className="pt-2 text-base font-semibold">How it is used and shared</h2>
      <p>Data is used only to run the app: showing your statistics, leaderboards and profile to the people you are connected with (friends, and — unless you restrict it in Settings — friends of friends and group mates, who see totals only). We do not sell your data, show ads, or share it with third parties other than our infrastructure providers (Supabase for database and authentication, Vercel for hosting).</p>
      <h2 className="pt-2 text-base font-semibold">Google user data</h2>
      <p>Sign-in with Google gives us your name, email and profile picture. If you are a room host and choose “Create with my Google account”, the app asks for the Google Meet scope <code>meetings.space.created</code> solely to create a meeting link for your room. The access token is used once, is not stored, and the app cannot read your calendar, email, or other meetings. Lock in ppl&apos;s use of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.</p>
      <h2 className="pt-2 text-base font-semibold">Security and retention</h2>
      <p>Data is protected by authentication and database row-level security, so users cannot read each other&apos;s private records. Data is kept until you ask us to delete it.</p>
      <h2 className="pt-2 text-base font-semibold">Your choices</h2>
      <p>You can edit your profile and visibility in Settings, remove friends, leave groups and rooms, and delete individual study records. To delete your account and all data, email <a className="underline" href={`mailto:${EMAIL}`}>{EMAIL}</a>.</p>
      <h2 className="pt-2 text-base font-semibold">Contact</h2>
      <p><a className="underline" href={`mailto:${EMAIL}`}>{EMAIL}</a></p>
      <p><a className="underline" href="/login">Back to Lock in ppl</a></p>
    </main>
  );
}
