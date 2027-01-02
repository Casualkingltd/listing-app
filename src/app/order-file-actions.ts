"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/users";
import { cutFromDate, cutText, NO_CUT, readCut, type Cut } from "@/lib/cutoff";
import { createOrderFile, filterName, getOrderFile, removeOrderFile } from "@/lib/orderFiles";
import { importTracking } from "@/lib/orders";
import { refreshOrdersAction } from "./order-actions";

const PAGES = ["/purchasing", "/orders/files"];
const link = (path: string, params: Record<string, string>, hash = "") => {
  const u = new URLSearchParams(Object.entries(params).filter(([, v]) => v));
  return `${path}${u.size ? `?${u}` : ""}${hash}`;
};
const cutParam = (c: Cut) => (c.mode === "none" ? "" : cutText(c));

const filterParams = (p: { get(k: string): unknown }) => Object.fromEntries(["sup", "acc", "sku", "again"].map((k) => [k, String(p.get(k) ?? "").trim()])) as Record<"sup" | "acc" | "sku" | "again", string>;

/** The cut-off buttons. Till now gets the newest orders from every connected shop first, then stops at that moment. */
export async function setCutAction(f: FormData) {
  await requireUser();
  const [url, hash] = String(f.get("back") ?? "").split("#");
  const [path, search] = url.split("?");
  const page = PAGES.includes(path) ? path : PAGES[0];
  const keep = page === "/orders/files" ? filterParams(new URLSearchParams(search)) : {};
  const mode = f.get("mode");
  let cut: Cut = NO_CUT;
  let msg = "";
  if (mode === "now") {
    const r = await refreshOrdersAction();
    cut = { mode: "now", at: new Date().toISOString() };
    msg = r.ok ? r.msg : `${r.msg} The newest orders from those accounts may be missing.`;
  } else if (mode === "time") {
    const c = cutFromDate(String(f.get("d") ?? ""), String(f.get("t") ?? ""));
    if (c) cut = c;
    else msg = "Choose a date and a time.";
  }
  redirect(link(page, { ...keep, cut: cutParam(cut), msg }, hash ? `#${hash}` : ""));
}

export async function createOrderFileAction(f: FormData) {
  const user = await requireUser();
  const cut = readCut(f.get("cut"));
  const keep = filterParams(f);
  const { id, count } = createOrderFile(cut, keep, keep.again === "1", f.getAll("order").map(Number), filterName(keep), user);
  redirect(link("/orders/files", id ? { ...keep, cut: cutParam(cut), made: String(id), msg: `Orders file ${id} made with ${count} order${count === 1 ? "" : "s"}. The download starts by itself.` } : { ...keep, cut: cutParam(cut), msg: "Nothing was downloaded. Tick at least one order that is not in a file yet." }));
}

export async function removeOrderFileAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  redirect(link("/orders/files", { msg: removeOrderFile(id) ? `Orders file ${id} removed. Its orders count as not downloaded, unless they are in another file.` : "" }));
}

/** Tracking numbers for the orders in one file only. Rows for other orders are left alone. */
export async function fileTrackingAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const file = f.get("file");
  if (!getOrderFile(id)) redirect("/orders/files");
  let msg = "Choose a CSV file first.";
  if (file instanceof File && file.size) {
    const r = importTracking(await file.text(), id);
    msg = r.missing.length
      ? `Could not find these columns in the file: ${r.missing.join(", ")}.`
      : `Added tracking to ${r.updated} order${r.updated === 1 ? "" : "s"} of orders file ${id}.${r.notFound.length ? ` Not in this orders file, so left alone: ${r.notFound.slice(0, 10).join(", ")}${r.notFound.length > 10 ? ` and ${r.notFound.length - 10} more` : ""}.` : ""}`;
  }
  redirect(link("/orders/files", { msg }));
}
