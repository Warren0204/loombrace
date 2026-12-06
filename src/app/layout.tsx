import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SiteFooter } from "@/components/marketing/site-footer";
import { SiteHeader } from "@/components/marketing/site-header";
import { getMetadataBaseUrl, getPublicUrls } from "@/lib/config/public-urls";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: getMetadataBaseUrl(),
  title: {
    default: "Loombrace — Unbreakable HR, 201 Compliance & Live Shift Backbone",
    template: "%s | Loombrace",
  },
  description:
    "Off spreadsheets. Onto one unbreakable HR backbone unifying Pre-Board 201 verification, PEME isolation, automatic IT tickets, and live shift & break presence for Philippine SMEs, BPOs, and global teams.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  const publicUrls = getPublicUrls();

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:inline-flex focus:min-h-11 focus:min-w-11 focus:items-center focus:justify-center focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:shadow-lg"
        >
          Skip to main content
        </a>

        <SiteHeader supportUrl={publicUrls.supportUrl} />

        {children}

        <SiteFooter supportUrl={publicUrls.supportUrl} />
      </body>
    </html>
  );
}
