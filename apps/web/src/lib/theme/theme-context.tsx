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
  DEFAULT_NEXO_THEME,
  NEXO_THEME_STORAGE_KEY,
  NEXO_THEMES,
  getNexoThemeById,
  resolveNexoTheme,
  type NexoThemeDefinition,
  type NexoThemeId,
} from "./nexo-themes";

interface ThemeContextValue {
  themeId: NexoThemeId;
  activeTheme: NexoThemeDefinition;
  themes: readonly NexoThemeDefinition[];
  setTheme: (next: NexoThemeId) => void;
  resetTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function applyThemeToDocument(themeId: NexoThemeId): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.nexoTheme = themeId;

  const def = getNexoThemeById(themeId);
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);
  }
  meta.setAttribute("content", def.themeColor);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeId, setThemeId] = useState<NexoThemeId>(DEFAULT_NEXO_THEME);

  useEffect(() => {
    let initial: NexoThemeId = resolveNexoTheme(
      document.documentElement.dataset.nexoTheme,
    );
    try {
      const stored = window.localStorage.getItem(NEXO_THEME_STORAGE_KEY);
      if (stored !== null) {
        initial = resolveNexoTheme(stored);
      }
    } catch {
      // Ignore storage errors (private browsing / restricted storage).
    }
    setThemeId(initial);
    applyThemeToDocument(initial);
  }, []);

  useEffect(() => {
    function handleStorage(event: StorageEvent) {
      if (event.key !== NEXO_THEME_STORAGE_KEY) return;
      const next = resolveNexoTheme(event.newValue);
      setThemeId(next);
      applyThemeToDocument(next);
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const setTheme = useCallback((next: NexoThemeId) => {
    const safeNext = resolveNexoTheme(next);
    setThemeId(safeNext);
    applyThemeToDocument(safeNext);
    try {
      window.localStorage.setItem(NEXO_THEME_STORAGE_KEY, safeNext);
    } catch {
      // Ignore storage quota/permission errors.
    }
  }, []);

  const resetTheme = useCallback(() => {
    setTheme(DEFAULT_NEXO_THEME);
  }, [setTheme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      themeId,
      activeTheme: getNexoThemeById(themeId),
      themes: NEXO_THEMES,
      setTheme,
      resetTheme,
    }),
    [themeId, setTheme, resetTheme],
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
