"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Home,
  BookOpen,
  BarChart2,
  Layers,
  Sparkles,
  Users,
  FileQuestion,
  FileText,
  TrendingUp,
  LogOut,
  X,
  ShieldCheck,
  ClipboardCheck,
} from "lucide-react";
import { useRole } from "@/lib/role-context";
import { useStudentReviewAnnouncements } from "@/components/student/review-announcements-provider";
import { NexoLogo } from "@/components/brand/nexo-logo";
import { cn } from "@/lib/utils";

export function Sidebar() {
  const pathname = usePathname();
  const { role, isMobileMenuOpen, setIsMobileMenuOpen, logout, currentUser } =
    useRole();
  const { activeCount, isControlGroup } = useStudentReviewAnnouncements();

  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsMobileMenuOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isMobileMenuOpen, setIsMobileMenuOpen]);

  const studentNavItems = [
    { label: "Inicio / Mi plan", href: "/dashboard", icon: Home, group: "MI APRENDIZAJE", indexLabel: "01" },
    { label: "Mis cursos", href: "/courses", icon: BookOpen, group: "MI APRENDIZAJE", indexLabel: "02" },
    ...(!isControlGroup
      ? [{ label: "Mis repasos", href: "/recommendations", icon: Sparkles, group: "MI APRENDIZAJE", indexLabel: "03" }]
      : []),
    {
      label: "Mi progreso",
      href: "/progress",
      icon: BarChart2,
      group: "MI APRENDIZAJE",
      indexLabel: isControlGroup ? "03" : "04",
    },
    { label: "Estados del sistema", href: "/system-status", icon: Layers, group: "SOPORTE" },
  ];

  const teacherNavItems = [
    { label: "Inicio", href: "/teacher/dashboard", icon: Home, group: "RESUMEN" },
    { label: "1. Cursos", href: "/teacher/courses", icon: BookOpen, group: "DISEÑO DE CLASE", indexLabel: "01" },
    { label: "2. Microcontenidos", href: "/teacher/microcontents", icon: FileText, group: "DISEÑO DE CLASE", indexLabel: "02" },
    { label: "3. Preguntas", href: "/teacher/questions", icon: FileQuestion, group: "DISEÑO DE CLASE", indexLabel: "03" },
    { label: "4. Cuestionarios", href: "/teacher/activities", icon: ClipboardCheck, group: "DISEÑO DE CLASE", indexLabel: "04" },
    { label: "Estudiantes", href: "/teacher/students", icon: Users, group: "SEGUIMIENTO" },
    { label: "Reportes", href: "/teacher/reports", icon: TrendingUp, group: "SEGUIMIENTO" },
    { label: "Estados del sistema", href: "/system-status", icon: Layers, group: "UTILIDAD" },
  ];

  const isTeacherPath = pathname.startsWith("/teacher");
  const effectiveRole = isTeacherPath ? "teacher" : role;
  const navItems = effectiveRole === "student" ? studentNavItems : teacherNavItems;

  const currentName =
    currentUser?.name ||
    (effectiveRole === "student" ? "Estudiante" : "Docente");
  const currentInitials = currentUser?.name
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
  const currentDetail =
    effectiveRole === "student" ? "5.° Secundaria" : "Docente";
  const currentCode = currentUser?.code || "Sin código";

  return (
    <>
      {/* Mobile Drawer Overlay Backdrop */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 bg-slate-950/70 z-40 lg:hidden backdrop-blur-[2px] nexo-backdrop-enter"
          onClick={() => setIsMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar Container */}
      <aside
        aria-label="Menú lateral"
        className={cn(
          "bg-nexo-sidebar text-white flex flex-col justify-between border-r border-nexo-sidebar-border z-40",
          "fixed top-0 bottom-0 left-0 h-full overflow-y-auto overscroll-contain transition-transform duration-300 ease-nexo-drawer",
          "[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-nexo-primary [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-track]:bg-transparent",
          "w-72 max-w-[85vw]",
          isMobileMenuOpen ? "translate-x-0 shadow-2xl z-50" : "-translate-x-full",
          "lg:w-64 lg:translate-x-0"
        )}
      >
        {/* Top Brand & Navigation */}
        <div>
          {/* Brand Header */}
          <div className="p-5 sm:p-6 flex items-center justify-between border-b border-nexo-sidebar-border/80">
            <div className="flex items-center gap-3">
              <NexoLogo size="md" />
              <div>
                <p className="font-display text-xl font-bold tracking-tight text-white leading-none">
                  Nexo
                </p>
                <p className="text-[11px] text-nexo-sidebar-accent mt-1">
                  Aprende a tu ritmo
                </p>
              </div>
            </div>

            {/* Mobile Close Button */}
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(false)}
              className="lg:hidden p-2 text-slate-300 hover:text-white rounded-lg hover:bg-nexo-sidebar-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-sidebar-accent"
              aria-label="Cerrar menú"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* Role Status Tag */}
          <div className="px-5 pt-4 pb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-nexo-sidebar-accent">
              {effectiveRole === "student" ? "MI APRENDIZAJE" : "GESTIÓN DOCENTE"}
            </span>
            <span
              className={cn(
                "text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider",
                effectiveRole === "student"
                  ? "bg-nexo-sidebar-deep text-nexo-sidebar-accent border border-nexo-sidebar-border"
                  : "bg-amber-950/80 text-amber-300 border border-amber-800/80"
              )}
            >
              {effectiveRole === "student" ? "Alumno" : "Docente"}
            </span>
          </div>

          {/* Navigation Items */}
          <nav aria-label="Navegación principal" className="px-3 py-2 space-y-1">
            {navItems.map((item, idx) => {
              const Icon = item.icon;
              const isActive =
                pathname === item.href ||
                (item.href !== "/dashboard" &&
                  item.href !== "/teacher/dashboard" &&
                  pathname.startsWith(item.href + "/"));
              const itemGroup =
                "group" in item ? (item.group as string) : null;
              const prevGroup =
                idx > 0 && "group" in navItems[idx - 1]
                  ? ((navItems[idx - 1] as { group?: string }).group ?? null)
                  : null;
              const showGroupHeader =
                itemGroup &&
                itemGroup !== prevGroup &&
                itemGroup !== "RESUMEN" &&
                itemGroup !== "MI APRENDIZAJE";
              const isUtilityGroup =
                itemGroup === "UTILIDAD" || itemGroup === "SOPORTE";

              return (
                <React.Fragment key={item.label}>
                  {showGroupHeader && (
                    <div
                      className={cn(
                        "px-3.5 pt-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-nexo-sidebar-accent/80",
                        isUtilityGroup && "mt-2 border-t border-nexo-sidebar-border/80 pt-3"
                      )}
                    >
                      {itemGroup === "UTILIDAD"
                        ? "Sistema"
                        : itemGroup === "SOPORTE"
                          ? "Soporte"
                          : itemGroup}
                    </div>
                  )}
                  <Link
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => setIsMobileMenuOpen(false)}
                    className={cn(
                      "relative flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-[background-color,color,transform] duration-150 ease-nexo-out active:scale-[0.98] touch-manipulation min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-sidebar-accent focus-visible:ring-offset-2 focus-visible:ring-offset-nexo-sidebar",
                      isActive
                        ? "bg-nexo-primary text-white shadow-inner font-semibold"
                        : isUtilityGroup
                          ? "text-slate-300 hover:bg-nexo-sidebar-hover/80 hover:text-white text-xs"
                          : "text-slate-200 hover:bg-nexo-sidebar-hover/80 hover:text-white"
                    )}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-nexo-spark"
                      />
                    )}
                    <Icon
                      aria-hidden="true"
                      className={cn(
                        "h-5 w-5 flex-shrink-0",
                        isUtilityGroup && "h-4 w-4",
                        isActive ? "text-white" : "text-slate-300"
                      )}
                    />
                    <span className="flex-1 truncate">
                      {effectiveRole === "teacher" && "indexLabel" in item && item.indexLabel
                        ? item.label.replace(/^\d+\.\s*/, "")
                        : item.label}
                    </span>
                    {effectiveRole === "student" &&
                    item.href === "/recommendations" &&
                    activeCount > 0 ? (
                      <span
                        aria-label={`${activeCount} repasos activos`}
                        className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-bold tabular-nums bg-nexo-spark text-slate-950 shadow-2xs"
                      >
                        {activeCount > 99 ? "99+" : activeCount}
                      </span>
                    ) : "indexLabel" in item && item.indexLabel ? (
                      <span
                        aria-hidden="true"
                        className={cn(
                          "ml-auto text-[11px] font-medium tabular-nums tracking-tight",
                          isActive ? "text-white/85" : "text-slate-300/80"
                        )}
                      >
                        {item.indexLabel}
                      </span>
                    ) : null}
                  </Link>
                </React.Fragment>
              );
            })}
          </nav>
        </div>

        {/* Bottom Profile & Logout Area */}
        <div className="p-4 space-y-3 border-t border-nexo-sidebar-border/80 bg-nexo-sidebar-deep/60">
          {/* Profile Card */}
          <div className="flex items-center gap-3 p-2 rounded-xl bg-nexo-sidebar-deep border border-nexo-sidebar-border">
            <div
              className={cn(
                "h-10 w-10 rounded-full font-bold text-xs flex items-center justify-center flex-shrink-0 shadow-xs",
                effectiveRole === "student"
                  ? "bg-nexo-sidebar-accent text-nexo-sidebar"
                  : "bg-[#f59e0b] text-amber-950"
              )}
            >
              {currentInitials}
            </div>
            <div className="truncate flex-1 min-w-0">
              <p className="text-xs font-semibold text-white truncate">
                {currentName}
              </p>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                <span className="truncate">{currentDetail}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[10px] text-nexo-sidebar-accent">
                  {currentCode}
                </span>
              </div>
            </div>
          </div>

          {/* Secure Institutional Badge */}
          <div className="flex items-center justify-between px-1 text-[10px] text-nexo-sidebar-accent">
            <span className="flex items-center gap-1">
              <ShieldCheck className="h-3 w-3 text-nexo-sidebar-accent" aria-hidden="true" /> Sesión institucional
            </span>
            <span>5.° Secundaria</span>
          </div>

          {/* Explicit Logout Button */}
          <button
            type="button"
            onClick={() => {
              setIsMobileMenuOpen(false);
              logout();
            }}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-semibold text-rose-200 bg-rose-950/40 border border-rose-900/50 hover:bg-rose-900/50 hover:text-white transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
            title="Cerrar sesión"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </aside>
    </>
  );
}
