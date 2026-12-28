"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { FlaskConical } from "lucide-react";
import { Sidebar } from "./sidebar";
import { Header } from "./header";
import { DEMO_BANNER_TEXT, isDemoModeEnabled } from "@/lib/data-provenance";
import {
  ReviewAnnouncementsProvider,
  StudentReviewAnnouncementBanner,
} from "@/components/student/review-announcements-provider";

const SKIP_LINK_CLASSES =
  "sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-xl focus:bg-nexo-primary focus:px-4 focus:py-2.5 focus:text-xs focus:font-semibold focus:text-white focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-white";

function SkipToContentLink() {
  return (
    <a href="#main-content" className={SKIP_LINK_CLASSES}>
      Saltar al contenido principal
    </a>
  );
}

function DemoBanner() {
  if (!isDemoModeEnabled()) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full bg-amber-100 border-b border-amber-300 px-4 py-2 text-[11px] sm:text-xs font-semibold text-amber-900 flex items-center justify-center gap-2 text-center"
    >
      <FlaskConical className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
      <span>{DEMO_BANNER_TEXT}</span>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  // 1. Auth routes (login, recovery) must NEVER show sidebar or top header
  const isAuthRoute =
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/recovery" ||
    pathname.startsWith("/recovery/");

  // 2. Focused learning views (microlesson and quiz) take full screen immersion
  const isFocusedMode =
    pathname.startsWith("/learn") || pathname.startsWith("/quiz");

  if (isAuthRoute) {
    return (
      <>
        <SkipToContentLink />
        <main
          id="main-content"
          tabIndex={-1}
          className="min-h-screen bg-nexo-surface text-slate-900 flex flex-col focus:outline-none"
        >
          <DemoBanner />
          {children}
        </main>
      </>
    );
  }

  if (isFocusedMode) {
    return (
      <ReviewAnnouncementsProvider>
        <SkipToContentLink />
        <main
          id="main-content"
          tabIndex={-1}
          className="min-h-screen bg-nexo-surface text-slate-900 flex flex-col focus:outline-none"
        >
          <DemoBanner />
          {children}
        </main>
      </ReviewAnnouncementsProvider>
    );
  }

  return (
    <ReviewAnnouncementsProvider>
      <SkipToContentLink />
      <div className="min-h-screen bg-nexo-surface overflow-x-hidden">
        <Sidebar />
        <div className="lg:pl-64 flex flex-col min-h-screen min-w-0 w-full">
          <Header />
          <DemoBanner />
          <StudentReviewAnnouncementBanner />
          <main
            id="main-content"
            tabIndex={-1}
            className="flex-1 p-4 sm:p-6 md:p-8 lg:p-10 max-w-7xl mx-auto w-full min-w-0 focus:outline-none"
          >
            {children}
          </main>
        </div>
      </div>
    </ReviewAnnouncementsProvider>
  );
}
