"use client";

import Link from "next/link";
import { useAuth } from "@/context/AuthContext";

export default function CookiePreferenceButton() {
  const { token, isLoading } = useAuth();
  if (isLoading) return null;
  if (token) return <Link href="/privacy-center?tab=consent" className="mt-3 inline-block rounded-lg border border-white/40 px-4 py-2 font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">Manage privacy preferences</Link>;
  return <button type="button" onClick={() => window.dispatchEvent(new Event("vanta-cookie-preferences-open"))} className="mt-3 rounded-lg border border-white/40 px-4 py-2 font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">Change cookie preferences</button>;
}
