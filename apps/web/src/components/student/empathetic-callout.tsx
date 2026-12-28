import React from "react";
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

interface EmpatheticCalloutProps {
  title?: string;
  children: React.ReactNode;
  className?: string;
}

export function EmpatheticCallout({
  title,
  children,
  className,
}: EmpatheticCalloutProps) {
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-2xl bg-violet-50 p-4 text-sm text-violet-900 border border-violet-200",
        className
      )}
    >
      <div className="mt-0.5 flex-shrink-0 text-violet-600">
        <Sparkles className="h-5 w-5" />
      </div>
      <div className="space-y-1">
        {title && (
          <h4 className="font-semibold text-violet-800">{title}</h4>
        )}
        <div className="text-xs leading-relaxed text-violet-800/90">
          {children}
        </div>
      </div>
    </div>
  );
}
