"use client";
import { useEffect, useRef } from "react";

/** Starts the download of a file that was just made, once. Refreshing the page does not start it again. */
export function AutoDownload({ href }: { href: string }) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const u = new URL(window.location.href);
    u.searchParams.delete("made");
    window.history.replaceState(null, "", u);
    const a = document.createElement("a");
    a.href = href;
    a.download = "";
    a.click();
  }, [href]);
  return <a className="button secondary" href={href}>Download it again</a>;
}
