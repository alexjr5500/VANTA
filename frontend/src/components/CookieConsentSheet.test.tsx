import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import CookieConsentSheet from "./CookieConsentSheet";

const wrapper = readFileSync(new URL("./AnalyticsWrapper.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./CookieConsentSheet.module.css", import.meta.url), "utf8");

describe("Cookie consent presentation", () => {
  it("offers both explicit choices with the same visual treatment and no ambiguous acknowledgment", () => {
    const html = renderToStaticMarkup(<CookieConsentSheet onAccept={() => {}} onReject={() => {}} />);
    expect(html).toContain("Your privacy choices");
    expect(html).toContain("Essential features work either way");
    expect(html).toContain("Privacy Center");
    expect(html).toContain('href="/privacy"');
    const buttons = [...html.matchAll(/<button type="button" class="([^"]+)">([^<]+)<\/button>/g)];
    expect(buttons.map(button => button[2])).toEqual(["Accept optional cookies", "Reject optional cookies"]);
    expect(buttons[0][1]).toBe(buttons[1][1]);
    expect(html).not.toContain("Got it");
    expect(html).not.toContain('aria-modal="true"');
  });

  it("retains the existing consent gate, scope and explicit choice handlers", () => {
    expect(wrapper).toContain('(pathname === "/login" || pathname === "/download") && !token && promptReady && !authLoading && !promptChoice');
    expect(wrapper).toContain("onAccept={() => void saveConsent(true, true)}");
    expect(wrapper).toContain("onReject={() => void saveConsent(false, false)}");
    expect(wrapper).toContain('consentIsCurrent && !consentLoading && analyticsConsent === "granted"');
    expect(wrapper).toContain('consentIsCurrent && !consentLoading && marketingConsent === "granted"');
  });

  it("reserves Android safe areas, constrains the sheet to the visible viewport, and keeps focus visible", () => {
    expect(css).toContain("var(--vanta-native-safe-bottom, 0px)");
    expect(css).toContain("var(--vanta-edge-safe-bottom, 0px)");
    expect(css).toContain("bottom: var(--vanta-kb, 0px)");
    expect(css).toContain("var(--vanta-vh, 100dvh)");
    expect(css).toContain("overflow-y: auto");
    expect(css).toContain("min-height: 48px");
    expect(css).toContain(".choice:focus-visible");
    expect(css).toContain(":global(html.light)");
  });
});
