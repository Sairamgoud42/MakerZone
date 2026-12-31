import type { Metadata } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import { Suspense } from "react";
import "./globals.css";

import { QueryProvider } from "@/components/providers/query-provider";
import { PlatformNotice } from "@/components/shared/platform-notice";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "MakerZone",
    template: "%s · MakerZone",
  },
  description:
    "Appointments, customers, billing and reports for salons, clinics and service businesses.",
  // In public/ rather than app/: a business's site names its own favicon
  // instead (src/app/sites/[slug]/layout.tsx), which app/favicon.ico would outrank.
  icons: { icon: "/favicon.ico" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // next-themes sets the theme class on <html> before hydration.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        <ThemeProvider>
          <QueryProvider>
            {/* Maintenance banner (Super Admin → Settings): cached, streams in. */}
            <Suspense fallback={null}>
              <PlatformNotice />
            </Suspense>
            {children}
            <Toaster />
          </QueryProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
