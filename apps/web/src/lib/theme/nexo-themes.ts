export type NexoThemeId = "sinapsis" | "editorial" | "botanico" | "prisma";

export const DEFAULT_NEXO_THEME: NexoThemeId = "sinapsis";
export const NEXO_THEME_STORAGE_KEY = "nexo_theme";

export interface NexoThemeDefinition {
  id: NexoThemeId;
  name: string;
  shortName: string;
  tagline: string;
  description: string;
  isDefault?: boolean;
  themeColor: string;
  swatches: {
    sidebar: string;
    primary: string;
    spark: string;
    surface: string;
  };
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
    swatches: {
      sidebar: "#13162B",
      primary: "#4338CA",
      spark: "#FF7A59",
      surface: "#F8FAFF",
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
    swatches: {
      sidebar: "#1F2421",
      primary: "#B94A2C",
      spark: "#E07A2B",
      surface: "#FAF7F2",
    },
  },
  {
    id: "botanico",
    name: "Pulso Botánico",
    shortName: "Botánico",
    tagline: "Energía natural",
    description: "Verde esmeralda vibrante con acentos menta y lima.",
    themeColor: "#0D2620",
    swatches: {
      sidebar: "#0D2620",
      primary: "#047857",
      spark: "#A3E635",
      surface: "#F4FAF7",
    },
  },
  {
    id: "prisma",
    name: "Prisma Cinético",
    shortName: "Prisma",
    tagline: "Estilo tech",
    description: "Violeta eléctrico y ciruela profunda con micro-acentos ámbar.",
    themeColor: "#181326",
    swatches: {
      sidebar: "#181326",
      primary: "#7C3AED",
      spark: "#F59E0B",
      surface: "#F9F8FC",
    },
  },
] as const;

const VALID_THEME_IDS: ReadonlySet<string> = new Set(
  NEXO_THEMES.map((theme) => theme.id),
);

export function isValidNexoTheme(value: unknown): value is NexoThemeId {
  return typeof value === "string" && VALID_THEME_IDS.has(value);
}

export function resolveNexoTheme(value: unknown): NexoThemeId {
  return isValidNexoTheme(value) ? value : DEFAULT_NEXO_THEME;
}

export function getNexoThemeById(id: NexoThemeId): NexoThemeDefinition {
  return (
    NEXO_THEMES.find((theme) => theme.id === id) ?? NEXO_THEMES[0]
  );
}
