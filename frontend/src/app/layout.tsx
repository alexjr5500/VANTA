import type { Metadata, Viewport } from "next";
import "./globals.css";
import "@/components/celebrations/celebrations.css";
import { CelebrationProvider } from "@/components/celebrations/CelebrationProvider";
import "./vanta-page-polish.css";
import "./auth.css";
import "@/components/landing/landing.css";
import "@/components/profile/v2/creator-hub.css";
import InteractionMotion from "@/components/InteractionMotion";
import AppLayout from "@/components/AppLayout";
import SuspensionActionDialog from "@/components/SuspensionActionDialog";
import { AuthProvider } from "@/context/AuthContext";
import AccountSettingsSync from "@/components/settings/AccountSettingsSync";
import { ThemeProvider } from "@/context/ThemeContext";
import { appearanceBootstrapScript } from "@/lib/appearanceAccent";
import { ToastProvider } from "@/components/ui/Toast";
import { AccessibilityProvider } from "@/context/AccessibilityContext";
import { I18nProvider } from "@/lib/i18n/context";
import { CANONICAL_DOMAIN, SOCIAL_IMAGE_URL } from "@/lib/i18n/seo";
import { ContentCreationProvider } from "@/components/create/ContentCreationContext";
import { cookies } from "next/headers";
import AnalyticsWrapper from "@/components/AnalyticsWrapper";
import AndroidUpdateNotice from "@/components/AndroidUpdateNotice";
import ErrorBoundary from "@/components/ErrorBoundary";
import { NotificationProvider } from "@/context/NotificationContext";
import { ChatUnreadProvider } from "@/context/ChatUnreadContext";
import { CallProvider } from "@/context/CallContext";
import { PushProvider } from "@/context/PushContext";
import NotificationOnboarding from "@/components/notifications/NotificationOnboarding";

export const metadata: Metadata = {
  // Keep the installed iOS web app status-bar region opaque, not translucent.
  appleWebApp: { capable: true, statusBarStyle: "black" },
  metadataBase: new URL('https://vanta.app'),
  title: {
    default: "VANTA | Create. Connect. Live.",
    template: "%s | VANTA",
  },
  description:
    "VANTA is a premium social and creator platform for posts, reels, live rooms, communities, and meaningful connection.",
  keywords: [
    "social streaming",
    "live streaming",
    "creator platform",
    "social discovery",
    "premium social",
    "VANTA",
  ],
  icons: {
    icon: [
      { url: "/branding/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/branding/favicon-64.png", sizes: "64x64", type: "image/png" },
    ],
    apple: [
      { url: "/branding/apple-touch-icon-180.png", sizes: "180x180", type: "image/png" },
    ],
  },
  openGraph: {
    title: "VANTA | Create. Connect. Live.",
    description:
      "Premium social streaming, creator, and discovery platform.",
    type: "website",
    siteName: "VANTA",
    locale: "en_US",
    images: [
      { url: SOCIAL_IMAGE_URL, width: 1200, height: 630, alt: "VANTA — Create. Connect. Live." },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "VANTA | Create. Connect. Live.",
    description: "Premium social and creator platform.",
    images: [SOCIAL_IMAGE_URL],
  },
  alternates: {
    canonical: "https://vanta.app",
    languages: {
      'en': 'https://vanta.app',
      'fr': 'https://vanta.app/fr',
      'es': 'https://vanta.app/es',
      'pt': 'https://vanta.app/pt',
      'ar': 'https://vanta.app/ar',
      'de': 'https://vanta.app/de',
      'it': 'https://vanta.app/it',
      'tr': 'https://vanta.app/tr',
      'ru': 'https://vanta.app/ru',
      'hi': 'https://vanta.app/hi',
      'ur': 'https://vanta.app/ur',
      'bn': 'https://vanta.app/bn',
      'id': 'https://vanta.app/id',
      'vi': 'https://vanta.app/vi',
      'th': 'https://vanta.app/th',
      'zh-Hans': 'https://vanta.app/zh',
      'zh-Hant': 'https://vanta.app/zh-TW',
      'ja': 'https://vanta.app/ja',
      'ko': 'https://vanta.app/ko',
    },
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#02040D",
  // Cover the whole Android screen (including the status-bar cutout) so the
  // Go-Live camera and Live room can draw edge-to-edge behind the system UI.
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Detect language and direction from cookie for SSR
  const cookieStore = await cookies();
  const locale = cookieStore.get('NEXT_LOCALE')?.value || 'en';
  const dir = cookieStore.get('NEXT_DIR')?.value || 'ltr';

  return (
    <html lang={locale} dir={dir} className="dark" suppressHydrationWarning>
      <head>
        {/* Restore the local accent before the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: appearanceBootstrapScript }} />
        {/* DNS prefetch for critical origins */}
        <link rel="dns-prefetch" href="//api.vanta.app" />
        <link rel="dns-prefetch" href="//cdn.vanta.app" />

        {/* JSON-LD Structured Data */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "WebApplication",
              name: "VANTA",
              description: "Premium social and creator platform.",
              url: `${CANONICAL_DOMAIN}/${locale === 'en' ? '' : locale}`,
              inLanguage: locale,
              applicationCategory: "SocialNetworking",
              operatingSystem: "All",
              offers: {
                "@type": "Offer",
                price: "0",
                priceCurrency: "USD",
              },
            }),
          }}
        />
      </head>
      <body className="bg-[var(--background)] text-[var(--foreground)] min-h-dvh flex flex-col antialiased">
        <InteractionMotion />
        <I18nProvider>
          <AccessibilityProvider>
            <ThemeProvider>
              <AuthProvider>
                 <SuspensionActionDialog />
                <AccountSettingsSync />
                <AnalyticsWrapper />
                <AndroidUpdateNotice />
                <PushProvider>
                  <CallProvider>
                  <ToastProvider>
                    <NotificationProvider>
                      <ChatUnreadProvider>
                        <ContentCreationProvider>
                          <div id="main-content" tabIndex={-1}>
                            <ErrorBoundary>
                              <CelebrationProvider><AppLayout>{children}</AppLayout></CelebrationProvider>
                              <NotificationOnboarding />
                            </ErrorBoundary>
                          </div>
                        </ContentCreationProvider>
                      </ChatUnreadProvider>
                    </NotificationProvider>
                  </ToastProvider>
                </CallProvider>
                </PushProvider>
              </AuthProvider>
            </ThemeProvider>
          </AccessibilityProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
