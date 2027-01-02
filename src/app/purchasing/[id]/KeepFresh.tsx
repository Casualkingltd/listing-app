"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Shows orders that came in or were dispatched while a purchase order is open on the screen. Waits while something is being typed. */
export function KeepFresh() {
  const router = useRouter();
  useEffect(() => {
    const look = () => {
      if (document.hidden || document.activeElement?.matches("input:not([type=radio]), textarea, select")) return;
      router.refresh();
    };
    const t = setInterval(look, 30_000);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", look);
    };
  }, [router]);
  return null;
}
