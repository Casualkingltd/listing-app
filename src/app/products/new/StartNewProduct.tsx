"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { clearFormMemory } from "@/components/FormMemory";
import { keepFiles, keepJson, stampSent } from "@/lib/keepDraft";

export const LAST_MADE = "lf.lastMade";

/** Leaves the product just made (or changed) and opens an empty Add product form. */
export function StartNewProduct() {
  const router = useRouter();
  return (
    <p style={{ marginTop: 0 }}>
      <button
        type="button"
        onClick={() => {
          try {
            localStorage.removeItem(LAST_MADE);
            ["addproduct", "addproduct:variations", "addproduct:sku"].forEach(clearFormMemory);
          } catch {}
          stampSent();
          router.push("/products/new");
        }}
      >
        ＋ Start a new product
      </button>{" "}
      <span className="hint">Starts an empty form. This product stays as it is.</span>
    </p>
  );
}

/** On the product page right after it was made: Back to Add product opens it again, filled in, until a new product is started. */
export function RememberMade({ id }: { id: number }) {
  useEffect(() => {
    try {
      // Once per product: coming back to this page later must not forget a new product started since.
      if (localStorage.getItem(`${LAST_MADE}.done`) === String(id)) return;
      localStorage.setItem(`${LAST_MADE}.done`, String(id));
      localStorage.setItem(LAST_MADE, String(id));
    } catch {}
    stampSent();
  }, [id]);
  return null;
}

/** On the product page after changes were saved: the photos, screenshots and prices kept for that change are forgotten (they are saved now). */
export function ForgetChange({ id }: { id: number }) {
  useEffect(() => {
    const k = `addproduct:edit:${id}`;
    keepFiles(`photos:${k}`, []);
    keepFiles(`shots:${k}`, []);
    keepJson(`targets:p${id}`, null);
    keepJson(`read:shots:${k}`, null);
  }, [id]);
  return null;
}
