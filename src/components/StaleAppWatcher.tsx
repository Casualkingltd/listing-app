"use client";
import { useEffect } from "react";
import { isStaleAppError, reloadForUpdate } from "./staleApp";

/** Buttons that call the server directly (not through a form) fail outside the error page: reload for those too. */
export function StaleAppWatcher() {
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      if (isStaleAppError(e.reason)) reloadForUpdate();
    };
    const onError = (e: ErrorEvent) => {
      if (isStaleAppError(e.error ?? e.message)) reloadForUpdate();
    };
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    return () => {
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  }, []);
  return null;
}
