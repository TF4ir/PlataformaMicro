import type { Config } from "tailwindcss";

const brandScale = {
  50: "rgb(var(--nexo-brand-50) / <alpha-value>)",
  100: "rgb(var(--nexo-brand-100) / <alpha-value>)",
  200: "rgb(var(--nexo-brand-200) / <alpha-value>)",
  300: "rgb(var(--nexo-brand-300) / <alpha-value>)",
  400: "rgb(var(--nexo-brand-400) / <alpha-value>)",
  500: "rgb(var(--nexo-brand-500) / <alpha-value>)",
  600: "rgb(var(--nexo-brand-600) / <alpha-value>)",
  700: "rgb(var(--nexo-brand-700) / <alpha-value>)",
  800: "rgb(var(--nexo-brand-800) / <alpha-value>)",
  900: "rgb(var(--nexo-brand-900) / <alpha-value>)",
  950: "rgb(var(--nexo-brand-950) / <alpha-value>)",
};

const config: Config = {
  darkMode: ["class"],
  content: [
    "./src/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/features/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      colors: {
        nexo: {
          primary: "rgb(var(--nexo-primary-rgb) / <alpha-value>)",
          "primary-hover": "rgb(var(--nexo-primary-hover-rgb) / <alpha-value>)",
          sidebar: "rgb(var(--nexo-sidebar-rgb) / <alpha-value>)",
          "sidebar-hover": "rgb(var(--nexo-sidebar-hover-rgb) / <alpha-value>)",
          "sidebar-border": "rgb(var(--nexo-sidebar-border-rgb) / <alpha-value>)",
          "sidebar-deep": "rgb(var(--nexo-sidebar-deep-rgb) / <alpha-value>)",
          "sidebar-accent": "rgb(var(--nexo-sidebar-accent-rgb) / <alpha-value>)",
          surface: "rgb(var(--nexo-surface-rgb) / <alpha-value>)",
          spark: "rgb(var(--nexo-spark-rgb) / <alpha-value>)",
        },
        brand: brandScale,
        // Alias existing teal-* brand accents across the app to the active curated theme scale
        teal: brandScale,
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      transitionTimingFunction: {
        "nexo-out": "cubic-bezier(0.23, 1, 0.32, 1)",
        "nexo-drawer": "cubic-bezier(0.32, 0.72, 0, 1)",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};
export default config;
