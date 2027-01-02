"use client";
import { useEffect, useRef } from "react";

/** An email shown apart from the page's own styles, as tall as it needs to be. Scripts in it never run. */
export function EmailFrame({ html }: { html: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const fit = () => {
    const f = ref.current;
    const body = f?.contentDocument?.body;
    if (f && body?.firstChild) f.style.height = `${body.scrollHeight + 24}px`;
  };
  useEffect(() => {
    fit(); // it may have loaded before this page was ready
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [html]);
  return <iframe ref={ref} title="The email" className="msg-frame" sandbox="allow-same-origin" srcDoc={html} onLoad={fit} />;
}
