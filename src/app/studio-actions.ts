"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/users";
import { saveImage } from "@/lib/images";
import { addGroup, addRoomPhoto, photosForProduct } from "@/lib/photoRoom";
import { fetchPage } from "@/lib/source";
import { getJob, isKind, redoJob, saveStudioSettings, startJob, type StudioKind, STUDIO_KINDS } from "@/lib/studio";
import { getProduct } from "@/lib/products";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { imagePath } from "@/lib/images";

const enc = encodeURIComponent;
const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const files = (f: FormData, k: string) => f.getAll(k).filter((x): x is File => typeof x === "object" && "arrayBuffer" in x && x.size > 0);
const kindsOf = (f: FormData) => f.getAll("kinds").map(String).filter(isKind) as StudioKind[];
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Uploaded files and Photo room photos from a PhotoDrop, in the order they were arranged. */
async function readRefs(f: FormData): Promise<string[]> {
  const uploaded: string[] = [];
  for (const file of files(f, "photos")) uploaded.push((await saveImage(Buffer.from(await file.arrayBuffer()))) ?? "");
  const roomIds = str(f, "room_photos").split(",").map(Number).filter(Boolean);
  const fromRoom = await photosForProduct(roomIds);
  const roomMap = Object.fromEntries(roomIds.map((id, k) => [id, fromRoom[k]]));
  const order = str(f, "photo_order").split(",").filter(Boolean);
  if (!order.length) return [...uploaded, ...fromRoom].filter(Boolean);
  return order.map((o) => (o[0] === "f" ? uploaded[Number(o.slice(1))] : o[0] === "m" ? (MADE.test(o.slice(1)) ? o.slice(1) : null) : roomMap[Number(o.slice(1))])).filter((x): x is string => !!x);
}

/** Image studio page: make a set of pictures from reference images, a link and details. */
export async function startStudioAction(f: FormData) {
  const user = await requireUser();
  let id = 0;
  let err = "";
  try {
    const refs = await readRefs(f);
    let details = str(f, "details");
    const url = str(f, "source_url");
    if (url) {
      try {
        const page = await fetchPage(url);
        details = [details, `From the product page (${url}):\n${page.text.slice(0, 4000)}`].filter(Boolean).join("\n\n");
      } catch (e) {
        if (!refs.length && !details) throw new Error(`Could not read the link (${msg(e)}). Upload a screenshot of the page instead.`);
      }
    }
    if (!refs.length && !details) throw new Error("Add at least one reference photo or screenshot, or type the product details.");
    if (!refs.length) throw new Error("Add at least one photo or screenshot of the product, so Gemini shows the real thing.");
    id = startJob({ name: str(f, "name") || null, refs, details: details || null, extra: str(f, "extra") || null, kinds: kindsOf(f), userId: user.id });
  } catch (e) {
    err = msg(e);
  }
  redirect(err ? `/studio?err=${enc(err)}` : `/studio?job=${id}`);
}

/** Makes one picture of a job again, or every one that failed. */
export async function redoStudioAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("job_id"));
  const job = getJob(id);
  if (!job) redirect("/studio");
  const one = str(f, "kind");
  const kinds = one === "failed" ? job.results.filter((r) => !r.file).map((r) => r.kind) : isKind(one) ? [one] : [];
  if (str(f, "extra")) {
    const { db } = await import("@/lib/db");
    db().prepare(`UPDATE studio_jobs SET extra = ? WHERE id = ?`).run(str(f, "extra"), id);
  }
  redoJob(id, kinds);
  redirect(job.product_id ? `/products/${job.product_id}#studio` : `/studio?job=${id}`);
}

/** Copies a job's pictures (main first) into a new Photo room folder. */
async function toRoom(jobId: number): Promise<number> {
  const job = getJob(jobId);
  if (!job) throw new Error("That studio run is gone.");
  const made = job.results.map((r) => r.file).filter((x): x is string => !!x);
  if (!made.length) throw new Error("No pictures made yet.");
  const gid = addGroup(`Image studio: ${job.name || `run ${job.id}`}`);
  // Newest first in the room, so add them last to first: the main photo ends up first.
  for (const file of [...made].reverse()) {
    const keep = file.match(/^gs_[a-z]+_/)?.[0] ?? "";
    const name = `${keep}${Date.now()}-${crypto.randomBytes(6).toString("hex")}.jpg`;
    await fs.copyFile(imagePath(file), imagePath(name));
    addRoomPhoto(gid, name, `${file.match(/^gs_([a-z]+)_/)?.[1] ?? "studio"}.jpg`);
  }
  return gid;
}

