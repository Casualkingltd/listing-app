import { redirect } from "next/navigation";
import { listShippingAccounts } from "@/lib/shippingAccounts";

export const dynamic = "force-dynamic";

// Each courier now has its own costs tab, on its page under Shipping integration.
export default async function Moved() {
  const acc = listShippingAccounts();
  const a = acc.find((x) => x.courier === "evri" && x.is_default) ?? acc.find((x) => x.courier === "evri") ?? acc[0];
  redirect(a ? `/settings/shipping-accounts/${a.id}?tab=costs` : "/settings/shipping-accounts");
}
