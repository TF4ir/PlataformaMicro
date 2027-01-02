import type { Metadata, Viewport } from "next";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { RoleProvider } from "@/lib/role-context";
import { ThemeProvider } from "@/lib/theme/theme-context";
import { AppShell } from "@/components/layout/app-shell";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  variable: "--font-display",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Nexo — Plataforma de Microaprendizaje Adaptativo",
  description:
    "Sistema web adaptativo para estudiantes de 5.° de secundaria. Repasos oportunos basados en retención y olvido.",
};

export const viewport: Viewport = {
  themeColor: "#13162B",
  colorScheme: "light dark",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="es"
      data-nexo-theme="sinapsis"
      className={`h-full ${inter.variable} ${plusJakartaSans.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Synchronous static script (CSP 'self', no inline HTML injection) prevents theme FOUC */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts */}
        <script src="/nexo-theme-init.js" />
      </head>
      <body className="min-h-screen bg-nexo-surface font-sans antialiased text-slate-900">
        <ThemeProvider>
          <RoleProvider>
            <AppShell>{children}</AppShell>
          </RoleProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
