import * as cheerio from "cheerio";

export type SourceInfo = {
  text: string; // readable text for the AI
  imageUrls: string[]; // product images found on the page
  truncated: boolean;
};

const MAX_TEXT = 60_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";

export async function fetchPage(url: string): Promise<SourceInfo> {
  const u = new URL(url);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only http and https links work");
  const res = await fetch(u, {
    headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" },
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`The page returned ${res.status}. Try saving the page and uploading it instead.`);
  const html = await res.text();
  return parseHtml(html, res.url || url);
}

export function parseHtml(html: string, baseUrl?: string): SourceInfo {
  const $ = cheerio.load(html);
  const abs = (src?: string) => {
    if (!src) return null;
    try {
      return new URL(src, baseUrl).toString();
    } catch {
      return null;
    }
  };

  const parts: string[] = [];
  const images = new Set<string>();

  const title = $("title").first().text().trim();
  if (title) parts.push(`PAGE TITLE: ${title}`);
  const metaDesc = $('meta[name="description"]').attr("content");
  if (metaDesc) parts.push(`META DESCRIPTION: ${metaDesc}`);
  $('meta[property^="og:"], meta[property^="product:"]').each((_, el) => {
    const p = $(el).attr("property");
    const c = $(el).attr("content");
    if (!p || !c) return;
    if (p === "og:image" || p === "og:image:secure_url") {
      const a = abs(c);
      if (a) images.add(a);
    } else parts.push(`${p}: ${c}`);
  });

  // Structured product data (most shops include this)
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text();
    try {
      const json = JSON.parse(raw);
      const nodes = ([] as unknown[]).concat(json, (json && json["@graph"]) || []);
      for (const n of nodes as Record<string, unknown>[]) {
        const t = n && n["@type"];
        if (t === "Product" || (Array.isArray(t) && t.includes("Product"))) {
          parts.push(`STRUCTURED PRODUCT DATA: ${JSON.stringify(n).slice(0, 8000)}`);
          const img = n["image"];
          for (const i of ([] as unknown[]).concat(img || [])) {
            const s = typeof i === "string" ? i : (i as { url?: string })?.url;
            const a = abs(s);
            if (a) images.add(a);
          }
        }
      }
    } catch {
      /* ignore bad JSON-LD */
    }
  });

  $("img").each((_, el) => {
    if (images.size >= 12) return;
    const src = $(el).attr("data-old-hires") || $(el).attr("data-src") || $(el).attr("src");
    const a = abs(src);
    if (!a || a.startsWith("data:")) return;
    const w = Number($(el).attr("width") || 0);
    if (w && w < 200) return;
    if (/sprite|logo|icon|pixel|badge|avatar/i.test(a)) return;
    images.add(a);
  });

  $("script, style, noscript, svg, nav, footer, header, iframe, form").remove();
  const body = $("body").text().replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  parts.push(`PAGE TEXT:\n${body}`);

  let text = parts.join("\n\n");
  const truncated = text.length > MAX_TEXT;
  if (truncated) text = text.slice(0, MAX_TEXT);
  return { text, imageUrls: [...images].slice(0, 12), truncated };
}

export async function downloadImage(url: string): Promise<Buffer | null> {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "image/*" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const type = res.headers.get("content-type") || "";
    if (!type.startsWith("image/")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 1500 ? buf : null;
  } catch {
    return null;
  }
}
