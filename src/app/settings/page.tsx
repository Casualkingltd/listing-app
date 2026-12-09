import Link from "next/link";
import { listShippingAccounts, courierInfo } from "@/lib/shippingAccounts";
import { listAccounts } from "@/lib/products";

export const dynamic = "force-dynamic";

type Tile = { href: string; title: string; text: string; icon: string; color: string };
const GROUPS: { title: string; tiles: Tile[] }[] = [
  {
    title: "Shipping",
    tiles: [
      { href: "/settings/shipping-accounts", title: "Couriers & accounts", text: "Your Evri, Royal Mail, DPD and other courier accounts, as many as you need, and which one is the default", icon: "⌂", color: "#0ca678" },
      { href: "/settings/shipping/services", title: "Shipping services", text: "The ways you send parcels (e.g. Evri 48) and the upload file each one uses", icon: "⛟", color: "#5f3dc4" },
      { href: "/settings/shipping/rules", title: "Shipping rules", text: "Rules that choose the service for each order by itself: by account, weight, value or postcode", icon: "⚑", color: "#c92a2a" },
      { href: "/settings/shipping/costs", title: "Postage costs", text: "What each Evri band and parcel size costs you, used for profit on every channel", icon: "£", color: "#1c7ed6" },
      { href: "/settings/labels", title: "Label format", text: "Print despatch notes on 6 × 4 inch thermal labels or A4", icon: "▤", color: "#ae3ec9" },
      { href: "/settings/customs", title: "Customs", text: "Customs details for parcels leaving the UK (EORI, IOSS, tariff code)", icon: "◍", color: "#2b7a9b" },
    ],
  },
  {
    title: "Business",
    tiles: [
      { href: "/settings/integrations", title: "Integrations", text: "Your online stores and courier accounts in one list, and whether each is connected", icon: "⛓", color: "#2f9e44" },
      { href: "/settings/company", title: "Company address", text: "Your trading and return addresses, VAT number and contact details", icon: "⌖", color: "#1971c2" },
      { href: "/accounts#defaults", title: "Trading names", text: "Your selling accounts and the brand, policies and defaults each one trades with", icon: "▦", color: "#1098ad" },
      { href: "/people", title: "User management", text: "The people who can sign in to ListFlow", icon: "☺", color: "#e8590c" },
    ],
  },
  {
    title: "Orders and data",
    tiles: [
      { href: "/settings/returns", title: "Returns", text: "Your return address and the returns note printed on every despatch note", icon: "↺", color: "#e03131" },
      { href: "/settings/data", title: "My data", text: "Download your orders, or erase customers' details from old orders", icon: "◫", color: "#a07a2c" },
      { href: "/settings/misc", title: "Miscellaneous", text: "Daily cut-off times, listing defaults, shipping file defaults and photo settings", icon: "⋯", color: "#94a52b" },
    ],
  },
];

export default async function SettingsPage() {
  const ship = listShippingAccounts();
  const def = ship.find((a) => a.is_default);
  const stores = listAccounts();
  return (
    <>
      <h1>Settings</h1>
      <p className="muted" style={{ marginTop: -6 }}>
        {stores.length} selling account{stores.length === 1 ? "" : "s"} · {ship.length} shipping account{ship.length === 1 ? "" : "s"}
        {def && <> · default courier <strong>{courierInfo(def.courier).label}{def.name !== courierInfo(def.courier).label ? ` (${def.name})` : ""}</strong></>}
      </p>
      {GROUPS.map((g) => (
        <section key={g.title}>
          <h2 className="settings-group">{g.title}</h2>
          <div className="tiles">
            {g.tiles.map((t) => (
              <Link key={t.href} href={t.href} className="tile">
                <div className="tile-head">
                  <span className="tile-icon" style={{ background: t.color }}>{t.icon}</span>
                  <strong>{t.title}</strong>
                </div>
                <p>{t.text}</p>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
