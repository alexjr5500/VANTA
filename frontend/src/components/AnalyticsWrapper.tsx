"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { API_BASE_URL } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";

const ANALYTICS_KEY = "vanta_cookie_analytics_consent";
const MARKETING_KEY = "vanta_cookie_marketing_consent";

// Device-level prompt choice is independent of the authenticated consent cache.
// Never erase it because a restricted account or a network outage cannot load consent.
const PROMPT_KEY = "vanta_cookie_prompt_choice";
const PENDING_KEY = "vanta_cookie_pending_login_choice";
type Choice = "granted" | "denied";
function normalizeConsent(value: string | null | undefined): Choice | null {
  return value === "granted" || value === "denied" ? value : null;
}
function readPromptChoice(): Choice | null {
  try {
    const saved = normalizeConsent(localStorage.getItem(PROMPT_KEY));
    if (saved) return saved;
    // Migrate existing explicit decisions (mixed preferences are not a blanket grant).
    const a = normalizeConsent(localStorage.getItem(ANALYTICS_KEY));
    const m = normalizeConsent(localStorage.getItem(MARKETING_KEY));
    if (!a && !m) return null;
    const choice = a === "granted" && m === "granted" ? "granted" : "denied";
    localStorage.setItem(PROMPT_KEY, choice);
    return choice;
  } catch { return null; }
}

