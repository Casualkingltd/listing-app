import Link from "next/link";
import { listShippingAccounts, courierInfo } from "@/lib/shippingAccounts";
import { listAccounts } from "@/lib/products";

export const dynamic = "force-dynamic";

const TILES: { href: string; title: string; text: string; icon: string; color: string }[] = [
  { href: "/settings/integrations", title: "Integrations", text: "Connect and manage your online stores and courier accounts, so orders come in and labels go out by themselves", icon: "⛓", color: "#2f9e44" },
  { href: "/settings/company", title: "Company address", text: "Set up and manage your trading and return addresses", icon: "⌖", color: "#1c7ed6" },
  { href: "/people", title: "User management", text: "Set up and manage the people who can sign in to ListFlow", icon: "☺", color: "#e8590c" },
  { href: "/accounts#defaults", title: "Trading names", text: "Your selling accounts and the brand, policies and defaults each one trades with", icon: "▦", color: "#1098ad" },
  { href: "/settings/shipping-accounts", title: "Shipping accounts", text: "Set up and manage your Evri, Royal Mail, DPD and other courier accounts, as many as you need", icon: "⌂", color: "#0ca678" },
  { href: "/couriers", title: "Shipping services", text: "See your shipping services, their upload file layouts and which one is the default", icon: "⛟", color: "#5f3dc4" },
  { href: "/settings/labels", title: "Label format", text: "Choose the size your despatch notes print at: 6 × 4 inch thermal labels or A4", icon: "▤", color: "#ae3ec9" },
  { href: "/couriers#rules", title: "Shipping rules", text: "Set up rules that choose the courier and service for each order automatically", icon: "⚑", color: "#c92a2a" },
  { href: "/settings/returns", title: "Returns", text: "Your return address and the returns note printed on every despatch note", icon: "↺", color: "#e03131" },
  { href: "/settings/data", title: "My data", text: "Download your orders, or erase customers' details from old orders", icon: "◫", color: "#a07a2c" },
  { href: "/settings/customs", title: "Customs", text: "Manage your customs details for parcels leaving the UK (EORI, IOSS, tariff code)", icon: "◍", color: "#2b7a9b" },
  { href: "/settings/misc", title: "Miscellaneous", text: "Daily workflow, listing defaults, shipping file defaults and photo settings", icon: "⋯", color: "#94a52b" },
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
      <div className="tiles">
        {TILES.map((t) => (
          <Link key={t.href} href={t.href} className="tile">
            <div className="tile-head">
              <span className="tile-icon" style={{ background: t.color }}>{t.icon}</span>
              <strong>{t.title}</strong>
            </div>
            <p>{t.text}</p>
          </Link>
        ))}
      </div>
    </>
  );
}
