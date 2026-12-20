// Amazon's product type schemas narrow some lists by other details: which sizes are allowed in
// apparel_size depends on its size system and size class and on the item's age range and gender
// (allOf → if/then/else chains). This reads those rules for one item, so a value is checked against
// the list that really applies to it, not only against the long list of every size Amazon knows.

type S = Record<string, unknown>;
const obj = (x: unknown): S | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as S) : null);
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether the data meets the schema. Only the keywords Amazon's conditions use are checked; others pass. */
export function meets(schema: unknown, data: unknown): boolean {
  if (schema === true || schema === undefined) return true;
  if (schema === false) return false;
  const s = obj(schema);
  if (!s) return true;
  if ("const" in s && !same(s.const, data)) return false;
  if (Array.isArray(s.enum) && !s.enum.some((e) => same(e, data))) return false;
  const o = obj(data);
  if (o && Array.isArray(s.required) && !(s.required.every((k) => o[String(k)] !== undefined && o[String(k)] !== null))) return false;
  if (obj(s.properties) && o) {
    for (const [k, sub] of Object.entries(s.properties as S)) if (k in o && !meets(sub, o[k])) return false;
  }
  if (Array.isArray(data)) {
    if (obj(s.items) && !data.every((d) => meets(s.items, d))) return false;
    if ("contains" in s && !data.some((d) => meets(s.contains, d))) return false;
    if (typeof s.minItems === "number" && data.length < s.minItems) return false;
  }
  if ("not" in s && meets(s.not, data)) return false;
  if (Array.isArray(s.allOf) && !s.allOf.every((x) => meets(x, data))) return false;
  if (Array.isArray(s.anyOf) && !s.anyOf.some((x) => meets(x, data))) return false;
  if (Array.isArray(s.oneOf) && s.oneOf.filter((x) => meets(x, data)).length !== 1) return false;
  if ("if" in s) {
    const branch = meets(s.if, data) ? s.then : s.else;
    if (branch !== undefined && !meets(branch, data)) return false;
  }
  return true;
}

/** The schema and every part of it that applies to this data (allOf parts, and the then or else of each if). */
function applying(schema: unknown, data: unknown, out: S[] = []): S[] {
  const s = obj(schema);
  if (!s) return out;
  out.push(s);
  for (const x of list(s.allOf)) applying(x, data, out);
  if ("if" in s) applying(meets(s.if, data) ? s.then : s.else, data, out);
  return out;
}

/**
 * The values allowed for one field of a detail with parts, for this item as it is now:
 * e.g. apparel_size → size, given the item's apparel_size size_system and size_class, age range and gender.
 * root: the whole schema (properties and allOf). attrs: the item's details. Returns the codes and
 * their names, or null when the schema has no list for it.
 */
export function allowedFor(root: unknown, attrs: Record<string, unknown>, key: string, field: string): { codes: string[]; names: Record<string, string> } | null {
  const element = list(attrs[key])[0];
  const atRoot = applying(root, attrs);
  const atKey = atRoot.flatMap((s) => applying(obj(s.properties)?.[key], attrs[key]));
  const atItem = atKey.flatMap((s) => applying(s.items, element));
  const atField = atItem.flatMap((s) => applying(obj(s.properties)?.[field], obj(element)?.[field]));
  let codes: string[] | null = null;
  const names: Record<string, string> = {};
  for (const s of atField) {
    if (!Array.isArray(s.enum)) continue;
    const e = s.enum.map(String);
    const n = Array.isArray(s.enumNames) && s.enumNames.length === e.length ? s.enumNames.map(String) : null;
    e.forEach((c, i) => {
      if (n && !names[c]) names[c] = n[i];
    });
    codes = codes ? codes.filter((c) => e.includes(c)) : e;
  }
  return codes ? { codes, names } : null;
}

/** Whether one schema part says a field must not be there: false, "not required", or at most 0 of it. */
function forbids(s: S, field: string): boolean {
  const p = obj(s.properties)?.[field];
  if (p === false) return true;
  const po = obj(p);
  if (po && (po.maxItems === 0 || po.maxUniqueItems === 0 || po.maxLength === 0)) return true;
  const not = obj(s.not);
  if (not && Array.isArray(not.required) && not.required.length === 1 && String(not.required[0]) === field) return true;
  return false;
}

/**
 * The parts of a detail with parts that Amazon's rules do not allow for this item as it is now, e.g.
 * bottoms_size → body_type when the size class is one without body types ("Expected at most '0' of field
 * 'Bottoms Body Type'"), from the rules that apply to it. Anything missed here is taken out when Amazon refuses it.
 */
export function notAllowedParts(root: unknown, attrs: Record<string, unknown>, key: string): string[] {
  const element = obj(list(attrs[key])[0]);
  if (!element) return [];
  const atRoot = applying(root, attrs);
  const atKey = atRoot.flatMap((s) => applying(obj(s.properties)?.[key], attrs[key]));
  const atItem = atKey.flatMap((s) => applying(s.items, element));
  const out: string[] = [];
  for (const field of Object.keys(element)) {
    if (field === "marketplace_id" || field === "language_tag" || field === "value" || field === "size") continue;
    if (atItem.some((s) => forbids(s, field))) out.push(field);
  }
  return out;
}

/** Amazon's "the field 'Bottoms Body Type' for the attribute 'Bottoms Size' is not allowed": the part and the detail, by title. */
export function refusedParts(message: string): { field: string; attribute: string }[] {
  return [...message.matchAll(/the field '([^']+)' for the attribute '([^']+)' is not allowed/gi)].map((m) => ({ field: m[1], attribute: m[2] }));
}
