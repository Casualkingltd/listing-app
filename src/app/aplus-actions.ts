"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/users";
import { saveImage } from "@/lib/images";
import { getProduct } from "@/lib/products";
import {
  checkStatus, findAsins, getAplus, inBackground, productPhotos, redraw, saveAplusRow, saveDefaultInstructions, sendToAmazon, writeAndDraw,
} from "@/lib/aplus/store";
import { makeScene } from "@/lib/aplus/imageAi";
import { engineOf, PicturesError } from "@/lib/aplus/design";
import { ICONS, LIMITS, MODULE_KEYS, type AplusDoc, type Icon, type ModuleKey } from "@/lib/aplus/types";

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const ids = (f: FormData) => ({ productId: Number(f.get("product_id")), accountId: Number(f.get("account_id")) });
const page = (productId: number, accountId: number, q: Record<string, string> = {}, hash = "") =>
  `/products/${productId}/aplus?${new URLSearchParams({ account: String(accountId), ...q })}${hash}`;

/** Reads the editor form into the document (everything the seller can change). */
function readDoc(f: FormData, cur: AplusDoc): AplusDoc {
  const photo = (k: string, fallback: string | null) => {
    if (!f.has(k)) return fallback;
    const v = str(f, k);
    return v || null;
  };
  const modules = cur.modules.map((m) => {
    const k = `m.${m.key}`;
    return {
      ...m,
      on: f.get(`${k}.on`) === "1",
      script: str(f, `${k}.script`).slice(0, LIMITS.script),
      headline: str(f, `${k}.headline`).slice(0, LIMITS.headline),
      tagline: str(f, `${k}.tagline`).slice(0, LIMITS.tagline),
      alt: str(f, `${k}.alt`).slice(0, LIMITS.alt),
      scene: str(f, `${k}.scene`) || m.scene,
      photo: photo(`${k}.photo`, m.photo),
      items: m.items.map((it, i) => {
        const ik = `${k}.item.${i}`;
        const icon = str(f, `${ik}.icon`) as Icon;
        return {
          ...it,
          title: str(f, `${ik}.title`).slice(0, LIMITS.itemTitle),
          text: str(f, `${ik}.text`).slice(0, LIMITS.itemText),
          icon: (ICONS as readonly string[]).includes(icon) ? icon : it.icon,
          photo: photo(`${ik}.photo`, it.photo),
          scene: str(f, `${ik}.scene`) || it.scene,
        };
      }),
    };
  });
  const b = cur.brand;
  const engine = str(f, "engine");
  return {
    ...cur,
    engine: engine === "gemini" || engine === "templates" ? engine : cur.engine,
    style: f.has("style") ? str(f, "style").slice(0, 1500) : cur.style,
    theme: { primary: str(f, "theme.primary") || cur.theme.primary, secondary: str(f, "theme.secondary") || cur.theme.secondary, accent: str(f, "theme.accent") || cur.theme.accent },
    modules,
    brand: {
      ...b,
      on: f.get("brand.on") === "1",
      title: str(f, "brand.title").slice(0, LIMITS.bsTitle),
      description: str(f, "brand.description").slice(0, LIMITS.bsDescription),
      about_title: str(f, "brand.about_title").slice(0, LIMITS.bsTitle),
      slogan: str(f, "brand.slogan").slice(0, LIMITS.bsSlogan),
      better_title: str(f, "brand.better_title").slice(0, LIMITS.bsTitle),
      better: [0, 1, 2, 3, 4].map((i) => str(f, `brand.better.${i}`).slice(0, LIMITS.betterLine)).filter(Boolean),
      qa: [0, 1, 2].map((i) => ({ q: str(f, `brand.qa.${i}.q`).slice(0, LIMITS.bsQuestion), a: str(f, `brand.qa.${i}.a`).slice(0, LIMITS.bsAnswer) })),
      photo: photo("brand.photo", b.photo),
      scene: str(f, "brand.scene") || b.scene,
    },
  };
}

export async function aplusWriteAction(f: FormData) {
  await requireUser();
  const { productId, accountId } = ids(f);
  const instructions = str(f, "instructions");
  saveAplusRow(productId, accountId, { instructions });
  if (f.get("remember") === "1") saveDefaultInstructions(instructions);
  inBackground(productId, accountId, () => writeAndDraw(productId, accountId));
  redirect(page(productId, accountId));
}

export async function aplusSaveAction(f: FormData) {
  await requireUser();
  const { productId, accountId } = ids(f);
  const row = getAplus(productId, accountId);
  let doc = readDoc(f, row.doc);
  const logo = f.get("brand.logo_file");
  if (logo instanceof File && logo.size > 0) {
    const name = await saveImage(Buffer.from(await logo.arrayBuffer()));
    if (!name) redirect(page(productId, accountId, { err: "The logo could not be read. Use a JPG or PNG." }, "#brand"));
    doc = { ...doc, brand: { ...doc.brand, logo: name } };
  }
  if (engineOf(doc) === "gemini") {
    // Gemini takes up to a minute a picture: it runs in the background and only changed banners are remade.
    inBackground(productId, accountId, () => redraw(productId, accountId, doc));
    redirect(page(productId, accountId, { msg: "Saved. Gemini is remaking the banners you changed: the bar at the bottom says when they are ready." }, str(f, "back_to") ? `#${str(f, "back_to")}` : ""));
  }
  try {
    await redraw(productId, accountId, doc);
  } catch (e) {
    // redraw keeps every picture that did work and marks the ones that failed on their cards.
    if (!(e instanceof PicturesError)) saveAplusRow(productId, accountId, { doc });
    redirect(page(productId, accountId, { err: `Saved, but the pictures could not be drawn: ${e instanceof Error ? e.message : String(e)}` }));
  }
  revalidatePath(`/products/${productId}/aplus`);
  redirect(page(productId, accountId, { msg: "Saved and redrawn." }, str(f, "back_to") ? `#${str(f, "back_to")}` : ""));
}

