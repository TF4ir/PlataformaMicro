"use client";

import React, { useState, useEffect, useRef, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Sparkles,
  Lock,
  Mail,
  Eye,
  EyeOff,
  ChevronRight,
  ShieldCheck,
  AlertCircle,
  HelpCircle,
  BookOpen,
  Users,
  Check,
  LogIn,
  ArrowRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useRole } from "@/lib/role-context";
import { normalizeRole, portalRoleFor } from "@/lib/auth/authorization";
import { UserRole } from "@/types/ui";
import { cn } from "@/lib/utils";
import { SolarSystemOrbit } from "@/components/auth/solar-system-orbit";
import { NexoLogo } from "@/components/brand/nexo-logo";

function LoginFormContent() {
  const searchParams = useSearchParams();
  const redirectParam = searchParams.get("redirect") || undefined;
  const { login } = useRole();

  const isDemoAllowed =
    process.env.NODE_ENV !== "production" &&
    process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH === "true";

  // Active role portal selection
  const [selectedRole, setSelectedRole] = useState<UserRole>("student");
  const [mobileTab, setMobileTab] = useState<"login" | "about">("login");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!helpOpen) return;
    function handleOutside(event: MouseEvent) {
      if (helpRef.current && !helpRef.current.contains(event.target as Node)) {
        setHelpOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setHelpOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [helpOpen]);

  // If redirect query was pointing to /teacher, set default tab to teacher
  useEffect(() => {
    if (redirectParam?.startsWith("/teacher")) {
      setSelectedRole("teacher");
    }
  }, [redirectParam]);

  const handleRoleTabChange = (role: UserRole) => {
    setSelectedRole(role);
    setErrorMessage(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setErrorMessage(null);

    const cleanIdentifier = identifier.trim().toLowerCase();

    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();

      const emailToUse = cleanIdentifier.includes("@")
        ? cleanIdentifier
        : `${cleanIdentifier}@nexo.edu.pe`;

      const { data: authData, error: authError } =
        await supabase.auth.signInWithPassword({
          email: emailToUse,
          password: password,
        });

      if (authError) {
        setErrorMessage(
          authError.message === "Invalid login credentials"
            ? "Credenciales incorrectas. Verifica tu correo institucional y contraseña."
            : `Error de inicio de sesión: ${authError.message}`
        );
        setIsLoading(false);
        return;
      }

      // Supabase authenticated successfully. The role MUST come from the
      // authoritative profiles table, never from client metadata/cookies.
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("id, full_name, role, student_code")
        .eq("id", authData.user.id)
        .maybeSingle();

      const verifiedRole = normalizeRole(profile?.role);
      const userRole = portalRoleFor(verifiedRole);

      if (profileError || !profile || !verifiedRole || !userRole) {
        await supabase.auth.signOut();
        setErrorMessage(
          "Tu cuenta no tiene un perfil institucional habilitado. Contacta a coordinación para regularizar tu acceso."
        );
        setIsLoading(false);
        return;
      }

      // Privilege check: ensure user logged into the matching portal
      if (userRole !== selectedRole) {
        await supabase.auth.signOut();
        setErrorMessage(
          `Acceso denegado: Tu perfil institucional está registrado como ${
            userRole === "teacher" ? "Docente" : "Estudiante"
          }. Por favor, selecciona la opción '${
            userRole === "teacher" ? "Docente" : "Estudiante"
          }'.`
        );
        setIsLoading(false);
        return;
      }

      login(
        {
          id: profile.id,
          name: profile.full_name || "Usuario Nexo",
          email: authData.user.email || "",
          role: userRole,
          code: profile.student_code || undefined,
        },
        redirectParam
      );
    } catch (err: any) {
      setErrorMessage(
        err?.message || "Ocurrió un error inesperado al conectar con el servidor."
      );
    } finally {
      setIsLoading(false);
    }
  };

  // Quick Demo Access helper
  const fillCredentials = (type: UserRole) => {
    setSelectedRole(type);
    setErrorMessage(null);
    if (type === "student") {
      setIdentifier("lucia.mendoza@nexo.edu.pe");
      setPassword("Nexo2026!");
    } else {
      setIdentifier("ana.garcia@nexo.edu.pe");
      setPassword("Nexo2026!");
    }
  };

  return (
    <div className="min-h-screen flex flex-col lg:grid lg:grid-cols-12 bg-white relative">
      {/* MOBILE TOP BAR & SEGMENT CONTROL (< lg) */}
      <header className="lg:hidden w-full bg-nexo-sidebar text-white px-4 pt-3.5 pb-2.5 border-b border-nexo-sidebar-border sticky top-0 z-50 shadow-md">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2.5">
            <NexoLogo size="sm" />
            <div>
              <span className="font-display text-sm font-bold tracking-tight text-white block leading-none">
                Nexo
              </span>
              <span className="text-[10px] text-nexo-sidebar-accent/90 block mt-0.5">
                Aprende a tu ritmo
              </span>
            </div>
          </div>
          <span className="text-[10px] uppercase font-bold tracking-wider px-2.5 py-0.5 rounded-full bg-nexo-sidebar-hover text-nexo-sidebar-accent border border-nexo-sidebar-accent/30">
            5° Secundaria
          </span>
        </div>

        {/* Mobile 2-Segment Control (Iniciar Sesión / Conoce Nexo) */}
        <div className="grid grid-cols-2 p-1 bg-nexo-sidebar-hover/90 rounded-xl border border-nexo-sidebar-accent/20">
          <button
            type="button"
            onClick={() => setMobileTab("login")}
            className={cn(
              "py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5",
              mobileTab === "login"
                ? "bg-nexo-primary text-white shadow-sm font-bold"
                : "text-slate-200/80 hover:text-white"
            )}
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Iniciar Sesión</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("about")}
            className={cn(
              "py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5",
              mobileTab === "about"
                ? "bg-nexo-primary text-white shadow-sm font-bold"
                : "text-slate-200/80 hover:text-white"
            )}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Conoce Nexo</span>
          </button>
        </div>
      </header>

      {/* LEFT PANEL: Branding, Value Proposition & Solar System Animation (6 cols on lg) */}
      <div
        className={cn(
          "lg:col-span-6 xl:col-span-6 text-white p-6 sm:p-10 lg:p-14 flex-col justify-between relative overflow-hidden min-h-[560px] lg:min-h-screen",
          mobileTab === "about" ? "flex" : "hidden lg:flex"
        )}
        style={{
          background:
            "radial-gradient(circle at 75% 48%, rgb(var(--nexo-primary-rgb) / 0.35), transparent 34%), linear-gradient(145deg, rgb(var(--nexo-sidebar-rgb)) 0%, rgb(var(--nexo-sidebar-hover-rgb)) 68%, rgb(var(--nexo-primary-rgb)) 100%)",
        }}
      >
        {/* Subtle engineering coordinate grid overlay */}
        <div
          className="absolute inset-0 pointer-events-none opacity-20"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgb(var(--nexo-sidebar-accent-rgb) / 0.30) 1px, transparent 1px), linear-gradient(to bottom, rgb(var(--nexo-sidebar-accent-rgb) / 0.30) 1px, transparent 1px)",
            backgroundSize: "44px 44px",
          }}
        />

        {/* Desktop Brand Header */}
        <div className="hidden lg:flex items-center gap-3 relative z-20">
          <NexoLogo size="md" />
          <div>
            <h1 className="font-display text-xl font-bold tracking-tight text-white leading-none">
              Nexo
            </h1>
            <p className="text-[11px] text-nexo-sidebar-accent/90 mt-1">
              Aprende a tu ritmo
            </p>
          </div>
        </div>

        {/* Central Solar System Orbital Graphic */}
        <div className="relative my-6 lg:my-0 lg:absolute lg:right-[-140px] sm:right-[-120px] xl:right-[-120px] lg:top-[64%] lg:-translate-y-1/2 z-10 opacity-90 lg:opacity-100 pointer-events-none flex justify-center scale-[0.80] sm:scale-95 lg:scale-105 xl:scale-110">
          <SolarSystemOrbit />
        </div>

        {/* Core Value Headline */}
        <div className="mt-2 mb-auto sm:mt-6 lg:mt-10 relative z-30 max-w-xl space-y-5">
          {/* Tag Pill */}
          <div className="inline-flex items-center gap-2 rounded-full bg-nexo-sidebar/90 px-3.5 py-1.5 text-xs font-semibold tracking-wider text-nexo-sidebar-accent border border-nexo-sidebar-accent/40 backdrop-blur-md shadow-sm">
            <span className="h-2 w-2 rounded-full bg-nexo-spark flex-shrink-0" aria-hidden="true" />
            <span>APRENDIZAJE QUE SE ADAPTA</span>
          </div>

          {/* Unbreakable 3-Line Title */}
          <h2 className="font-display text-2xl sm:text-3xl md:text-4xl lg:text-[40px] xl:text-[46px] 2xl:text-[52px] font-bold tracking-tight text-white leading-[1.12]">
            <span className="whitespace-nowrap">Lo importante no es</span> <br />
            <span className="whitespace-nowrap">estudiar más.</span> <br />
            <span className="whitespace-nowrap text-nexo-sidebar-accent">
              Es recordar mejor.
            </span>
          </h2>

          {/* Subheading */}
          <p className="text-sm sm:text-base lg:text-[17px] leading-relaxed text-slate-200/90 max-w-lg pt-1 font-normal">
            Sesiones breves, recomendaciones oportunas y progreso claro para
            convertir cada repaso en aprendizaje duradero.
          </p>
        </div>

        {/* Bottom Social Proof / Community Evidence */}
        <div className="flex items-center gap-3 pt-6 relative z-20 border-t border-nexo-sidebar-border/80">
          <div className="flex -space-x-2 flex-shrink-0">
            <div className="h-7 w-7 flex-shrink-0 rounded-full bg-[#f59e0b] text-amber-950 font-bold text-[10px] flex items-center justify-center ring-2 ring-nexo-sidebar">
              LM
            </div>
            <div className="h-7 w-7 flex-shrink-0 rounded-full bg-nexo-sidebar-accent text-nexo-sidebar font-bold text-[10px] flex items-center justify-center ring-2 ring-nexo-sidebar">
              DS
            </div>
            <div className="h-7 w-7 flex-shrink-0 rounded-full bg-nexo-spark text-slate-950 font-bold text-[10px] flex items-center justify-center ring-2 ring-nexo-sidebar">
              AG
            </div>
          </div>
          <div>
            <p className="text-xs font-semibold text-white">
              Una experiencia para toda la comunidad
            </p>
            <p className="text-[11px] text-slate-300/80">
              Estudiantes y docentes avanzan con la misma evidencia.
            </p>
          </div>
        </div>

        {/* Mobile Action to Switch to Login Form */}
        <div className="lg:hidden pt-5 pb-2 relative z-30">
          <Button
            type="button"
            onClick={() => setMobileTab("login")}
            className="w-full bg-nexo-sidebar-accent hover:brightness-110 text-nexo-sidebar font-bold rounded-xl h-12 shadow-lg gap-2 text-sm"
          >
            <span>Ir a Iniciar Sesión</span>
            <ArrowRight className="w-4 h-4 stroke-[2.5]" />
          </Button>
        </div>
      </div>

      {/* RIGHT PANEL: Login Form (6 cols on lg) */}
      <div
        className={cn(
          "lg:col-span-6 xl:col-span-6 flex flex-col justify-center items-center p-6 sm:p-10 lg:p-16 bg-nexo-surface relative min-h-[calc(100vh-120px)] lg:min-h-screen pb-20 lg:pb-16",
          mobileTab === "login" ? "flex" : "hidden lg:flex"
        )}
      >
        <div className="w-full max-w-md space-y-6 sm:space-y-7">
          {/* Form Header */}
          <div className="space-y-1.5">
            <p className="text-xs font-bold uppercase tracking-wider text-nexo-primary">
              TE DAMOS LA BIENVENIDA
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
              Ingresa a tu espacio
            </h2>
            <p className="text-xs sm:text-sm text-slate-500">
              Elige tu perfil para continuar con tu experiencia.
            </p>
          </div>

          {/* Role Selector Buttons: Estudiante vs Docente */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3" role="group" aria-label="Selecciona tu perfil">
            {/* Estudiante Button */}
            <button
              type="button"
              aria-pressed={selectedRole === "student"}
              onClick={() => handleRoleTabChange("student")}
              className={cn(
                "w-full text-left p-3 sm:p-3.5 rounded-xl border-2 transition-[border-color,background-color,box-shadow,transform] duration-150 ease-nexo-out active:scale-[0.98] touch-manipulation flex items-center justify-between gap-2 min-h-[64px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-ring focus-visible:ring-offset-2",
                selectedRole === "student"
                  ? "border-nexo-primary bg-brand-50/70 shadow-xs"
                  : "border-slate-200/90 bg-white hover:border-slate-300"
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div
                  className={cn(
                    "hidden sm:flex h-9 w-9 rounded-lg items-center justify-center flex-shrink-0 transition-colors",
                    selectedRole === "student"
                      ? "bg-teal-100/80 text-nexo-primary"
                      : "bg-slate-100 text-slate-500"
                  )}
                >
                  <BookOpen className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <span className="block text-xs sm:text-sm font-bold text-slate-900 leading-tight">
                    Estudiante
                  </span>
                  <span className="block text-[11px] text-slate-500 leading-tight mt-0.5 sm:truncate">
                    Aprender y repasar
                  </span>
                </div>
              </div>

              {/* Selection Check Circle */}
              <div
                aria-hidden="true"
                className={cn(
                  "h-5 w-5 rounded-full flex items-center justify-center flex-shrink-0 transition-colors",
                  selectedRole === "student"
                    ? "bg-nexo-primary text-white"
                    : "border-2 border-slate-300"
                )}
              >
                {selectedRole === "student" && <Check className="w-3 h-3 stroke-[3]" />}
              </div>
            </button>

            {/* Docente Button */}
            <button
              type="button"
              aria-pressed={selectedRole === "teacher"}
              onClick={() => handleRoleTabChange("teacher")}
              className={cn(
                "w-full text-left p-3 sm:p-3.5 rounded-xl border-2 transition-[border-color,background-color,box-shadow,transform] duration-150 ease-nexo-out active:scale-[0.98] touch-manipulation flex items-center justify-between gap-2 min-h-[64px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-ring focus-visible:ring-offset-2",
                selectedRole === "teacher"
                  ? "border-nexo-primary bg-brand-50/70 shadow-xs"
                  : "border-slate-200/90 bg-white hover:border-slate-300"
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div
                  className={cn(
                    "hidden sm:flex h-9 w-9 rounded-lg items-center justify-center flex-shrink-0 transition-colors",
                    selectedRole === "teacher"
                      ? "bg-teal-100/80 text-nexo-primary"
                      : "bg-slate-100 text-slate-500"
                  )}
                >
                  <Users className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <span className="block text-xs sm:text-sm font-bold text-slate-900 leading-tight">
                    Docente
                  </span>
                  <span className="block text-[11px] text-slate-500 leading-tight mt-0.5 sm:truncate">
                    Gestionar y analizar
                  </span>
                </div>
              </div>

              {/* Selection Check Circle */}
              <div
                aria-hidden="true"
                className={cn(
                  "h-5 w-5 rounded-full flex items-center justify-center flex-shrink-0 transition-colors",
                  selectedRole === "teacher"
                    ? "bg-nexo-primary text-white"
                    : "border-2 border-slate-300"
                )}
              >
                {selectedRole === "teacher" && <Check className="w-3 h-3 stroke-[3]" />}
              </div>
            </button>
          </div>

          {/* Quick Demo Pre-fill helper (Strictly hidden in production or when demo auth is disabled) */}
          {isDemoAllowed && (
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase font-bold text-slate-600">
                ACCESO DEMO 1-CLIC:
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => fillCredentials("student")}
                  className={cn(
                    "py-1 px-2.5 rounded-lg text-xs font-semibold transition-all border",
                    selectedRole === "student"
                      ? "bg-teal-50 border-teal-300 text-teal-800"
                      : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                  )}
                >
                  🎓 Lucía
                </button>
                <button
                  type="button"
                  onClick={() => fillCredentials("teacher")}
                  className={cn(
                    "py-1 px-2.5 rounded-lg text-xs font-semibold transition-all border",
                    selectedRole === "teacher"
                      ? "bg-amber-50 border-amber-300 text-amber-900"
                      : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                  )}
                >
                  👩‍🏫 Ana
                </button>
              </div>
            </div>
          )}

          {/* Error Message Box */}
          {errorMessage && (
            <div
              id="login-error-banner"
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-800 animate-in fade-in"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" aria-hidden="true" />
              <span className="leading-relaxed">{errorMessage}</span>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Identifier input */}
            <div className="space-y-1.5">
              <label
                htmlFor="identifier"
                className="text-xs font-semibold text-slate-700 block"
              >
                Correo institucional
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  id="identifier"
                  type="text"
                  required
                  aria-invalid={Boolean(errorMessage)}
                  aria-describedby={errorMessage ? "login-error-banner" : undefined}
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder={
                    selectedRole === "student"
                      ? "lucia@nexo.edu"
                      : "ana@nexo.edu"
                  }
                  className="w-full h-11 pl-10 pr-4 text-xs sm:text-sm bg-white border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary focus:border-teal-600 text-slate-800 transition-colors placeholder:text-slate-500 shadow-2xs"
                />
              </div>
            </div>

            {/* Password input */}
            <div className="space-y-1.5">
              <label
                htmlFor="password"
                className="text-xs font-semibold text-slate-700 block"
              >
                Contraseña
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  required
                  aria-invalid={Boolean(errorMessage)}
                  aria-describedby={errorMessage ? "login-error-banner" : undefined}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="••••••••"
                  className="w-full h-11 pl-10 pr-10 text-xs sm:text-sm bg-white border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary focus:border-teal-600 text-slate-800 transition-colors shadow-2xs"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 p-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
                  aria-label={showPassword ? "Ocultar contraseña" : "Ver contraseña"}
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {/* Remember me & Forgot password row */}
            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-600 select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded border-slate-300 text-nexo-primary focus:ring-teal-500 h-4 w-4"
                />
                <span>Recordarme</span>
              </label>

              <Link
                href="/recovery"
                className="text-xs font-semibold text-nexo-primary hover:text-nexo-primary-hover hover:underline"
              >
                ¿Olvidaste tu contraseña?
              </Link>
            </div>

            {/* Submit Button */}
            <Button
              type="submit"
              disabled={isLoading || !identifier || !password}
              size="lg"
              className="w-full bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-lg h-12 gap-2 shadow-sm text-sm mt-2"
            >
              {isLoading ? (
                "Validando credenciales..."
              ) : (
                <>
                  <span>
                    Ingresar como{" "}
                    {selectedRole === "student" ? "estudiante" : "docente"}
                  </span>
                  <ChevronRight className="w-4 h-4" />
                </>
              )}
            </Button>
          </form>

          {/* Institutional note */}
          <div className="space-y-3 pt-2 text-center">
            <p className="text-xs text-slate-500 flex items-center justify-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-slate-600" />
              Acceso protegido para tu comunidad educativa
            </p>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Al continuar, aceptas los{" "}
              <span className="text-teal-700 underline cursor-pointer">
                Términos de uso
              </span>{" "}
              y la{" "}
              <span className="text-teal-700 underline cursor-pointer">
                Política de privacidad
              </span>
              .
            </p>
          </div>

          {/* Mobile presentation discovery link */}
          <div className="lg:hidden pt-1 text-center">
            <button
              type="button"
              onClick={() => setMobileTab("about")}
              className="inline-flex flex-col items-center gap-0.5 text-xs font-medium text-slate-600 hover:text-nexo-primary transition-colors py-2 px-4 rounded-lg hover:bg-teal-50 min-h-[44px]"
            >
              <span>¿Cómo funciona el repaso adaptativo?</span>
              <span className="text-nexo-primary font-semibold whitespace-nowrap">
                Ver presentación →
              </span>
            </button>
          </div>
        </div>

        {/* Floating help question button & accessible popover (bottom right) */}
        <div ref={helpRef} className="fixed bottom-4 right-4 z-30">
          {helpOpen && (
            <div
              role="dialog"
              aria-label="Ayuda de acceso institucional"
              className="absolute bottom-14 right-0 lg:bottom-0 lg:right-14 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white p-4 shadow-xl nexo-specular-surface nexo-popover-enter space-y-2.5 text-left"
            >
              <div className="flex items-center gap-2">
                <HelpCircle className="w-4 h-4 text-nexo-primary flex-shrink-0" aria-hidden="true" />
                <p className="text-xs font-bold text-slate-900">
                  ¿Necesitas ayuda para ingresar?
                </p>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Usa tu correo institucional completo (ej.{" "}
                <span className="font-mono text-[11px] text-slate-800">
                  nombre@nexo.edu.pe
                </span>
                ) o tu usuario asignado y selecciona tu perfil correcto.
              </p>
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                <Link
                  href="/recovery"
                  onClick={() => setHelpOpen(false)}
                  className="font-semibold text-nexo-primary hover:text-nexo-primary-hover hover:underline"
                >
                  Recuperar contraseña
                </Link>
                <button
                  type="button"
                  onClick={() => setHelpOpen(false)}
                  className="text-slate-600 hover:text-slate-900 font-medium px-2 py-1 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-ring"
                >
                  Cerrar
                </button>
              </div>
            </div>
          )}
          <button
            type="button"
            aria-label="Ayuda de acceso"
            aria-expanded={helpOpen}
            aria-haspopup="dialog"
            onClick={() => setHelpOpen((prev) => !prev)}
            className="h-11 w-11 rounded-full bg-nexo-primary text-white flex items-center justify-center shadow-lg hover:bg-nexo-primary-hover border border-white/15 transition-colors text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-ring focus-visible:ring-offset-2 active:scale-[0.96] touch-manipulation"
          >
            ?
          </button>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-nexo-sidebar flex items-center justify-center text-nexo-sidebar-accent text-sm font-semibold">
          Cargando portal institucional...
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
