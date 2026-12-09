"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

const KEY = "lf.pages";

/** "← Back" at the top of every page: the previous ListFlow page, or one level up if there is none. */
export function BackBar() {
  const path = usePathname();
  const router = useRouter();
  // Count pages seen in this tab, so Back never leaves ListFlow.
  useEffect(() => {
    sessionStorage.setItem(KEY, String(Number(sessionStorage.getItem(KEY) || 0) + 1));
  }, [path]);
  if (path === "/" || path === "/login") return null;
  const up = path.split("/").slice(0, -1).join("/") || "/";
  return (
    <div className="back-bar">
      <button
        type="button"
        className="back-btn"
        title="Go back to the previous page"
        onClick={() => {
          const seen = Number(sessionStorage.getItem(KEY) || 0);
          if (seen > 1) {
            sessionStorage.setItem(KEY, String(seen - 2));
            router.back();
          } else router.push(up);
        }}
      >
        ← Back
      </button>
    </div>
  );
}
