export type NexoThemeId = "sinapsis" | "editorial" | "botanico" | "prisma";
export type NexoColorMode = "light" | "dark" | "system";
export type NexoResolvedMode = "light" | "dark";

export const DEFAULT_NEXO_THEME: NexoThemeId = "sinapsis";
export const NEXO_THEME_STORAGE_KEY = "nexo_theme";

export const DEFAULT_NEXO_COLOR_MODE: NexoColorMode = "light";
export const NEXO_COLOR_MODE_STORAGE_KEY = "nexo_color_mode";

export interface NexoThemeSwatches {
  sidebar: string;
  primary: string;
  spark: string;
  surface: string;
  card?: string;
}

export interface NexoThemeDefinition {
  id: NexoThemeId;
  name: string;
  shortName: string;
  tagline: string;
  description: string;
  isDefault?: boolean;
  themeColor: string;
  darkThemeColor: string;
  swatches: NexoThemeSwatches;
  darkSwatches: NexoThemeSwatches;
}

export const NEXO_THEMES: readonly NexoThemeDefinition[] = [
  {
    id: "sinapsis",
    name: "Sinapsis Viva",
    shortName: "Sinapsis",
    tagline: "Foco moderno",
    description:
      "Índigo cognitivo con destello coral. Identidad principal de Nexo.",
    isDefault: true,
    themeColor: "#13162B",
    darkThemeColor: "#080B14",
    swatches: {
      sidebar: "#13162B",
      primary: "#4338CA",
      spark: "#FF7A59",
      surface: "#FAF9F6",
    },
    darkSwatches: {
      sidebar: "#080B14",
      primary: "#4F46E5",
      spark: "#FF8A6B",
      surface: "#0B0E1A",
      card: "#13182B",
    },
  },
  {
    id: "editorial",
    name: "Editorial Cálido",
    shortName: "Editorial",
    tagline: "Lectura serena",
    description:
      "Papel marfil y terracota para largas sesiones con baja fatiga visual.",
    themeColor: "#1F2421",
    darkThemeColor: "#0D0C0B",
    swatches: {
      sidebar: "#1F2421",
      primary: "#B94A2C",
      spark: "#E07A2B",
      surface: "#FAF7F2",
    },
    darkSwatches: {
      sidebar: "#0D0C0B",
      primary: "#B94A2C",
      spark: "#F59E0B",
      surface: "#131110",
      card: "#1C1917",
    },
  },
  {
    id: "botanico",
    name: "Pulso Botánico",
    shortName: "Botánico",
    tagline: "Energía natural",
    description: "Verde esmeralda vibrante con acentos menta y lima.",
    themeColor: "#0D2620",
    darkThemeColor: "#060D0B",
    swatches: {
      sidebar: "#0D2620",
      primary: "#047857",
      spark: "#A3E635",
      surface: "#F4FAF7",
    },
    darkSwatches: {
      sidebar: "#060D0B",
      primary: "#047857",
      spark: "#A3E635",
      surface: "#091310",
      card: "#101F1A",
    },
  },
  {
    id: "prisma",
    name: "Prisma Cinético",
    shortName: "Prisma",
    tagline: "Estilo tech",
    description: "Violeta eléctrico y ciruela profunda con micro-acentos ámbar.",
    themeColor: "#181326",
    darkThemeColor: "#090710",
    swatches: {
      sidebar: "#181326",
      primary: "#7C3AED",
      spark: "#F59E0B",
      surface: "#F9F8FC",
    },
    darkSwatches: {
      sidebar: "#090710",
      primary: "#7C3AED",
      spark: "#FBBF24",
      surface: "#0E0B16",
      card: "#171224",
    },
  },
] as const;

const VALID_THEME_IDS: ReadonlySet<string> = new Set(
  NEXO_THEMES.map((theme) => theme.id),
);

const VALID_COLOR_MODES: ReadonlySet<string> = new Set([
  "light",
  "dark",
  "system",
]);

export function isValidNexoTheme(value: unknown): value is NexoThemeId {
  return typeof value === "string" && VALID_THEME_IDS.has(value);
}

export function resolveNexoTheme(value: unknown): NexoThemeId {
  return isValidNexoTheme(value) ? value : DEFAULT_NEXO_THEME;
}

export function isValidNexoColorMode(value: unknown): value is NexoColorMode {
  return typeof value === "string" && VALID_COLOR_MODES.has(value);
}

export function resolveNexoColorMode(value: unknown): NexoColorMode {
  return isValidNexoColorMode(value) ? value : DEFAULT_NEXO_COLOR_MODE;
}

export function computeEffectiveColorMode(
  mode: NexoColorMode,
  prefersDark: boolean,
): NexoResolvedMode {
  if (mode === "dark") return "dark";
  if (mode === "light") return "light";
  return prefersDark ? "dark" : "light";
}

export function getNexoThemeById(id: NexoThemeId): NexoThemeDefinition {
  return NEXO_THEMES.find((theme) => theme.id === id) ?? NEXO_THEMES[0];
}
