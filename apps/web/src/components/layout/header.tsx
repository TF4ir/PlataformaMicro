"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronDown,
  ChevronRight,
  LayoutDashboard,
  LogOut,
  Menu,
  User,
} from "lucide-react";
import { useRole } from "@/lib/role-context";
import { resolveTeacherBreadcrumb } from "@/lib/teacher-flow";
import { resolveStudentBreadcrumb } from "@/lib/student-flow";
import { NexoLogo } from "@/components/brand/nexo-logo";
import { ThemeSwitcherPopover } from "@/components/theme/theme-customizer";

export function Header() {
  const pathname = usePathname();
  const { role, toggleMobileMenu, currentUser, logout } = useRole();
  const effectiveRole = pathname.startsWith("/teacher") ? "teacher" : role;

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    function handleOutsideClick(event: MouseEvent) {
      if (
        menuRef.current &&
        !menuRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [menuOpen]);

  const userName =
    currentUser?.name ||
    (effectiveRole === "student" ? "Estudiante" : "Docente");
  const initials = currentUser?.name
    ? currentUser.name
        .split(" ")
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0])
        .join("")
        .toUpperCase()
    : effectiveRole === "student"
      ? "ES"
      : "DO";

  const homeHref =
    effectiveRole === "student" ? "/dashboard" : "/teacher/dashboard";
  const breadcrumb =
    effectiveRole === "teacher"
      ? resolveTeacherBreadcrumb(pathname)
      : resolveStudentBreadcrumb(pathname);

  return (
    <header className="h-16 border-b border-slate-200/80 nexo-glass-header px-4 sm:px-6 lg:px-8 flex items-center justify-between sticky top-0 z-20 gap-3">
      {/* Mobile Hamburger & Brand */}
      <div className="flex items-center gap-2.5 lg:hidden min-w-0">
        <button
          type="button"
          onClick={toggleMobileMenu}
          className="h-11 w-11 rounded-xl border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors flex-shrink-0"
          aria-label="Abrir menú de navegación"
        >
          <Menu className="h-5 w-5" />
        </button>

        <Link href={homeHref} className="flex items-center gap-2 min-w-0">
          <NexoLogo size="sm" />
          <span className="font-display font-bold text-slate-900 text-base tracking-tight truncate">
            Nexo
          </span>
        </Link>
      </div>

      {/* Desktop Context Subtitle / Trunk-Test Breadcrumb */}
      <div className="hidden lg:flex items-center gap-2 min-w-0">
        <nav
          aria-label="Ubicación actual"
          className="flex items-center gap-1.5 text-xs min-w-0"
        >
          <span className="font-medium text-slate-500 truncate">
            {breadcrumb.group}
          </span>
          <ChevronRight className="h-3.5 w-3.5 text-slate-500 flex-shrink-0" aria-hidden="true" />
          <span className="font-semibold text-slate-900 truncate">
            {breadcrumb.title}
          </span>
        </nav>
      </div>

      {/* User Session & Theme Controls */}
      <div className="flex items-center gap-2 sm:gap-2.5 flex-shrink-0 relative" ref={menuRef}>
        <ThemeSwitcherPopover />

        <span className="hidden sm:inline-flex text-[11px] font-semibold uppercase tracking-wider text-slate-600 bg-slate-100 px-2.5 py-1 rounded-full border border-slate-200">
          {effectiveRole === "student" ? "5.° Secundaria" : "Docente"}
        </span>

        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          aria-label="Menú de usuario y sesión"
          className="flex items-center gap-2 min-h-[44px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 transition-[transform,background-color,border-color] duration-150 ease-nexo-out active:scale-[0.97] touch-manipulation text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-ring"
        >
          <span className="h-7 w-7 rounded-full bg-nexo-sidebar text-nexo-sidebar-accent text-[11px] font-bold flex items-center justify-center flex-shrink-0">
            {initials}
          </span>
          <span className="hidden md:inline text-xs font-semibold text-slate-800 max-w-[140px] truncate">
            {userName}
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 text-slate-600 flex-shrink-0 nexo-chevron ${menuOpen ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>

        {menuOpen && (
          <div
            role="menu"
            className="absolute right-0 top-14 w-64 rounded-2xl border border-slate-200 bg-white shadow-lg nexo-specular-surface p-3 space-y-2 z-50 origin-top-right nexo-popover-enter"
          >
            <div className="px-2 py-1.5 border-b border-slate-100 space-y-0.5">
              <p className="text-xs font-bold text-slate-900 truncate flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-teal-700 flex-shrink-0" />
                <span className="truncate">{userName}</span>
              </p>
              <p className="text-[11px] text-slate-500">
                {effectiveRole === "student" ? "Estudiante · 5.° Secundaria" : "Docente"}
              </p>
              {currentUser?.code && (
                <p className="text-[11px] font-mono text-teal-700">
                  Código: {currentUser.code}
                </p>
              )}
            </div>

            <Link
              href={homeHref}
              onClick={() => setMenuOpen(false)}
              role="menuitem"
              className="flex items-center gap-2 w-full px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors min-h-[40px]"
            >
              <LayoutDashboard className="w-4 h-4 text-slate-500" />
              <span>{effectiveRole === "student" ? "Inicio / Mi plan" : "Dashboard docente"}</span>
            </Link>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                void logout();
              }}
              className="flex items-center gap-2 w-full px-2.5 py-2 rounded-xl text-xs font-semibold text-rose-700 hover:bg-rose-50 transition-colors min-h-[40px]"
            >
              <LogOut className="w-4 h-4" />
              <span>Cerrar sesión</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