export default function AnalyticsWrapper() {
  const { token, isLoading: authLoading } = useAuth();
  const pathname = usePathname();
  const [promptChoice, setPromptChoice] = useState<Choice | null>(null);
  const [promptReady, setPromptReady] = useState(false);
  useEffect(() => {
    const read = () => { setPromptChoice(readPromptChoice()); setPromptReady(true); };
    read();
    window.addEventListener("storage", read);
    window.addEventListener("vanta-consent-updated", read);
    return () => { window.removeEventListener("storage", read); window.removeEventListener("vanta-consent-updated", read); };
  }, []);
  const [analyticsConsent, setAnalyticsConsent] = useState<string | null>(null);
  const [marketingConsent, setMarketingConsent] = useState<string | null>(null);
  const [consentLoading, setConsentLoading] = useState(true);
  const [consentFor, setConsentFor] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const consentIsCurrent = !authLoading && consentFor === (token || "anonymous");

  useEffect(() => {
    let cancelled = false;
    if (authLoading) {
      setConsentLoading(true);
      setConsentFor(null);
      return () => { cancelled = true; };
    }

    const applyLocalConsent = () => {
      const choice = readPromptChoice();
      setAnalyticsConsent(choice);
      setMarketingConsent(choice);
      try {
        if (choice) { localStorage.setItem(ANALYTICS_KEY, choice); localStorage.setItem(MARKETING_KEY, choice); }
      } catch { /* unavailable storage */ }
    };

    if (!token) {
      applyLocalConsent();
      setConsentFor("anonymous");
      setConsentLoading(false);
    } else {
      setConsentLoading(true);
      try { localStorage.removeItem(ANALYTICS_KEY); localStorage.removeItem(MARKETING_KEY); } catch { /* unavailable storage */ }
      // A signed-in user's server-side consent record is authoritative. Do not
      // mount third-party analytics from a stale localStorage grant while it is
      // being checked.
      fetch(`${API_BASE_URL}/api/compliance/consent`, {
        method: "GET",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
      })
        .then(async (response) => {
          if (!response.ok) throw new Error("Unable to verify consent preferences");
          return response.json();
        })
        .then(async (preferences) => {
          if (cancelled) return;
          const choice = normalizeConsent(localStorage.getItem(PENDING_KEY));
          // Consume a new login choice once, never copy a previous account’s
          // cached preferences to subsequent accounts.
          if (choice && preferences?.analytics === "not_set" && preferences?.marketing === "not_set") {
            const saved = await fetch(`${API_BASE_URL}/api/compliance/consent`, {
              method: "PUT", credentials: "include",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
              body: JSON.stringify({ analytics: choice, marketing: choice }),
            });
            if (!saved.ok) throw new Error("Unable to save consent preferences");
            preferences = await saved.json();
          }
          if (cancelled) return;
          if (choice) localStorage.removeItem(PENDING_KEY);
          const analytics = normalizeConsent(preferences?.analytics);
          const marketing = normalizeConsent(preferences?.marketing);
          if (analytics) localStorage.setItem(ANALYTICS_KEY, analytics);
          else localStorage.removeItem(ANALYTICS_KEY);
          if (marketing) localStorage.setItem(MARKETING_KEY, marketing);
          else localStorage.removeItem(MARKETING_KEY);
          setAnalyticsConsent(analytics);
          setMarketingConsent(marketing);
          setConsentFor(token);
        })
        .catch(() => {
          // Fail closed when the server's current consent cannot be verified.
          if (!cancelled) {
            try { localStorage.removeItem(ANALYTICS_KEY); localStorage.removeItem(MARKETING_KEY); } catch { /* unavailable storage */ }
            setAnalyticsConsent(null);
            setMarketingConsent(null);
            setConsentFor(token);
          }
        })
        .finally(() => {
          if (!cancelled) setConsentLoading(false);
        });
    }

    const sync = () => {
      if (token) { setConsentLoading(true); setRevision((previous) => previous + 1); }
      else applyLocalConsent();
    };
    window.addEventListener("vanta-consent-updated", sync);
    return () => {
      cancelled = true;
      window.removeEventListener("vanta-consent-updated", sync);
    };
  }, [token, authLoading, revision]);

  useEffect(() => {
    if (!consentIsCurrent || consentLoading || marketingConsent !== "granted") return;
    const script = document.createElement("script");
    script.src = "https://app.gomine.social/api/visit/v.js";
    script.async = true;
    script.dataset.vantaMarketingConsent = "true";
    document.head.appendChild(script);
    return () => script.remove();
  }, [consentIsCurrent, consentLoading, marketingConsent]);

  const saveConsent = async (analytics: boolean, marketing: boolean) => {
    if (token) {
      try {
        const response = await fetch(`${API_BASE_URL}/api/compliance/consent`, {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ analytics: analytics ? "granted" : "denied", marketing: marketing ? "granted" : "denied" }),
        });
        if (!response.ok) return;
      } catch {
        return;
      }
    }
    const choice = analytics && marketing ? "granted" : "denied";
    setPromptChoice(choice);
    try {
      localStorage.setItem(PROMPT_KEY, choice);
      localStorage.setItem(PENDING_KEY, choice);
      localStorage.setItem(ANALYTICS_KEY, analytics ? "granted" : "denied");
      localStorage.setItem(MARKETING_KEY, marketing ? "granted" : "denied");
    } catch { /* Storage disabled: preserve the choice for this mounted session. */ }
    setAnalyticsConsent(analytics ? "granted" : "denied");
    setMarketingConsent(marketing ? "granted" : "denied");
    setConsentFor(token || "anonymous");
    window.dispatchEvent(new Event("vanta-consent-updated"));
  };

  return (
    <>
      {consentIsCurrent && !consentLoading && analyticsConsent === "granted" && <Analytics />}
      {consentIsCurrent && !consentLoading && analyticsConsent === "granted" && <SpeedInsights />}
      {pathname === "/login" && !token && promptReady && !authLoading && !promptChoice && (
        <aside
          role="dialog"
          aria-label="Cookie preferences"
          className="fixed bottom-4 left-4 right-4 z-[100] mx-auto max-w-xl rounded-2xl border border-white/15 bg-[#1F2630] p-4 shadow-2xl"
        >
          <p className="text-sm font-semibold text-white">Your privacy matters</p>
          <p className="mt-1 text-xs leading-5 text-gray-300">
            VANTA uses optional analytics and marketing cookies to improve the experience and measure referrals.
            Essential functionality remains enabled. You can change this choice later in Privacy Center.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => saveConsent(true, true)}
              className="flex-1 rounded-lg border border-white/20 px-3 py-2.5 text-xs font-semibold text-white"
            >
              Accept optional cookies
            </button>
            <button
              type="button"
              onClick={() => saveConsent(false, false)}
              className="flex-1 rounded-lg border border-white/20 px-3 py-2.5 text-xs font-semibold text-white"
            >
              Reject optional cookies
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
