"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  DEFAULT_NEXO_COLOR_MODE,
  DEFAULT_NEXO_THEME,
  NEXO_COLOR_MODE_STORAGE_KEY,
  NEXO_THEME_STORAGE_KEY,
  NEXO_THEMES,
  computeEffectiveColorMode,
  getNexoThemeById,
  resolveNexoColorMode,
  resolveNexoTheme,
  type NexoColorMode,
  type NexoResolvedMode,
  type NexoThemeDefinition,
  type NexoThemeId,
} from "./nexo-themes";

interface ThemeContextValue {
  themeId: NexoThemeId;
  colorMode: NexoColorMode;
  resolvedMode: NexoResolvedMode;
  activeTheme: NexoThemeDefinition;
  themes: readonly NexoThemeDefinition[];
  setTheme: (next: NexoThemeId) => void;
  setColorMode: (mode: NexoColorMode) => void;
  resetTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function getSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function applyAppearanceToDocument(
  themeId: NexoThemeId,
  resolvedMode: NexoResolvedMode,
): void {
  if (typeof document === "undefined") return;
  const isDark = resolvedMode === "dark";
  const root = document.documentElement;
  root.dataset.nexoTheme = themeId;
  root.dataset.nexoMode = resolvedMode;
  root.classList.toggle("dark", isDark);
  root.style.colorScheme = resolvedMode;

  const def = getNexoThemeById(themeId);
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);
  }
  meta.setAttribute("content", isDark ? def.darkThemeColor : def.themeColor);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeId, setThemeId] = useState<NexoThemeId>(DEFAULT_NEXO_THEME);
  const [colorMode, setColorModeState] = useState<NexoColorMode>(
    DEFAULT_NEXO_COLOR_MODE,
  );
  const [prefersDark, setPrefersDark] = useState<boolean>(false);

  const resolvedMode = useMemo<NexoResolvedMode>(
    () => computeEffectiveColorMode(colorMode, prefersDark),
    [colorMode, prefersDark],
  );

  // Hydrate persisted preferences from DOM/localStorage once mounted.
  useEffect(() => {
    const systemDark = getSystemPrefersDark();
    setPrefersDark(systemDark);

    let initialTheme: NexoThemeId = resolveNexoTheme(
      document.documentElement.dataset.nexoTheme,
    );
    let initialMode: NexoColorMode = resolveNexoColorMode(
      document.documentElement.dataset.nexoMode,
    );

    try {
      const storedTheme = window.localStorage.getItem(NEXO_THEME_STORAGE_KEY);
      if (storedTheme !== null) {
        initialTheme = resolveNexoTheme(storedTheme);
      }
      const storedMode = window.localStorage.getItem(
        NEXO_COLOR_MODE_STORAGE_KEY,
      );
      if (storedMode !== null) {
        initialMode = resolveNexoColorMode(storedMode);
      }
    } catch {
      // Ignore storage errors (private browsing / restricted storage).
    }

    setThemeId(initialTheme);
    setColorModeState(initialMode);
    applyAppearanceToDocument(
      initialTheme,
      computeEffectiveColorMode(initialMode, systemDark),
    );
  }, []);

  // Track OS dark-mode changes when user picks "system".
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersDark(event.matches);
    };
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, []);

  // Keep DOM synchronized whenever themeId or resolvedMode updates.
  useEffect(() => {
    applyAppearanceToDocument(themeId, resolvedMode);
  }, [themeId, resolvedMode]);

  // Cross-tab synchronization via storage events.
  useEffect(() => {
    function handleStorage(event: StorageEvent) {
      if (event.key === NEXO_THEME_STORAGE_KEY) {
        setThemeId(resolveNexoTheme(event.newValue));
      } else if (event.key === NEXO_COLOR_MODE_STORAGE_KEY) {
        setColorModeState(resolveNexoColorMode(event.newValue));
      }
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const setTheme = useCallback((next: NexoThemeId) => {
    const safeNext = resolveNexoTheme(next);
    setThemeId(safeNext);
    try {
      window.localStorage.setItem(NEXO_THEME_STORAGE_KEY, safeNext);
    } catch {
      // Ignore storage quota/permission errors.
    }
  }, []);

  const setColorMode = useCallback((mode: NexoColorMode) => {
    const safeMode = resolveNexoColorMode(mode);
    setColorModeState(safeMode);
    try {
      window.localStorage.setItem(NEXO_COLOR_MODE_STORAGE_KEY, safeMode);
    } catch {
      // Ignore storage quota/permission errors.
    }
  }, []);

  const resetTheme = useCallback(() => {
    setTheme(DEFAULT_NEXO_THEME);
    setColorMode(DEFAULT_NEXO_COLOR_MODE);
  }, [setTheme, setColorMode]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      themeId,
      colorMode,
      resolvedMode,
      activeTheme: getNexoThemeById(themeId),
      themes: NEXO_THEMES,
      setTheme,
      setColorMode,
      resetTheme,
    }),
    [themeId, colorMode, resolvedMode, setTheme, setColorMode, resetTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useNexoTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useNexoTheme must be used within a ThemeProvider");
  }
  return ctx;
}
