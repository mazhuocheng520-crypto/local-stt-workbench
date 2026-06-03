import { useCallback, useEffect, useRef, useState } from "react";

const defaultMessage = "你有未保存的修改，确定离开吗？";

export type UnsavedChangesPromptState = {
  pendingHref: string | null;
  message: string;
  cancelNavigation: () => void;
  confirmNavigation: () => void;
};

export type NavigationGuardInput = {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  href: string;
  target: string;
  download: boolean;
  currentHref: string;
};

export function getGuardedNavigationHref(input: NavigationGuardInput) {
  if (
    input.defaultPrevented ||
    input.button !== 0 ||
    input.metaKey ||
    input.ctrlKey ||
    input.shiftKey ||
    input.altKey ||
    input.target === "_blank" ||
    input.download
  ) {
    return null;
  }

  const url = new URL(input.href, input.currentHref);
  const current = new URL(input.currentHref);
  if (url.origin !== current.origin || url.href === current.href) {
    return null;
  }

  return url.href;
}

export function useUnsavedChangesPrompt(enabled: boolean, message = defaultMessage) {
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const pendingHrefRef = useRef<string | null>(null);

  useEffect(() => {
    pendingHrefRef.current = pendingHref;
  }, [pendingHref]);

  useEffect(() => {
    if (!enabled) {
      setPendingHref(null);
    }
  }, [enabled]);

  const cancelNavigation = useCallback(() => {
    setPendingHref(null);
  }, []);

  const confirmNavigation = useCallback(() => {
    const href = pendingHrefRef.current;
    setPendingHref(null);
    if (href) {
      window.location.assign(href);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = message;
      return message;
    };

    const guardInternalLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const target = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(target instanceof HTMLAnchorElement) || target.target === "_blank" || target.download) {
        return;
      }
      const href = getGuardedNavigationHref({
        defaultPrevented: event.defaultPrevented,
        button: event.button,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        href: target.href,
        target: target.target,
        download: Boolean(target.download),
        currentHref: window.location.href,
      });
      if (href) {
        event.preventDefault();
        event.stopPropagation();
        setPendingHref(href);
      }
    };

    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", guardInternalLink, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", guardInternalLink, true);
    };
  }, [enabled, message]);

  return { pendingHref, message, cancelNavigation, confirmNavigation } satisfies UnsavedChangesPromptState;
}
