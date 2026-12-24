/** A barcode OnBuy can use (8, 12, 13 or 14 digits with a correct last digit), or null. */
export function cleanBarcode(v: unknown): string | null {
  let d = String(v ?? "").trim().replace(/[\s-]/g, "");
  if (!/^(\d{8}|\d{12,14})$/.test(d)) return null;
  const n = [...d].map(Number);
  const check = n.pop()!;
  const sum = n.reverse().reduce((t, x, i) => t + x * (i % 2 ? 1 : 3), 0);
  if ((10 - (sum % 10)) % 10 !== check) return null;
  // The same number can be written with extra zeros in front: always kept the short way, so doubles are seen.
  while (d.length > 12 && d[0] === "0") d = d.slice(1);
  return d;
}
