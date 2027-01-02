import { productsToPrint } from "@/lib/productPrint";
import { getSettings } from "@/lib/settings";
import { ProductList } from "./ProductList";

export const dynamic = "force-dynamic";
export const metadata = { title: "Product list" };

/** The products chosen on the Products page, to print and take to the supplier. */
export default async function PrintProducts({ searchParams }: { searchParams: Promise<{ q?: string; supplier?: string; ids?: string; not?: string }> }) {
  const { q, supplier, ids, not } = await searchParams;
  const s = getSettings();
  const from = [s.business_name, s.business_email, s.business_phone].filter(Boolean).join(" · ");
  const date = new Date().toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" });
  return <ProductList suppliers={productsToPrint({ q, supplier, ids, not })} from={from} date={date} />;
}
