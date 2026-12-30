"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";

export interface OptimisticNavState {
  pendingHref: string | null;
  isTransitioning: boolean;
  isItemActive: (href: string) => boolean;
  isItemPending: (href: string) => boolean;
  handleNavClick: (href: string, event?: MouseEvent<HTMLAnchorElement>) => void;
}

/**
 * Provides immediate single-frame optimistic active/pending state on shell menu
 * links during Next.js route transitions without unmounting persistent shells.
 */
export function useOptimisticNav(pathname: string): OptimisticNavState {
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  const timer = useRef<number | undefined>(undefined);
  const clearTransition = useCallback(() => {
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = undefined;
    document.documentElement.removeAttribute("data-route-transitioning");
  }, []);

  const cancelTransition = useCallback(() => {
    clearTransition();
    setPendingHref(null);
  }, [clearTransition]);

  useEffect(() => {
    cancelTransition();
    window.addEventListener("popstate", cancelTransition);
    return () => {
      window.removeEventListener("popstate", cancelTransition);
      clearTransition();
    };
  }, [pathname, cancelTransition, clearTransition]);

  const handleNavClick = useCallback(
    (href: string, event?: MouseEvent<HTMLAnchorElement>) => {
      if (
        event &&
        (event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey)
      ) {
        return;
      }
      const targetPath = href.split("?")[0] || href;
      if (targetPath === pathname) {
        cancelTransition();
        return;
      }
      clearTransition();
      setPendingHref(targetPath);
      if (typeof document !== "undefined") {
        document.documentElement.setAttribute("data-route-transitioning", "true");
        timer.current = window.setTimeout(cancelTransition, 4000);
      }
    },
    [pathname, cancelTransition, clearTransition]
  );

  const isTransitioning = pendingHref !== null && pendingHref !== pathname;

  const isItemPending = useCallback(
    (href: string) => {
      const targetPath = href.split("?")[0] || href;
      return isTransitioning && pendingHref === targetPath;
    },
    [isTransitioning, pendingHref]
  );

  const isItemActive = useCallback(
    (href: string) => {
      const targetPath = href.split("?")[0] || href;
      if (isTransitioning) {
        return pendingHref === targetPath;
      }
      return pathname === targetPath;
    },
    [isTransitioning, pathname, pendingHref]
  );

  return {
    pendingHref,
    isTransitioning,
    isItemActive,
    isItemPending,
    handleNavClick,
  };
}
