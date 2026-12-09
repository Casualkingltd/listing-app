"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { refreshOrdersAction } from "../order-actions";

/** Fetches new orders from every connected channel, then reloads the list (filters stay). */
export function RefreshButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="secondary eo-refresh"
      disabled={pending}
      title="Get new orders from all your selling accounts"
      onClick={() =>
        start(async () => {
          const r = await refreshOrdersAction();
          window.dispatchEvent(new CustomEvent("order-toast", { detail: r }));
          router.refresh();
        })
      }
    >
      <span className={pending ? "spin" : ""} aria-hidden>⟳</span> {pending ? "Refreshing…" : "Refresh"}
    </button>
  );
}
