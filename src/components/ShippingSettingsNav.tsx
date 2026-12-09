import Link from "next/link";

const TABS = [
  ["/settings/shipping-accounts", "Couriers & accounts"],
  ["/settings/shipping/services", "Services"],
  ["/settings/shipping/rules", "Rules"],
  ["/settings/shipping/costs", "Postage costs"],
  ["/settings/labels", "Label format"],
] as const;

/** Shipping set-up lives in one place in Settings: these tabs. Daily work is on Orders and Despatch. */
export function ShippingSettingsNav({ current }: { current: (typeof TABS)[number][0] }) {
  return (
    <>
      <p style={{ margin: "0 0 6px" }}><Link href="/settings">← Settings</Link></p>
      <h1 style={{ marginTop: 0, marginBottom: 8 }}>Shipping settings</h1>
      <nav className="subtabs">
        {TABS.map(([href, label]) => (
          <Link key={href} href={href} className={href === current ? "on" : ""}>{label}</Link>
        ))}
      </nav>
    </>
  );
}
