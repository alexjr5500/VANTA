import type { Metadata } from "next";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";

export const metadata: Metadata = { title: "Refund Policy | VANTA", description: "How to request help with a VANTA purchase or refund." };

export default function RefundPolicyPage() {
  return (
    <div className="min-h-screen w-full bg-[#07070d] text-white">
      <PageHeader sticky bleed title="Refund Policy" back />
      <main className="mx-auto w-full max-w-3xl space-y-6 px-4 pb-16 pt-5 text-sm leading-7 text-white/80 sm:px-6">
        <section><h1 className="mb-2 text-xl font-semibold text-white">Purchases and refund requests</h1><p>Refund eligibility depends on the purchase, payment method, applicable consumer rights and the circumstances of the transaction. Nothing in this policy limits rights or remedies that cannot lawfully be waived.</p></section>
        <section><h2 className="mb-2 text-base font-semibold text-white">Google Play purchases</h2><p>For purchases billed through Google Play, follow the <a href="https://support.google.com/googleplay/answer/2479637" className="underline underline-offset-4 text-white">Google Play refund instructions</a>. You can also contact VANTA about missing items, incorrect charges or other problems with your purchase.</p></section>
        <section><h2 className="mb-2 text-base font-semibold text-white">Other payment methods</h2><p>If you paid directly through an available VANTA payment method, contact VANTA for review of duplicate, incorrect, unauthorized or failed purchases, missing digital items, or any other refund request. Refunds are assessed under applicable law and the disclosed purchase terms. Cryptocurrency transactions cannot ordinarily be reversed on-chain; any applicable refund requires a separate verified process.</p></section>
        <section><h2 className="mb-2 text-base font-semibold text-white">How to request help</h2><p>Email <a className="underline underline-offset-4 text-white" href="mailto:vantapp74@gmail.com">vantapp74@gmail.com</a> with the purchase reference, payment method, date and a description of the issue. Do not send passwords, wallet seed phrases, private keys, payment PINs or complete card details. Keep your receipt.</p></section>
        <section><h2 className="mb-2 text-base font-semibold text-white">Subscriptions and other balances</h2><p>Cancel recurring subscriptions through the billing provider or applicable subscription settings to prevent future renewals. Cancellation and refunds are separate requests. A withdrawal of eligible earnings is not the same as a purchase refund. Contact support if you need help identifying the correct process.</p></section>
        <section><p>See also the <Link href="/terms" className="underline underline-offset-4 text-white">Terms of Service</Link> and <Link href="/privacy" className="underline underline-offset-4 text-white">Privacy Policy</Link>.</p></section>
      </main>
    </div>
  );
}
