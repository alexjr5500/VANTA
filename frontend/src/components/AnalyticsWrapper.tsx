"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { API_BASE_URL } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import AndroidLaunchTelemetry from "@/components/AndroidLaunchTelemetry";

const ANALYTICS_KEY = "vanta_cookie_analytics_consent";
const MARKETING_KEY = "vanta_cookie_marketing_consent";

// Device-level prompt choice is independent of the authenticated consent cache.
// Never erase it because a restricted account or a network outage cannot load consent.
const PROMPT_KEY = "vanta_cookie_prompt_choice";
const PENDING_KEY = "vanta_cookie_pending_login_choice";
const DEVICE_ANALYTICS_KEY = "vanta_cookie_device_analytics";
const DEVICE_MARKETING_KEY = "vanta_cookie_device_marketing";
const PENDING_OWNER_KEY = "vanta_cookie_pending_login_owner";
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
    // Preserve the individual legacy choices (especially explicit denials).
    localStorage.setItem(DEVICE_ANALYTICS_KEY, a ?? "denied");
    localStorage.setItem(DEVICE_MARKETING_KEY, m ?? "denied");
    return choice;
  } catch { return null; }
}

export default function AnalyticsWrapper() {
  const { token, user, isLoading: authLoading } = useAuth();
  const accountId = user?.id;
  const pathname = usePathname();
  // Auth URLs can carry a private invitation continuation. Never intentionally
  // send these routes to optional analytics or marketing providers.
  const sensitiveRoute = ['/login', '/register', '/forgot-password', '/reset-password', '/account-deletion', '/privacy-center', '/unsubscribe'].includes(pathname) || pathname.startsWith('/account/') || pathname.startsWith('/settings/') || pathname.startsWith('/communities/');
  const [promptChoice, setPromptChoice] = useState<Choice | null>(null);
  const [promptReady, setPromptReady] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  useEffect(() => {
    const open = () => setPreferencesOpen(true);
    window.addEventListener("vanta-cookie-preferences-open", open);
    return () => window.removeEventListener("vanta-cookie-preferences-open", open);
  }, []);
  const publicConsentRoute = ["/", "/login", "/register", "/download", "/terms", "/privacy", "/cookie-policy", "/refund-policy", "/community-guidelines", "/forgot-password"].includes(pathname);
  useEffect(() => {
    const read = () => { const saved = readPromptChoice(); setPromptChoice(previous => saved ?? previous); setPromptReady(true); };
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
  // Scripts may outlive their React component. Check current permission at the
  // SDK dispatch boundary as well as conditionally mounting the component.
  const dispatchAllowed = useRef(false);
  dispatchAllowed.current = !sensitiveRoute && consentIsCurrent && !consentLoading && analyticsConsent === "granted";
  function beforeSend<T extends { url: string }>(event: T): T | null {
    try {
      if (!dispatchAllowed.current || localStorage.getItem(ANALYTICS_KEY) !== "granted") return null;
      const url = new URL(event.url, window.location.origin);
      if (url.origin !== window.location.origin || ["/login", "/register", "/forgot-password", "/reset-password", "/unsubscribe", "/privacy-center", "/account-deletion"].includes(url.pathname) || /^\\/(account|settings|communities|admin)(\\/|$)/.test(url.pathname)) return null;
      url.search = ""; url.hash = "";
      return { ...event, url: url.href };
    } catch { return null; }
  }

  useEffect(() => {
    let cancelled = false;
    if (authLoading) {
      setConsentLoading(true);
      setConsentFor(null);
      return () => { cancelled = true; };
    }

    const applyLocalConsent = () => {
      const choice = readPromptChoice();
      let a = choice;
      let m = choice;
      try {
        a = normalizeConsent(localStorage.getItem(DEVICE_ANALYTICS_KEY)) ?? choice;
        m = normalizeConsent(localStorage.getItem(DEVICE_MARKETING_KEY)) ?? choice;
        if (a) localStorage.setItem(ANALYTICS_KEY, a); else localStorage.removeItem(ANALYTICS_KEY);
        if (m) localStorage.setItem(MARKETING_KEY, m); else localStorage.removeItem(MARKETING_KEY);
      } catch { /* unavailable storage */ }
      setAnalyticsConsent(a);
      setMarketingConsent(m);
    };

    if (!token) {
      applyLocalConsent();
      setConsentFor("anonymous");
      setConsentLoading(false);
    } else {
      setConsentLoading(true);
      // Bind the unconsumed choice to the first authenticated account, even if
      // its server consent request fails. Do not carry it to another account.
      try {
        if (accountId && normalizeConsent(localStorage.getItem(PENDING_KEY)) && !localStorage.getItem(PENDING_OWNER_KEY)) {
          localStorage.setItem(PENDING_OWNER_KEY, accountId);
        }
      } catch { /* unavailable storage */ }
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
          const choice = accountId && localStorage.getItem(PENDING_OWNER_KEY) === accountId
            ? normalizeConsent(localStorage.getItem(PENDING_KEY)) : null;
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
          if (choice) { localStorage.removeItem(PENDING_KEY); localStorage.removeItem(PENDING_OWNER_KEY); }
          // An explicit device rejection must not be overridden by an account
          // grant from another device. Privacy Center can change either category.
          const analytics = normalizeConsent(localStorage.getItem(DEVICE_ANALYTICS_KEY)) === "denied"
            ? "denied" : normalizeConsent(preferences?.analytics);
          const marketing = normalizeConsent(localStorage.getItem(DEVICE_MARKETING_KEY)) === "denied"
            ? "denied" : normalizeConsent(preferences?.marketing);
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
    // Only device preference changes trigger cross-tab revalidation. The
    // authenticated cache keys also change during fetches; listening to them
    // would cause a cross-tab request loop.
    const syncDevice = (event: StorageEvent) => {
      if (event.key === null || event.key === PROMPT_KEY ||
          event.key === DEVICE_ANALYTICS_KEY || event.key === DEVICE_MARKETING_KEY) sync();
    };
    window.addEventListener("vanta-consent-updated", sync);
    window.addEventListener("storage", syncDevice);
    return () => {
      cancelled = true;
      window.removeEventListener("vanta-consent-updated", sync);
      window.removeEventListener("storage", syncDevice);
    };
  }, [token, accountId, authLoading, revision]);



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
    setPreferencesOpen(false);
    try {
      localStorage.setItem(PROMPT_KEY, choice);
      localStorage.setItem(PENDING_KEY, choice);
      localStorage.removeItem(PENDING_OWNER_KEY);
      localStorage.setItem(DEVICE_ANALYTICS_KEY, choice);
      localStorage.setItem(DEVICE_MARKETING_KEY, choice);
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
      {pathname === "/download" && !token && consentIsCurrent && !consentLoading && marketingConsent === "granted" && analyticsConsent === "granted" && (
        <iframe title="GoMine visit measurement" sandbox="allow-scripts" hidden src="/gomine-visit.html" referrerPolicy="origin" />
      )}
      <AndroidLaunchTelemetry consent={!sensitiveRoute && consentIsCurrent && !consentLoading && analyticsConsent === "granted"} token={token} />
      {!sensitiveRoute && consentIsCurrent && !consentLoading && analyticsConsent === "granted" && <Analytics beforeSend={beforeSend} />}
      {!sensitiveRoute && consentIsCurrent && !consentLoading && analyticsConsent === "granted" && <SpeedInsights beforeSend={beforeSend} />}
      {publicConsentRoute && !token && promptReady && !authLoading && (preferencesOpen || !promptChoice) && (
        <aside
          role="dialog"
          aria-label="Cookie preferences"
          className="fixed bottom-4 left-4 right-4 z-[100] mx-auto max-w-xl rounded-2xl border border-white/15 bg-[#1F2630] p-4 shadow-2xl"
        >
          <p className="text-sm font-semibold text-white">Your privacy matters</p>
          <p className="mt-1 text-xs leading-5 text-gray-300">
            VANTA uses optional analytics and marketing cookies to improve the experience and measure referrals.
            Essential functionality remains enabled. You can change your choice later through the{" "}
            <Link href="/cookie-policy" className="font-semibold text-white underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">Cookie Policy</Link>.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => saveConsent(true, true)}
              className="flex-1 rounded-lg border border-white/20 px-3 py-2.5 text-xs font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              Accept optional cookies
            </button>
            <button
              type="button"
              onClick={() => saveConsent(false, false)}
              className="flex-1 rounded-lg border border-white/20 px-3 py-2.5 text-xs font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              Reject optional cookies
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