/** Makes a lifestyle picture with the image AI for a banner, a panel or the Brand Story background. */
/** target: "hero", "audience.1" or "brand", bound on the button (a button's own name and value are not sent with its formAction). */
export async function aplusSceneAction(target: string, f: FormData) {
  await requireUser();
  const { productId, accountId } = ids(f);
  const p = getProduct(productId);
  if (!p) redirect("/products");
  const row = getAplus(productId, accountId);
  // Save what is typed first, so the scene text the seller just edited is used.
  const doc = readDoc(f, row.doc);
  saveAplusRow(productId, accountId, { doc });
  const [key, idx] = target.split(".") as [ModuleKey | "brand", string | undefined];
  const source = productPhotos(p!)[0];
  if (!source) redirect(page(productId, accountId, { err: "Add a product photo first: the image AI works from it." }));
  inBackground(productId, accountId, async () => {
    const cur = getAplus(productId, accountId).doc;
    if (key === "brand") {
      const made = await makeScene(source!, cur.brand.scene || "The product in a bright, calm room", "wide");
      const next = { ...cur, made: [...cur.made, made], brand: { ...cur.brand, photo: made } };
      return redraw(productId, accountId, next);
    }
    if (!MODULE_KEYS.includes(key)) throw new Error("Unknown banner.");
    const m = cur.modules.find((x) => x.key === key)!;
    const i = idx != null ? Number(idx) : null;
    const scene = i != null ? m.items[i]?.scene || m.scene : m.scene;
    const made = await makeScene(source!, scene || "The product in use in a bright UK home", i != null ? "tall" : "wide");
    const modules = cur.modules.map((x) =>
      x.key !== key ? x : i != null ? { ...x, items: x.items.map((it, j) => (j === i ? { ...it, photo: made } : it)) } : { ...x, photo: made },
    );
    return redraw(productId, accountId, { ...cur, made: [...cur.made, made], modules });
  });
  redirect(page(productId, accountId, {}, `#m-${key}`));
}

/** Makes one banner (or the Brand Story) again, e.g. when Gemini's design is not right. */
export async function aplusRedesignAction(target: string, f: FormData) {
  await requireUser();
  const { productId, accountId } = ids(f);
  const doc = readDoc(f, getAplus(productId, accountId).doc);
  inBackground(productId, accountId, () => redraw(productId, accountId, doc, new Set([target])));
  redirect(page(productId, accountId, { msg: "Making it again." }, `#${target === "brand" ? "brand" : `m-${target}`}`));
}

export async function aplusFindAsinsAction(f: FormData) {
  await requireUser();
  const { productId, accountId } = ids(f);
  let r: { asins: string[]; missing: string[] };
  try {
    r = await findAsins(productId, accountId);
  } catch (e) {
    redirect(page(productId, accountId, { err: `Could not ask Amazon: ${e instanceof Error ? e.message : String(e)}` }, "#amazon"));
  }
  const row = getAplus(productId, accountId);
  saveAplusRow(productId, accountId, { amazon: { ...row.amazon, asins: r!.asins } });
  const note = r!.missing.length ? ` No ASIN yet for ${r!.missing.slice(0, 6).join(", ")}${r!.missing.length > 6 ? "..." : ""}.` : "";
  redirect(page(productId, accountId, { msg: r!.asins.length ? `Found ${r!.asins.length} ASIN(s).${note}` : `Amazon has no ASIN for this product on this account yet.${note}` }, "#amazon"));
}

export async function aplusSendAction(f: FormData) {
  await requireUser();
  const { productId, accountId } = ids(f);
  const asins = [...new Set(str(f, "asins").toUpperCase().split(/[\s,;]+/).filter(Boolean))];
  const row = getAplus(productId, accountId);
  if (row.busy) redirect(page(productId, accountId, { err: "The banners are still being saved. Wait for \"Everything is saved\", then press Send." }, "#amazon"));
  saveAplusRow(productId, accountId, { amazon: { ...row.amazon, asins } });
  inBackground(productId, accountId, () => sendToAmazon(productId, accountId, asins));
  redirect(page(productId, accountId, {}, "#amazon"));
}

export async function aplusCheckAction(f: FormData) {
  await requireUser();
  const { productId, accountId } = ids(f);
  try {
    await checkStatus(productId, accountId);
  } catch (e) {
    redirect(page(productId, accountId, { err: `Could not ask Amazon: ${e instanceof Error ? e.message : String(e)}` }, "#amazon"));
  }
  redirect(page(productId, accountId, { msg: "Status checked." }, "#amazon"));
}

