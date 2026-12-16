import type { Metadata } from "next";
import { Inter, Barlow, Geist_Mono } from "next/font/google";
import { AuthProvider } from "@/lib/auth";
import { ToastProvider } from "@/components/ui/Toast";
import "./globals.css";
import { connection } from 'next/server';

/* Inter carries the page: body text, and headings at 700.
   It is a variable font, so every weight between comes in one file. */
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

/* Barlow sets the lower headings and the small uppercase labels apart from
   the text around them. It is not variable, so the weights that are used
   have to be named - asking for more than these would download more files
   than the design needs. */
const barlow = Barlow({
  variable: "--font-barlow",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  display: "swap",
});

/* Still Geist for anything that has to line up in a column: IP addresses,
   setting keys, the raw JSON on the audit screens. */
const geistMono = Geist_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "FSP Member Hub", template: "%s | FSP Member Hub" },
  description:
    "Official Member Hub Dashboard for the Facilitator Support Program. Access your membership details, tasks, live events, community, and support.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // CSP nonces are generated per request and cannot be baked into static HTML.
  await connection();
  return (
    <html
      lang="en"
      className={`${inter.variable} ${barlow.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[var(--background)] text-[var(--foreground)] selection:bg-[var(--brand-navy)] selection:text-white">
        <AuthProvider>
          <ToastProvider>{children}</ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
