import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Sidebar } from "@/components/Sidebar";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Evalbench",
  description: "Compare frontier and open-weight models on your own test suites.",
};

const demo = process.env.NEXT_PUBLIC_DEMO_MODE === "true";
/** The public repository, for the demo banner. */
const repo = process.env.NEXT_PUBLIC_REPO_URL?.trim() || null;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
      <body className="flex min-h-screen">
        <Sidebar demo={demo} />
        <main className="min-w-0 flex-1">
          {demo && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-accent/30 bg-accent-soft px-4 py-2 text-xs text-accent-strong md:px-8">
              <span className="font-semibold">Read-only demo.</span>
              <span className="text-muted">Results are snapshots; nothing runs or saves here. Run Evalbench on your machine with your own API keys to test models on your own suites.</span>
              {repo && (
                <a href={repo} className="ml-auto font-medium underline-offset-2 hover:underline">
                  Get it on GitHub
                </a>
              )}
            </div>
          )}
          {children}
        </main>
      </body>
    </html>
  );
}
