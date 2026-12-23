import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, verifyToken } from "@/lib/auth";
import { movedTo, paused } from "@/lib/moveMode";

// Pages anyone can open without signing in. /move/export checks its own token.
const OPEN = /^\/(login|files|privacy|ebay-deletion|healthz|move\/export)/;

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (path !== "/healthz" && path !== "/move/export") {
    const to = movedTo();
    if (to) return NextResponse.redirect(`${to}${path}${req.nextUrl.search}`, 308);
    // Photos stay up while paused, because listings use them.
    if (paused() && !path.startsWith("/files"))
      return new NextResponse("ListFlow is moving to its new server. Please try again in a little while.", { status: 503, headers: { "retry-after": "1800", "x-listflow": "paused", "content-type": "text/plain; charset=utf-8" } });
  }
  if (OPEN.test(path)) return NextResponse.next();
  const ok = await verifyToken(req.cookies.get(COOKIE)?.value).catch(() => null);
  if (ok) {
    // Lets the layout know which page is open (used to send people with an expired password to change it).
    const headers = new Headers(req.headers);
    headers.set("x-pathname", path);
    return NextResponse.next({ request: { headers } });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
