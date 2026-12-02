import type { Metadata } from "next";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import CookiePreferenceButton from "@/components/legal/CookiePreferenceButton";

export const metadata: Metadata = { title: "Cookie Policy | VANTA", description: "Understand storage and optional measurement on VANTA." };

export default function CookiePolicyPage() {
  return (
    <div className="min-h-screen w-full bg-[#07070d] text-white">
      <PageHeader sticky bleed title="Cookie Policy" back />
      <main className="mx-auto w-full max-w-3xl space-y-6 px-4 pb-16 pt-5 text-sm leading-7 text-white/80 sm:px-6">
        <section><h1 className="mb-2 text-xl font-semibold text-white">Cookies and similar technologies</h1><p>VANTA uses browser storage, cookies and similar technologies to operate the service and, when permitted, measure usage and referrals. The same choices apply to optional measurement that uses local storage rather than cookies.</p></section>
        <section><h2 className="mb-2 text-base font-semibold text-white">Essential storage</h2><p>Storage necessary for authentication, security, session management and remembering privacy choices helps the service work. These functions do not depend on accepting optional measurement.</p></section>
        <section><h2 className="mb-2 text-base font-semibold text-white">Optional analytics</h2><p>VANTA uses consent preferences to control optional usage and performance measurement, including Vercel Analytics, Speed Insights and Android launch telemetry. Optional measurement should remain disabled unless the applicable consent is granted.</p></section>
        <section><h2 className="mb-2 text-base font-semibold text-white">Optional marketing measurement</h2><p>GoMine referral visit measurement is intended for the public download page. It is loaded in an isolated frame for signed-out visitors who have granted marketing consent. See the <Link className="underline underline-offset-4 text-white" href="/privacy">Privacy Policy</Link> for information about personal data and service providers.</p></section>
        <section><h2 className="mb-2 text-base font-semibold text-white">Manage or withdraw your choice</h2><p>You can reject optional measurement without losing essential functionality. Signed-in users can manage individual analytics and marketing preferences in the <Link className="underline underline-offset-4 text-white" href="/privacy-center?tab=consent">Privacy Center</Link>. Signed-out visitors can reopen the preference banner below. Browser and device settings can also clear stored information; clearing it may require you to sign in or choose preferences again.</p><CookiePreferenceButton /></section>
        <section><h2 className="mb-2 text-base font-semibold text-white">Contact</h2><p>Questions about storage, privacy choices or data rights: <a className="underline underline-offset-4 text-white" href="mailto:vantapp74@gmail.com">vantapp74@gmail.com</a>.</p></section>
      </main>
    </div>
  );
}
