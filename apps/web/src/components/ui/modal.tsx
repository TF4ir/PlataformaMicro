"use client";

import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  FOCUSABLE_SELECTOR,
  getNextTrapFocusIndex,
  shouldCloseDialogOnKeyDown,
} from "@/lib/a11y";
import { cn } from "@/lib/utils";

interface AccessibleModalProps {
  isOpen: boolean;
  onClose: () => void;
  labelledBy: string;
  describedBy?: string;
  closeDisabled?: boolean;
  closeOnBackdropClick?: boolean;
  backdropClassName?: string;
  panelClassName?: string;
  children: React.ReactNode;
}

/**
 * Accessible modal primitive with `role="dialog"`, `aria-modal="true"`,
 * `aria-labelledby`, Escape handling, scroll lock, keyboard focus trap,
 * initial focus placement, and focus restoration upon close.
 */
export function AccessibleModal({
  isOpen,
  onClose,
  labelledBy,
  describedBy,
  closeDisabled = false,
  closeOnBackdropClick = true,
  backdropClassName,
  panelClassName,
  children,
}: AccessibleModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusTimer = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      if (panel.contains(document.activeElement)) return;
      const focusables = panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        panel.focus();
      }
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      const panel = panelRef.current;
      if (!panel) return;

      if (shouldCloseDialogOnKeyDown(event.key, closeDisabled)) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key === "Tab") {
        const focusables = Array.from(
          panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);

        if (focusables.length === 0) {
          event.preventDefault();
          panel.focus();
          return;
        }

        const currentEl = document.activeElement as HTMLElement | null;
        const activeIndex = currentEl ? focusables.indexOf(currentEl) : -1;
        const targetIndex = getNextTrapFocusIndex({
          count: focusables.length,
          activeIndex,
          shiftKey: event.shiftKey,
        });

        if (targetIndex !== null) {
          event.preventDefault();
          focusables[targetIndex]?.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevOverflow;
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        previouslyFocused.focus();
      }
    };
  }, [isOpen, closeDisabled]);

  if (!isOpen || typeof document === "undefined") return null;

  return createPortal(
    <div
      className={cn(
        "fixed inset-0 z-50 !mt-0 m-0 flex items-center justify-center p-2 sm:p-4 bg-slate-900/60 dark:bg-black/70 backdrop-blur-[2px] overscroll-contain nexo-backdrop-enter",
        backdropClassName
      )}
      onMouseDown={(e) => {
        if (closeOnBackdropClick && !closeDisabled && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={cn(
          "bg-white rounded-2xl shadow-2xl border border-slate-200 nexo-specular-surface focus:outline-none overscroll-contain nexo-modal-enter",
          panelClassName
        )}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}
