import type { Metadata } from "next";
import "./globals.css";
import { ForgeAuthProvider } from "@/lib/auth-context";

export const metadata: Metadata = {
  title: "FORGE — Autonomous Multi-Agent AI Software Studio",
  description:
    "FORGE generates full web applications with an autonomous team of AI sub-agents. Multi-agent orchestration, live build rooms, and one-click publishing.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark h-full antialiased">
      <body className="relative flex min-h-full flex-col">
        {/* Ambient command-deck background (fixed, behind everything) */}
        <div className="forge-ambient" aria-hidden />
        <ForgeAuthProvider>{children}</ForgeAuthProvider>
      </body>
    </html>
  );
}
