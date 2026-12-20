import crypto from "node:crypto";
import fs from "node:fs/promises";
import sharp from "sharp";
import { amazonCall, amazonMarket, amazonToken } from "./amazon";
import { ApiError, summarise } from "./common";
import { imagePath } from "../images";

// Amazon A+ Content API (2020-11-01) with the Uploads API for the pictures.
// Needs the "Product Listing" role, which ListFlow's Amazon app already uses for publishing.
// Steps: upload each picture → build the content document → validate it against the ASINs →
// create (or update) it → link the ASINs → submit it for approval → check its status (at most hourly).

const APLUS = "/aplus/2020-11-01";

export type ContentDocument = {
  name: string;
  contentType: "EBC" | "BrandStory";
  locale: string;
  contentModuleList: Record<string, unknown>[];
};

export type AplusMessage = { code?: string; message: string; details?: string };

export const localeOf = (accountId: number) => amazonMarket(accountId).lang.replace("_", "-");
const mp = (accountId: number) => amazonMarket(accountId).id;

/** Uploads one picture to Amazon's A+ media library and returns its upload destination ID. */
export async function uploadAplusImage(accountId: number, fileName: string): Promise<string> {
  const file = await fs.readFile(imagePath(fileName));
  const meta = await sharp(file).metadata();
  const body = meta.format === "jpeg" ? file : await sharp(file).jpeg({ quality: 90 }).toBuffer();
  const md5 = crypto.createHash("md5").update(body).digest("base64");
  const q = new URLSearchParams({ marketplaceIds: mp(accountId), contentMD5: md5, contentType: "image/jpeg" });
  const r = await amazonCall<{ payload?: { uploadDestinationId: string; url: string; headers?: Record<string, string> } }>(
    accountId,
    `/uploads/2020-11-01/uploadDestinations/aplus/2020-11-01/contentDocuments?${q}`,
    { method: "POST" },
  );
  const dest = r.payload;
  if (!dest?.url || !dest.uploadDestinationId) throw new Error("Amazon did not give an upload address for the picture.");
  await sendToDestination(dest.url, body, dest.headers ?? {});
  return dest.uploadDestinationId;
}

/** The upload address is a pre-signed S3 address: Amazon's guide posts a form made of its query
 *  parameters plus the file; a plain PUT is the fallback for addresses signed for PUT. */
async function sendToDestination(url: string, body: Buffer, headers: Record<string, string>) {
  const u = new URL(url);
  const isPost = [...u.searchParams.keys()].some((k) => /^policy$/i.test(k) || /^key$/i.test(k));
  if (isPost) {
    const form = new FormData();
    for (const [k, v] of u.searchParams) form.append(k, v);
    // Only the fields Amazon signed (any extra field breaks the S3 policy), then the file last.
    form.append("file", new Blob([new Uint8Array(body)], { type: "image/jpeg" }), "image.jpg");
    const res = await fetch(`${u.origin}${u.pathname}`, { method: "POST", body: form, signal: AbortSignal.timeout(120_000) });
    if (res.ok) return;
    const text = await res.text().catch(() => "");
    throw new Error(`Amazon refused the picture upload (${res.status}). ${text.slice(0, 200)}`);
  }
  const res = await fetch(url, {
    method: "PUT",
    headers: { "content-type": "image/jpeg", ...headers },
    body: new Uint8Array(body),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`Amazon refused the picture upload (${res.status}). ${(await res.text().catch(() => "")).slice(0, 200)}`);
}

const errorsOf = (e: unknown): AplusMessage[] => {
  if (e instanceof ApiError) {
    const b = e.body as { errors?: AplusMessage[] } | null;
    // Amazon often puts the useful part in "details" ("Invalid Input" alone says nothing).
    if (b?.errors?.length) return b.errors.map((x) => ({ ...x, message: x.details && x.details !== x.message ? `${x.message}: ${x.details}` : x.message }));
    return [{ message: summarise(e.body) || e.message }];
  }
  return [{ message: e instanceof Error ? e.message : String(e) }];
};

export class AplusError extends Error {
  constructor(message: string, public messages: AplusMessage[]) {
    super(message);
  }
}

/** Checks the document against the ASINs without saving it. Returns Amazon's problems (empty = fine). */
export async function validateAplus(accountId: number, doc: ContentDocument, asins: string[]): Promise<AplusMessage[]> {
  const q = new URLSearchParams({ marketplaceId: mp(accountId) });
  if (asins.length) q.set("asinSet", asins.join(","));
  try {
    const r = await amazonCall<{ errors?: AplusMessage[]; warnings?: AplusMessage[] }>(accountId, `${APLUS}/contentAsinValidations?${q}`, {
      method: "POST",
      json: { contentDocument: doc },
    });
    return [...(r?.errors ?? [])];
  } catch (e) {
    return errorsOf(e);
  }
}

/** Creates the document, or updates it when it already has a key. Returns the key and any warnings. */
export async function saveAplus(accountId: number, doc: ContentDocument, key: string | null): Promise<{ key: string; warnings: AplusMessage[] }> {
  const q = `marketplaceId=${mp(accountId)}`;
  try {
    const r = await amazonCall<{ contentReferenceKey: string; warnings?: AplusMessage[] }>(
      accountId,
      key ? `${APLUS}/contentDocuments/${encodeURIComponent(key)}?${q}` : `${APLUS}/contentDocuments?${q}`,
      { method: "POST", json: { contentDocument: doc } },
    );
    return { key: r.contentReferenceKey || key!, warnings: r.warnings ?? [] };
  } catch (e) {
    throw new AplusError("Amazon did not accept the A+ content.", errorsOf(e));
  }
}

/** Sets the ASINs the document shows on (this replaces the earlier list). */
export async function linkAsins(accountId: number, key: string, asins: string[]): Promise<AplusMessage[]> {
  try {
    const r = await amazonCall<{ warnings?: AplusMessage[] }>(accountId, `${APLUS}/contentDocuments/${encodeURIComponent(key)}/asins?marketplaceId=${mp(accountId)}`, {
      method: "POST",
      json: { asinSet: asins },
    });
    return r?.warnings ?? [];
  } catch (e) {
    throw new AplusError("Amazon did not link the ASINs.", errorsOf(e));
  }
}

export async function submitAplus(accountId: number, key: string): Promise<AplusMessage[]> {
  try {
    const r = await amazonCall<{ warnings?: AplusMessage[] }>(accountId, `${APLUS}/contentDocuments/${encodeURIComponent(key)}/approvalSubmissions?marketplaceId=${mp(accountId)}`, { method: "POST" });
    return r?.warnings ?? [];
  } catch (e) {
    throw new AplusError("Amazon did not take the A+ content for approval.", errorsOf(e));
  }
}

/** Status (DRAFT, SUBMITTED, APPROVED, REJECTED) and any messages. Amazon asks for at most one check an hour. */
export async function aplusStatus(accountId: number, key: string): Promise<{ status: string; messages: AplusMessage[] }> {
  const r = await amazonCall<{ contentRecord?: { contentMetadata?: { status?: string } }; warnings?: AplusMessage[] }>(
    accountId,
    `${APLUS}/contentDocuments/${encodeURIComponent(key)}?marketplaceId=${mp(accountId)}&includedDataSet=METADATA`,
  );
  return { status: r.contentRecord?.contentMetadata?.status ?? "UNKNOWN", messages: r.warnings ?? [] };
}

/** Makes sure the account can sign in to Amazon before a long send. */
export async function aplusReady(accountId: number) {
  await amazonToken(accountId);
}
