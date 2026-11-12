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

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
      <body className="flex min-h-screen">
        <Sidebar demo={demo} />
        <main className="min-w-0 flex-1">{children}</main>
      </body>
    </html>
  );
}
