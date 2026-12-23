import { NextResponse } from "next/server";

/**
 * Sends the browser to another page of ListFlow. Only the path is sent, so the browser stays on the address
 * it used: behind a web server, the address in req.url is the app's own inside one, which nobody can open.
 */
export function goTo(path: string) {
  return new NextResponse(null, { status: 307, headers: { location: path } });
}
