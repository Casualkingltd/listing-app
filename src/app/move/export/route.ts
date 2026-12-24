import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { DATA_DIR, db } from "@/lib/db";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// Everything ListFlow keeps (database, photos, labels) as one tar file, for moving to another server.
// Off unless MOVE_TOKEN (32+ characters) is set. The encryption key is not in it.
export async function GET(req: Request) {
  const token = (process.env.MOVE_TOKEN || "").trim();
  if (token.length < 32) return new Response("Not found", { status: 404 });
  const h = (s: string) => crypto.createHash("sha256").update(s).digest();
  if (!crypto.timingSafeEqual(h(req.headers.get("authorization") ?? ""), h(`Bearer ${token}`))) {
    await audit("data_copy_refused", null);
    return new Response("Not found", { status: 404 });
  }
  await audit("data_copied", null, "", { service: "Another ListFlow server", page: "/move/export", request: "Copy of the database, photos and labels, with the move code", result: "Copying started. Buyers' details stay encrypted in it" });
  // A clean copy of the database, taken while it is in use.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "listflow-"));
  const copy = path.join(tmp, "app.db");
  const tidy = () => {
    fs.rmSync(copy, { force: true });
    fs.rmdir(tmp, () => {});
  };
  try {
    await db().backup(copy);
  } catch (e) {
    tidy();
    throw e;
  }
  const rest = fs.readdirSync(DATA_DIR).filter((f) => !f.startsWith("app.db") && f !== "lost+found");
  const tar = spawn("tar", ["-cf", "-", "-C", tmp, "app.db", "-C", DATA_DIR, "--", ...rest.map((f) => `./${f}`)], { stdio: ["ignore", "pipe", "inherit"] });
  tar.on("close", tidy);
  tar.on("error", (e) => tar.stdout.destroy(e));
  req.signal.addEventListener("abort", () => tar.kill());
  return new Response(Readable.toWeb(tar.stdout) as ReadableStream, { headers: { "content-type": "application/x-tar", "cache-control": "no-store" } });
}
