import type { Metadata } from "next";
import "./globals.css";
import "./ui-shell.css";
import "./shell.css";
import "./order-board.css";
import "./feed.css";
import "./review.css";
import "./homes.css";
import "./qc-reconcile.css";
import { LocaleProvider } from "@/lib/i18n/context";
import { dirFor } from "@/lib/i18n";
import { getLocale, getT } from "@/lib/i18n/server";
import { isPrivateBuild, MAIN_SITE } from "@/lib/private-build";

export const metadata: Metadata = {
  title: "Freelance Yard Operations · DEPI Round 5",
  description: "DEPI Round 5 operations and student service-link verification.",
  icons: {
    icon: "/brand/favicon.png",
    shortcut: "/brand/favicon.png",
    apple: "/brand/apple-touch-icon.png",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const privateVersion = isPrivateBuild();
  const t = await getT();
  return (
    <html lang={locale} dir={dirFor(locale)}>
      <head>
        {/* Brand typefaces: Bebas Neue for display, Montserrat for everything
            else. The Arabic interface uses Tajawal (globals.css switches the
            font tokens on <html lang="ar">), with GE SS Two where it is
            installed, because GE SS Two is a licensed font and is not served
            from a public CDN. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font -- this is the root layout of the app router, so the font loads for every page */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Montserrat:wght@400;500;600;700&family=Tajawal:wght@400;500;700&display=swap"
        />
      </head>
      <body className="antialiased">
        {/* The owner's private version runs on the live records: the strip says
            so on every page, so nobody takes it for a sandbox (25 December 2026). */}
        {privateVersion && (
          <div
            role="note"
            style={{ background: "#7a1f1f", color: "#fff", fontSize: 13, padding: "6px 14px", display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}
          >
            <strong>{t("Private version")}</strong>
            <span>{t("Same live records as the main app: every change here is real.")}</span>
            <a href={MAIN_SITE} style={{ color: "#fff", textDecoration: "underline" }}>{t("Go to the main version")}</a>
          </div>
        )}
        <LocaleProvider locale={locale}>{children}</LocaleProvider>
      </body>
    </html>
  );
}
