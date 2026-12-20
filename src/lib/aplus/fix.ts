// A problem message can carry where to fix it: "[[fix:<target>|<button text>]] message".
// The page shows the message in plain words with a button that jumps to that place and highlights it.

export type Fix = { text: string; href?: string; label?: string };

/** Adds a fix link to a message. target: "#asins", "#brand", "#m-hero" or "listing" (the product's Listing & publish tab). */
export const withFix = (target: string, label: string, text: string) => `[[fix:${target}|${label}]] ${text}`;

export function parseFix(msg: string, productId: number): Fix {
  const m = /^\[\[fix:([^|\]]+)\|([^\]]+)\]\]\s*/.exec(msg);
  if (!m) return { text: msg };
  const href = m[1] === "listing" ? `/products/${productId}#where` : m[1];
  return { text: msg.slice(m[0].length), href, label: m[2] };
}
