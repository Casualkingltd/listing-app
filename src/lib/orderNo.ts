/** ListFlow's own order number for every order, e.g. LF00065, from the order's id. */
export const orderNo = (id: number) => `LF${String(id).padStart(5, "0")}`;

/** The order id from a typed ListFlow order number (LF00065, LF-65, lf65), or null. */
export function idFromOrderNo(q: string): number | null {
  const m = q.trim().match(/^LF-?0*(\d+)$/i);
  return m ? Number(m[1]) : null;
}