export async function studioToProductAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("job_id"));
  let to = "";
  try {
    to = `/products/new?room=${await toRoom(id)}&studio=${id}`;
  } catch (e) {
    to = `/studio?job=${id}&err=${enc(msg(e))}`;
  }
  redirect(to);
}

export async function studioToRoomAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("job_id"));
  let to = "";
  try {
    to = `/photos?g=${await toRoom(id)}&msg=${enc("Saved the studio pictures in this folder.")}`;
  } catch (e) {
    to = `/studio?job=${id}&err=${enc(msg(e))}`;
  }
  redirect(to);
}

/** Product page → Photos: make pictures for this product from its photos and listing. */
export async function productStudioAction(f: FormData) {
  const user = await requireUser();
  const id = Number(f.get("id"));
  const p = getProduct(id);
  if (!p) redirect("/products");
  let note = "";
  try {
    const extraRefs: string[] = [];
    for (const file of files(f, "ref_photos")) {
      const n = await saveImage(Buffer.from(await file.arrayBuffer()));
      if (n) extraRefs.push(n);
    }
    const { productRefs } = await import("@/lib/studio");
    const refs = [...extraRefs, ...productRefs(p)].slice(0, 6);
    if (!refs.length) throw new Error("Add a photo of the product first (or upload one in the box), so Gemini shows the real thing.");
    const kinds = kindsOf(f);
    startJob({ productId: id, refs, details: str(f, "details") || null, extra: str(f, "extra") || null, kinds, keep: f.get("keep") === "1", userId: user.id });
    note = `Gemini is making ${kinds.length} picture(s). They appear below as they are ready (about a minute each, three at a time).`;
  } catch (e) {
    note = msg(e);
  }
  redirect(`/products/${id}?msg=${enc(note)}#studio`);
}

export async function saveStudioSettingsAction(f: FormData) {
  await requireUser();
  const reset = f.get("reset") === "1";
  saveStudioSettings({
    skill: reset ? "" : str(f, "skill"),
    prompts: reset ? {} : Object.fromEntries(STUDIO_KINDS.map((k) => [k.key, str(f, `prompt_${k.key}`)])),
    kinds: kindsOf(f).length ? kindsOf(f) : undefined,
    auto: f.get("auto") === "1",
  });
  revalidatePath("/studio");
  redirect(`/studio?saved=1#skill`);
}

// ---------- Inline on Add product ----------

const MADE = /^gs_[a-z]+_[A-Za-z0-9-]+\.jpg$/;

/** Add product → step 1: starts a studio run from the photos and details already on the form. */
export async function startInlineStudio(f: FormData): Promise<{ id?: number; error?: string }> {
  const user = await requireUser();
  try {
    const refs: string[] = [];
    for (const v of f.getAll("ref")) {
      if (typeof v === "string") {
        if (v.startsWith("r")) refs.push(...(await photosForProduct([Number(v.slice(1))])));
        else if (MADE.test(v)) refs.push(v);
      } else if (v.size) {
        const n = await saveImage(Buffer.from(await v.arrayBuffer()));
        if (n) refs.push(n);
      }
    }
    if (!refs.length) throw new Error("Add a photo or screenshot of the product above first, so Gemini shows the real thing.");
    const kinds = kindsOf(f);
    if (!kinds.length) throw new Error("Tick at least one kind of picture.");
    // Made pictures are not used as references for the next ones, except a main photo on white.
    const id = startJob({ name: str(f, "name") || null, refs: refs.filter((r) => !/^gs_(?!main_)/.test(r)).slice(0, 6), details: str(f, "details") || null, extra: str(f, "extra") || null, kinds, userId: user.id });
    return { id };
  } catch (e) {
    return { error: msg(e) };
  }
}

/** The run's progress, for the panel to show pictures as they arrive. */
export async function inlineStudioStatus(id: number) {
  await requireUser();
  const job = getJob(Number(id));
  if (!job) return null;
  return { status: job.status, error: job.error, results: job.results.length ? job.results : job.kinds.map((k) => ({ kind: k, file: null, error: null, note: null })) };
}

/** Makes one picture of the run again (with optional new words for it). */
export async function redoInlineStudio(id: number, kind: string, extra?: string) {
  await requireUser();
  const job = getJob(Number(id));
  if (!job || job.status === "running" || !isKind(kind)) return;
  if (extra !== undefined) {
    const { db } = await import("@/lib/db");
    db().prepare(`UPDATE studio_jobs SET extra = ? WHERE id = ?`).run(extra.trim() || null, job.id);
  }
  redoJob(job.id, [kind]);
}
