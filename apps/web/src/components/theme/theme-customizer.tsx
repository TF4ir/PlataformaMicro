"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, Monitor, Moon, Palette, RotateCcw, Sun } from "lucide-react";
import { useNexoTheme } from "@/lib/theme/theme-context";
import {
  DEFAULT_NEXO_COLOR_MODE,
  DEFAULT_NEXO_THEME,
  type NexoColorMode,
} from "@/lib/theme/nexo-themes";
import { cn } from "@/lib/utils";

const APPEARANCE_OPTIONS: readonly {
  id: NexoColorMode;
  label: string;
  icon: typeof Sun;
}[] = [
  { id: "light", label: "Claro", icon: Sun },
  { id: "dark", label: "Oscuro", icon: Moon },
  { id: "system", label: "Sistema", icon: Monitor },
];

/**
 * Single unified corner popover in Header allowing both students and teachers
 * to choose Appearance (Claro / Oscuro / Sistema) and one of Nexo's 4 curated
 * WCAG AA brand palettes without cluttering dashboards or study screens.
 */
export function ThemeSwitcherPopover() {
  const {
    themeId,
    colorMode,
    resolvedMode,
    activeTheme,
    themes,
    setTheme,
    setColorMode,
    resetTheme,
  } = useNexoTheme();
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

  const activeSwatches =
    resolvedMode === "dark" ? activeTheme.darkSwatches : activeTheme.swatches;
  const isDefaultState =
    themeId === DEFAULT_NEXO_THEME && colorMode === DEFAULT_NEXO_COLOR_MODE;
  const TriggerIcon = resolvedMode === "dark" ? Moon : Palette;

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`Personalizar tema y apariencia (actual: ${activeTheme.name}, modo ${resolvedMode === "dark" ? "oscuro" : "claro"})`}
        className={cn(
          "flex items-center gap-2 min-h-[44px] px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50",
          "transition-[transform,background-color,border-color] duration-150 ease-nexo-out active:scale-[0.97] touch-manipulation",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary focus-visible:ring-offset-2",
        )}
      >
        <TriggerIcon
          className="h-4 w-4 text-nexo-primary flex-shrink-0"
          aria-hidden="true"
        />
        <span className="hidden sm:inline text-xs font-semibold text-slate-700">
          Tema
        </span>
        <span className="flex items-center -space-x-1" aria-hidden="true">
          <span
            className="h-3 w-3 rounded-full ring-1 ring-white"
            style={{ backgroundColor: activeSwatches.primary }}
          />
          <span
            className="h-3 w-3 rounded-full ring-1 ring-white"
            style={{ backgroundColor: activeSwatches.spark }}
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
              Ajusta apariencia y paleta con contraste accesible.
            </p>
          </div>

          {/* Appearance Mode: Claro / Oscuro / Sistema */}
          <div className="space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-0.5">
              Apariencia
            </p>
            <div
              role="radiogroup"
              aria-label="Modo de apariencia"
              className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200/80"
            >
              {APPEARANCE_OPTIONS.map((option) => {
                const Icon = option.icon;
                const isSelected = colorMode === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => setColorMode(option.id)}
                    className={cn(
                      "flex items-center justify-center gap-1.5 rounded-lg min-h-[36px] px-2 text-xs font-semibold",
                      "transition-[transform,background-color,color,box-shadow] duration-150 ease-nexo-out active:scale-[0.97] touch-manipulation",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary",
                      isSelected
                        ? "bg-white text-slate-900 shadow-xs border border-slate-200/80"
                        : "text-slate-600 hover:text-slate-900 border border-transparent",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Curated Brand Palettes */}
          <div className="space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-0.5">
              Paleta de marca
            </p>
            <div
              role="radiogroup"
              aria-label="Paletas de color de Nexo"
              className="space-y-1.5"
            >
              {themes.map((theme) => {
                const isSelected = theme.id === themeId;
                const preview =
                  resolvedMode === "dark" ? theme.darkSwatches : theme.swatches;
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
                        ? "border-nexo-primary bg-nexo-primary/10 ring-1 ring-nexo-primary/25 shadow-xs"
                        : "border-slate-200 bg-white hover:bg-slate-50",
                    )}
                  >
                    {/* Mini live swatch preview synced to Claro / Oscuro */}
                    <span
                      aria-hidden="true"
                      className="h-10 w-12 rounded-lg overflow-hidden border border-slate-200/80 flex flex-shrink-0 shadow-2xs"
                      style={{ backgroundColor: preview.surface }}
                    >
                      <span
                        className="w-3.5 h-full flex-shrink-0"
                        style={{ backgroundColor: preview.sidebar }}
                      />
                      <span className="flex-1 flex flex-col justify-center gap-1 p-1.5">
                        <span
                          className="h-2 w-full rounded-full"
                          style={{ backgroundColor: preview.primary }}
                        />
                        <span className="flex items-center gap-1">
                          <span
                            className="h-1.5 w-3 rounded-full"
                            style={{ backgroundColor: preview.spark }}
                          />
                          <span
                            className="h-1.5 flex-1 rounded-full"
                            style={{
                              backgroundColor:
                                resolvedMode === "dark"
                                  ? "rgba(226,232,240,0.35)"
                                  : "rgba(148,163,184,0.55)",
                            }}
                          />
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
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-600">Guardado en este dispositivo</span>
            {!isDefaultState && (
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
