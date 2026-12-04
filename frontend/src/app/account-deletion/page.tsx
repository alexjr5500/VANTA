import type { Metadata } from "next";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";

export const metadata: Metadata = { title: "Account and Data Deletion | VANTA", description: "Request deletion of your VANTA account and associated personal data without installing the app." };

export default function AccountDeletionPage() {
  return (
    <div className="min-h-screen w-full bg-[#07070d] text-white">
      <PageHeader sticky bleed title="Account and Data Deletion" back />
      <main className="mx-auto w-full max-w-3xl space-y-6 px-4 pb-16 pt-5 text-sm leading-7 text-white/80 sm:px-6">
        <section><h1 className="mb-2 text-xl font-semibold text-white">Request account deletion</h1><p>You can request deletion of your VANTA account and associated personal data without installing the Android app.</p></section>
        <section><h2 className="mb-2 text-base font-semibold text-white">If you can sign in</h2><p>Sign in on the VANTA website, open Settings, then Account and choose Delete account. Follow the confirmation instructions to schedule deletion. Your account is restricted during the recovery period; you can cancel by signing in before the deadline. You can also review account and data controls in Privacy Center.</p><div className="mt-3 flex flex-wrap gap-4"><Link className="underline underline-offset-4 text-white" href="/login">Sign in</Link><Link className="underline underline-offset-4 text-white" href="/settings/account">Account settings</Link></div></section>
        <section><h2 className="mb-2 text-base font-semibold text-white">If you cannot sign in</h2><p>Send an account deletion request to <a className="underline underline-offset-4 text-white" href="mailto:vantapp74@gmail.com?subject=VANTA%20account%20deletion%20request">vantapp74@gmail.com</a>. Include your account username or registered email and state that you are requesting deletion. We may need to verify that you own the account before acting. Never send passwords, verification codes, payment PINs or private keys.</p></section>
        <section><h2 className="mb-2 text-base font-semibold text-white">What happens to your data</h2><p>See the account deletion and retention sections of the <Link className="underline underline-offset-4 text-white" href="/privacy">Privacy Policy</Link>. Some records may be retained where legally required or permitted for security, fraud prevention or transaction obligations. Copies shared by other users may not be under VANTA's control. Contact support for the status of your request and any applicable retention or recovery period.</p></section>
      </main>
    </div>
  );
}
