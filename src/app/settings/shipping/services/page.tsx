import { redirect } from "next/navigation";
import { listShippingAccounts } from "@/lib/shippingAccounts";

export const dynamic = "force-dynamic";

// Each courier now has its own services tab, on its page under Shipping integration.
export default async function Moved() {
  const acc = listShippingAccounts();
  const a = acc.find((x) => x.is_default) ?? acc[0];
  redirect(a ? `/settings/shipping-accounts/${a.id}?tab=services` : "/settings/shipping-accounts");
}
