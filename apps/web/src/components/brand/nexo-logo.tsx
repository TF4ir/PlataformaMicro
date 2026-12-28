import React from "react";
import { cn } from "@/lib/utils";

export interface NexoLogoProps {
  size?: "xs" | "sm" | "md" | "lg";
  variant?: "primary" | "on-dark";
  className?: string;
  decorative?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<NexoLogoProps["size"]>, string> = {
  xs: "h-7 w-7",
  sm: "h-8 w-8",
  md: "h-10 w-10",
  lg: "h-14 w-14 sm:h-16 sm:w-16",
};

/**
 * Official Nexo "Sinapsis Viva" brand mark — geometric nodal "N" symbolizing
 * interconnected knowledge components. Automatically adapts via CSS theme tokens.
 */
export function NexoLogo({
  size = "md",
  variant = "primary",
  className,
  decorative = true,
}: NexoLogoProps) {
  const tileFill =
    variant === "on-dark"
      ? "rgb(var(--nexo-sidebar-hover-rgb))"
      : "rgb(var(--nexo-primary-rgb))";

  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn(
        SIZE_CLASSES[size],
        "flex-shrink-0 rounded-xl shadow-sm",
        className,
      )}
      aria-hidden={decorative ? true : undefined}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : "Nexo"}
    >
      <rect width="48" height="48" rx="13" fill={tileFill} />
      <path
        d="M14 34V14L34 34V14"
        stroke="#FFFFFF"
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="14" cy="14" r="4.2" fill="#FFFFFF" />
      <circle cx="14" cy="34" r="4.2" fill="#FFFFFF" />
      <circle cx="34" cy="34" r="4.2" fill="#FFFFFF" />
      <circle
        cx="34"
        cy="14"
        r="4.8"
        fill="rgb(var(--nexo-spark-rgb))"
        stroke={tileFill}
        strokeWidth="1.5"
      />
    </svg>
  );
}
