import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, verifyToken } from "@/lib/auth";
import { db } from "@/lib/db";
import { lookOnly, movedTo, paused } from "@/lib/moveMode";

// Pages anyone can open without signing in. /move/export and /api/claude check their own key.
const OPEN = /^\/(login|files|privacy|ebay-deletion|healthz|move\/export|api\/claude(\/|$))/;

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (path !== "/healthz" && path !== "/move/export") {
    const to = movedTo();
    if (to) return NextResponse.redirect(`${to}${path}${req.nextUrl.search}`, 308);
    // Photos stay up while paused, because listings use them.
    if (paused() && !path.startsWith("/files"))
      return new NextResponse("ListFlow is moving to its new server. Please try again in a little while.", { status: 503, headers: { "retry-after": "1800", "x-listflow": "paused", "content-type": "text/plain; charset=utf-8" } });
  }
  // Signing in is the only thing that works on a test copy, besides looking.
  if (lookOnly() && !path.startsWith("/login") && (path.startsWith("/connect") || !["GET", "HEAD"].includes(req.method)))
    return new NextResponse("This is a test copy of ListFlow. Nothing can be changed here.", { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } });
  if (OPEN.test(path)) return NextResponse.next();
  const id = await verifyToken(req.cookies.get(COOKIE)?.value).catch(() => null);
  // Somebody removed from ListFlow is signed out at once, on every page, even if their browser is still signed in.
  if (id && db().prepare(`SELECT 1 FROM users WHERE id = ?`).get(id)) {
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
  runtime: "nodejs", // the login check reads the database
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
