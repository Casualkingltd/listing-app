import Anthropic from "@anthropic-ai/sdk";
import { aiKey } from "./aiKey";
import { extractJson } from "./ai";

// Amazon's product types (SHIRT, PANTS, ...) each list the details a listing must have,
// e.g. Fabric Type and Country of Origin. ListFlow sends what it knows; every other required
// detail is filled here by the AI from the product's own facts, in the exact shape Amazon's
// schema asks for, and kept on the product so each account and each re-publish reuses it.

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";

export type AmazonFill = { common: Record<string, unknown>; per_sku: Record<string, Record<string, unknown>>; /** Details Amazon asked for in its replies though its schema did not list them: sent up front from then on. */ learned?: string[] };
export type FieldAsk = { name: string; schema: unknown; problem?: string };

/** Cuts a property schema down to what matters for writing a value. */
export function trimSchema(s: unknown, depth = 0): unknown {
  if (Array.isArray(s)) return s.map((x) => trimSchema(x, depth + 1));
  if (!s || typeof s !== "object") return s;
  const out: Record<string, unknown> = {};
  const o = s as Record<string, unknown>;
  const enumLen = Array.isArray(o.enum) ? o.enum.length : 0;
  for (const [k, v] of Object.entries(o)) {
    if (["examples", "editable", "hidden", "$id", "$lifecycle", "selectors", "minUniqueItems", "maxUniqueItems", "maxUtf8ByteLength", "minUtf8ByteLength", "default"].includes(k)) continue;
    // Long lists (e.g. every country): the codes alone are enough.
    if (k === "enumNames" && enumLen > 60) continue;
    if (k === "enum" && enumLen > 400) continue;
    if (k === "description" && typeof v === "string") {
      out[k] = v.slice(0, 300);
      continue;
    }
    out[k] = depth > 8 ? undefined : trimSchema(v, depth + 1);
  }
  return out;
}

const SYSTEM = `You fill in the required product details for an Amazon UK listing (Selling Partner API, Listings Items, JSON attribute format).
For each field you get its JSON Schema. Return the attribute value exactly as the schema describes: an array of objects with the right property names, units and allowed values (use the enum code, not its display name).
Rules:
- Use the seller's facts first, exactly (e.g. their fabric or country of origin). Then what the photos-based listing text, title and bullets say.
- When the facts do not say, choose the most accurate, conservative value a careful UK seller would pick for this kind of product. Prefer a neutral value the schema allows (for example "Not applicable", "No", "Unknown" or "Generic") over guessing a claim.
- Never invent safety certifications, warnings, hazardous-goods status that suggests danger, or a barcode.
- Text values in UK English, short and plain.
- You may leave out marketplace_id and language_tag: they are added for you.
- A field whose value differs by variation (e.g. its size or colour) goes under per_sku for every SKU; everything else goes under common.
Reply with one JSON object only, no other text: {"common": {"field_name": [ ... ]}, "per_sku": {"SKU": {"field_name": [ ... ]}}}`;

export async function aiAmazonFields(input: {
  productType: string;
  facts: string;
  fields: FieldAsk[];
  variants: { sku: string; options: Record<string, string> }[];
}): Promise<AmazonFill> {
  const client = new Anthropic({ apiKey: aiKey() });
  const text = [
    `Amazon product type: ${input.productType}`,
    `PRODUCT FACTS:\n${input.facts}`,
    input.variants.length ? `VARIATIONS (SKU: options):\n${input.variants.map((v) => `${v.sku}: ${Object.entries(v.options).map(([k, x]) => `${k} ${x}`).join(", ")}`).join("\n")}` : "No variations: use common only.",
    `FIELDS TO FILL:\n${input.fields
      .map((f) => `### ${f.name}${f.problem ? `\nAmazon refused the last value: ${f.problem}` : ""}\n${JSON.stringify(trimSchema(f.schema))}`)
      .join("\n\n")}`,
  ].join("\n\n");
  try {
    const r = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 12000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "low" },
      messages: [{ role: "user", content: text }],
    });
    const out = extractJson(r.content.map((b) => (b.type === "text" ? b.text : "")).join("")) as Partial<AmazonFill> | undefined;
    if (!out) throw new Error("its answer could not be read");
    return { common: out.common ?? {}, per_sku: out.per_sku ?? {} };
  } catch (e) {
    throw new Error(`The AI could not fill Amazon's required details (${e instanceof Error ? e.message : e}).`);
  }
}
