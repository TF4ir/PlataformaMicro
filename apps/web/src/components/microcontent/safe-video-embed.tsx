"use client";

import React from "react";
import { PlayCircle, Clock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { resolveMicrocontentVideoEmbed } from "@/lib/video-embed";
import type { VideoEmbedMetadata } from "@/lib/api/contracts";

interface SafeVideoEmbedProps {
  videoEmbed?: VideoEmbedMetadata | null;
  contentBody?: Record<string, unknown> | null;
  title?: string;
}

export function SafeVideoEmbed({
  videoEmbed,
  contentBody,
  title = "Video corto de apoyo",
}: SafeVideoEmbedProps) {
  const safeEmbed = resolveMicrocontentVideoEmbed({
    video_embed: videoEmbed,
    content_body: contentBody,
  });

  if (!safeEmbed) {
    return null;
  }

  const providerLabel =
    safeEmbed.provider === "youtube" ? "YouTube (modo privacidad)" : "Vimeo";

  return (
    <div className="rounded-2xl border border-slate-200/90 bg-slate-950/95 overflow-hidden shadow-xs">
      <div className="aspect-video w-full bg-slate-900">
        <iframe
          src={safeEmbed.url}
          title={title}
          className="w-full h-full border-0"
          sandbox="allow-scripts allow-same-origin allow-presentation"
          allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          loading="lazy"
          allowFullScreen
        />
      </div>
      <div className="px-4 py-2.5 bg-slate-900 text-slate-200 flex items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <PlayCircle className="w-3.5 h-3.5 text-nexo-sidebar-accent" />
          Material audiovisual breve · {providerLabel}
        </span>
        {typeof safeEmbed.duration_seconds === "number" &&
          safeEmbed.duration_seconds > 0 && (
            <Badge
              variant="outline"
              className="border-slate-700 text-slate-200 text-[10px] gap-1"
            >
              <Clock className="w-3 h-3" />
              {Math.floor(safeEmbed.duration_seconds / 60)}:
              {String(safeEmbed.duration_seconds % 60).padStart(2, "0")}
            </Badge>
          )}
      </div>
    </div>
  );
}
