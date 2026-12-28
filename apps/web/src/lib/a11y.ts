export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export const FOCUS_RING_CLASSES =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary focus-visible:ring-offset-2";

export interface TabDescriptor<T extends string = string> {
  readonly id: T;
}

/**
 * Generates deterministic DOM IDs linking a `role="tab"` and its `role="tabpanel"`.
 */
export function getTabElementIds(prefix: string, tabId: string): {
  tabDomId: string;
  panelDomId: string;
} {
  return {
    tabDomId: `${prefix}-tab-${tabId}`,
    panelDomId: `${prefix}-panel-${tabId}`,
  };
}

/**
 * Computes WAI-ARIA Authoring Practices keyboard navigation target for horizontal tablists
 * supporting ArrowLeft, ArrowRight, Home, and End with wrap-around.
 */
export function resolveTabKeyboardNavigation<T extends string>(params: {
  key: string;
  tabs: readonly TabDescriptor<T>[];
  currentTabId: T;
}): { nextTabId: T | null; shouldPreventDefault: boolean } {
  const { key, tabs, currentTabId } = params;
  if (tabs.length === 0) {
    return { nextTabId: null, shouldPreventDefault: false };
  }

  const currentIdx = Math.max(
    0,
    tabs.findIndex((t) => t.id === currentTabId)
  );

  if (key === "ArrowRight") {
    const nextIdx = (currentIdx + 1) % tabs.length;
    return { nextTabId: tabs[nextIdx].id, shouldPreventDefault: true };
  }
  if (key === "ArrowLeft") {
    const prevIdx = (currentIdx - 1 + tabs.length) % tabs.length;
    return { nextTabId: tabs[prevIdx].id, shouldPreventDefault: true };
  }
  if (key === "Home") {
    return { nextTabId: tabs[0].id, shouldPreventDefault: true };
  }
  if (key === "End") {
    return { nextTabId: tabs[tabs.length - 1].id, shouldPreventDefault: true };
  }

  return { nextTabId: null, shouldPreventDefault: false };
}

/**
 * Pure wrap-around index computation for keyboard focus trapping inside modal dialogs.
 * Returns the index to move focus to on Tab/Shift+Tab, or `null` when native focus order suffices.
 */
export function getNextTrapFocusIndex(params: {
  count: number;
  activeIndex: number;
  shiftKey: boolean;
}): number | null {
  const { count, activeIndex, shiftKey } = params;
  if (count <= 0) return null;

  if (shiftKey) {
    if (activeIndex <= 0) {
      return count - 1;
    }
    return null;
  }

  if (activeIndex === -1 || activeIndex >= count - 1) {
    return 0;
  }

  return null;
}

/**
 * Determines whether Escape keydown should close the currently open dialog.
 */
export function shouldCloseDialogOnKeyDown(
  key: string,
  closeDisabled = false
): boolean {
  return key === "Escape" && !closeDisabled;
}
