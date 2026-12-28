"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, Palette, RotateCcw } from "lucide-react";
import { useNexoTheme } from "@/lib/theme/theme-context";
import { DEFAULT_NEXO_THEME } from "@/lib/theme/nexo-themes";
import { cn } from "@/lib/utils";

/**
 * Compact Header popover allowing both students and teachers to switch
 * between Nexo's 4 curated WCAG AA brand themes at any time.
 */
export function ThemeSwitcherPopover() {
  const { themeId, activeTheme, themes, setTheme, resetTheme } = useNexoTheme();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`Personalizar tema de colores (actual: ${activeTheme.name})`}
        className={cn(
          "flex items-center gap-2 min-h-[44px] px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50",
          "transition-[transform,background-color,border-color] duration-150 ease-nexo-out active:scale-[0.97] touch-manipulation",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary focus-visible:ring-offset-2",
        )}
      >
        <Palette className="h-4 w-4 text-nexo-primary flex-shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline text-xs font-semibold text-slate-700">
          Tema
        </span>
        <span className="flex items-center -space-x-1" aria-hidden="true">
          <span
            className="h-3 w-3 rounded-full ring-1 ring-white"
            style={{ backgroundColor: activeTheme.swatches.primary }}
          />
          <span
            className="h-3 w-3 rounded-full ring-1 ring-white"
            style={{ backgroundColor: activeTheme.swatches.spark }}
          />
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Personaliza tu Nexo"
          className="absolute right-0 top-14 w-72 sm:w-80 rounded-2xl border border-slate-200 bg-white shadow-xl p-3.5 space-y-3 z-50 origin-top-right nexo-popover-enter"
        >
          <div className="space-y-0.5 px-0.5">
            <p className="text-xs font-bold text-slate-900">
              Personaliza tu Nexo
            </p>
            <p className="text-[11px] text-slate-600">
              Elige una paleta con contraste accesible.
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Paletas de color de Nexo"
            className="space-y-1.5"
          >
            {themes.map((theme) => {
              const isSelected = theme.id === themeId;
              return (
                <button
                  key={theme.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setTheme(theme.id)}
                  className={cn(
                    "w-full flex items-center gap-3 p-2.5 rounded-xl border text-left min-h-[56px]",
                    "transition-[transform,background-color,border-color,box-shadow] duration-150 ease-nexo-out active:scale-[0.985] touch-manipulation",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary focus-visible:ring-offset-1",
                    isSelected
                      ? "border-nexo-primary bg-nexo-primary/5 ring-1 ring-nexo-primary/25 shadow-xs"
                      : "border-slate-200 bg-white hover:bg-slate-50",
                  )}
                >
                  {/* Mini live swatch preview */}
                  <span
                    aria-hidden="true"
                    className="h-10 w-12 rounded-lg overflow-hidden border border-slate-200/80 flex flex-shrink-0 shadow-2xs"
                    style={{ backgroundColor: theme.swatches.surface }}
                  >
                    <span
                      className="w-3.5 h-full flex-shrink-0"
                      style={{ backgroundColor: theme.swatches.sidebar }}
                    />
                    <span className="flex-1 flex flex-col justify-center gap-1 p-1.5">
                      <span
                        className="h-2 w-full rounded-full"
                        style={{ backgroundColor: theme.swatches.primary }}
                      />
                      <span className="flex items-center gap-1">
                        <span
                          className="h-1.5 w-3 rounded-full"
                          style={{ backgroundColor: theme.swatches.spark }}
                        />
                        <span className="h-1.5 flex-1 rounded-full bg-slate-300/80" />
                      </span>
                    </span>
                  </span>

                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {theme.name}
                      </span>
                      {theme.isDefault && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200/80 flex-shrink-0">
                          Principal
                        </span>
                      )}
                    </span>
                    <span className="block text-[11px] text-slate-600 truncate mt-0.5">
                      {theme.tagline}
                    </span>
                  </span>

                  <span
                    aria-hidden="true"
                    className={cn(
                      "h-5 w-5 rounded-full flex items-center justify-center flex-shrink-0 border transition-colors",
                      isSelected
                        ? "bg-nexo-primary border-nexo-primary text-white"
                        : "border-slate-300 bg-white",
                    )}
                  >
                    {isSelected && <Check className="h-3 w-3 stroke-[2.75]" />}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-600">Guardado en este dispositivo</span>
            {themeId !== DEFAULT_NEXO_THEME && (
              <button
                type="button"
                onClick={resetTheme}
                className="inline-flex items-center gap-1 font-semibold text-nexo-primary hover:underline rounded-md px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Restablecer</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Sleek student-first quick theme pill bar shown on Student Dashboard only
 * (never inside focused learn/quiz views).
 */
export function StudentThemeQuickBar() {
  const { themeId, themes, setTheme } = useNexoTheme();

  return (
    <section
      aria-label="Personalizar estilo visual"
      className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200/80 bg-white/90 px-3.5 py-2.5 shadow-2xs"
    >
      <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
        <Palette className="h-4 w-4 text-nexo-primary flex-shrink-0" aria-hidden="true" />
        <span>Tu estilo</span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {themes.map((theme) => {
          const isSelected = theme.id === themeId;
          return (
            <button
              key={theme.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setTheme(theme.id)}
              title={`${theme.name} — ${theme.tagline}`}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3 min-h-[36px] text-xs font-semibold border",
                "transition-[transform,background-color,border-color,color] duration-150 ease-nexo-out active:scale-[0.96] touch-manipulation",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary focus-visible:ring-offset-1",
                isSelected
                  ? "bg-nexo-primary text-white border-nexo-primary shadow-xs"
                  : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100",
              )}
            >
              <span className="flex items-center -space-x-1" aria-hidden="true">
                <span
                  className={cn(
                    "h-2.5 w-2.5 rounded-full",
                    isSelected ? "ring-1 ring-white/90" : "ring-1 ring-white",
                  )}
                  style={{ backgroundColor: theme.swatches.primary }}
                />
                <span
                  className={cn(
                    "h-2.5 w-2.5 rounded-full",
                    isSelected ? "ring-1 ring-white/90" : "ring-1 ring-white",
                  )}
                  style={{ backgroundColor: theme.swatches.spark }}
                />
              </span>
              <span>{theme.shortName}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
