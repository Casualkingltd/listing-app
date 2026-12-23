import fs from "node:fs";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import { currentUser } from "@/lib/users";
import { audit, orderList } from "@/lib/audit";
import { buyerAccess, NO_ACCESS } from "@/lib/buyerData";
import { orderNo } from "@/lib/orderNo";
import { db } from "@/lib/db";
import { decryptBytes } from "@/lib/secrets";
import { clickDropKey, clickDropLabels } from "@/lib/connectors/clickdrop";
import { LABEL_DIR } from "@/lib/connectors/evri";
import { listflowLabels } from "@/lib/labelPdf";

export const dynamic = "force-dynamic";

// One PDF with the labels for the ticked orders: Evri labels saved here, plus Click & Drop labels.
export async function GET(req: NextRequest) {
  if (!(await currentUser())) return NextResponse.redirect(new URL("/login", req.url));
  const back = (msg: string) => NextResponse.redirect(new URL(`/orders?msg=${encodeURIComponent(msg)}`, req.url));
  const user = await buyerAccess("Labels");
  if (!user) return back(NO_ACCESS);
  const ids = (req.nextUrl.searchParams.get("ids") ?? "").split(",").map(Number).filter((n) => n > 0);
  const rows = ids.length
    ? (db().prepare(`SELECT id, clickdrop_id, shipping_account_id, label_file FROM orders WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids) as { id: number; clickdrop_id: string | null; shipping_account_id: number | null; label_file: string | null }[])
    : [];
  const files = rows.filter((r) => r.label_file).map((r) => path.join(LABEL_DIR, path.basename(r.label_file!))).filter((f) => fs.existsSync(f));
  const cdRows = rows.filter((r) => !r.label_file && r.clickdrop_id);
  // Orders with no courier label (shipping-file couriers): ListFlow's own 6 x 4 label.
  const own = rows.filter((r) => !r.clickdrop_id && !(r.label_file && fs.existsSync(path.join(LABEL_DIR, path.basename(r.label_file))))).map((r) => r.id);
  if (!files.length && !cdRows.length && !own.length) return back("These orders have no labels yet. Use Generate labels first.");
  const pdfs: Uint8Array[] = files.map((f) => new Uint8Array(decryptBytes(fs.readFileSync(f))));
  const mine = await listflowLabels(ids.filter((i) => own.includes(i)));
  if (mine) pdfs.push(mine);
  try {
    for (const acct of new Set(cdRows.map((r) => r.shipping_account_id)))
      pdfs.push(new Uint8Array(await clickDropLabels(cdRows.filter((r) => r.shipping_account_id === acct).map((r) => r.clickdrop_id!), clickDropKey(acct))));
  } catch (e) {
    if (!pdfs.length) return back(e instanceof Error ? e.message : String(e));
  }
  let out: Uint8Array = pdfs[0];
  if (pdfs.length > 1) {
    const all = await PDFDocument.create();
    for (const b of pdfs) {
      try {
        const doc = await PDFDocument.load(b);
        for (const pg of await all.copyPages(doc, doc.getPageIndices())) all.addPage(pg);
      } catch {}
    }
    out = await all.save();
  }
  const printed = [...files.length ? rows.filter((r) => r.label_file).map((r) => r.id) : [], ...cdRows.map((r) => r.id), ...own];
  await audit("labels", user, orderList(printed.map(orderNo)));
  if (printed.length) db().prepare(`UPDATE orders SET label_printed_at = datetime('now') WHERE id IN (${printed.map(() => "?").join(",")})`).run(...printed);
  return new Response(new Uint8Array(out), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="labels.pdf"` } });
}
