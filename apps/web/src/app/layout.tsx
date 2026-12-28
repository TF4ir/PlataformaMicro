import type { Metadata, Viewport } from "next";
import "./globals.css";
import { RoleProvider } from "@/lib/role-context";
import { ThemeProvider } from "@/lib/theme/theme-context";
import { AppShell } from "@/components/layout/app-shell";

export const metadata: Metadata = {
  title: "Nexo — Plataforma de Microaprendizaje Adaptativo",
  description:
    "Sistema web adaptativo para estudiantes de 5.° de secundaria. Repasos oportunos basados en retención y olvido.",
};

export const viewport: Viewport = {
  themeColor: "#13162B",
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
      className="h-full"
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
