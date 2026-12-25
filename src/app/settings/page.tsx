import Link from "next/link";
import { listShippingAccounts, courierInfo } from "@/lib/shippingAccounts";
import { listAccounts } from "@/lib/products";

export const dynamic = "force-dynamic";

type Tile = { href: string; title: string; text: string; icon: string; color: string };
const GROUPS: { title: string; tiles: Tile[] }[] = [
  {
    title: "Channels",
    tiles: [
      { href: "/settings/integrations", title: "Channels and integration", text: "Your eBay, Amazon, Etsy, TikTok, Temu and OnBuy accounts, whether each is connected, their default settings and fees", icon: "⛓", color: "#2f9e44" },
      { href: "/settings/offers", title: "Multi-buy offers", text: "Save 5% on any 2, 10% on any 3... on every eBay, Amazon and TikTok account, with a profit check", icon: "%", color: "#d6336c" },
    ],
  },
  {
    title: "Shipping",
    tiles: [
      { href: "/settings/shipping-accounts", title: "Couriers", text: "Your couriers (Evri, Royal Mail, DPD...), each with its own shipping services, rules and postage costs", icon: "⌂", color: "#0ca678" },
      { href: "/settings/labels", title: "Label format", text: "Print despatch notes on 6 × 4 inch thermal labels or A4", icon: "▤", color: "#ae3ec9" },
      { href: "/settings/customs", title: "Customs", text: "Customs details for parcels leaving the UK (EORI, IOSS, tariff code)", icon: "◍", color: "#2b7a9b" },
      { href: "/settings/returns", title: "Returns", text: "Your return address and the returns note printed on every despatch note", icon: "↺", color: "#e03131" },
    ],
  },
  {
    title: "Products and AI",
    tiles: [
      { href: "/settings/ai", title: "AI keys", text: "The Claude key that writes listings, and the Gemini key that makes pictures", icon: "✦", color: "#7c3aed" },
      { href: "/settings/claude", title: "Claude", text: "Let Claude add products from your folders and publish them when you say so (admins only)", icon: "✳", color: "#c2410c" },
      { href: "/categories", title: "Categories", text: "Your product categories, matched to each channel's category, with size charts", icon: "⊞", color: "#1971c2" },
      { href: "/prompts", title: "AI prompts", text: "How the AI writes listings for each category and channel", icon: "✎", color: "#9c36b5" },
      { href: "/settings/misc", title: "Defaults and cut-offs", text: "Listing and product defaults, stock control, daily cut-off times and shipping file defaults", icon: "⋯", color: "#94a52b" },
      { href: "/settings/photos", title: "Photo settings", text: "How photos are made ready for each channel", icon: "▣", color: "#e8590c" },
      { href: "/export", title: "Export listings", text: "Spreadsheets for a channel's bulk upload tool, for accounts not connected directly", icon: "⇩", color: "#5c7cfa" },
    ],
  },
  {
    title: "Business",
    tiles: [
      { href: "/settings/company", title: "Company address", text: "Your trading address, VAT number and contact details", icon: "⌖", color: "#1971c2" },
      { href: "/people", title: "Users", text: "The people who can sign in to ListFlow", icon: "☺", color: "#e8590c" },
      { href: "/settings/data", title: "My data", text: "Download your orders, or erase buyers' details from old orders", icon: "◫", color: "#a07a2c" },
      { href: "/settings/activity", title: "Activity log", text: "Who signed in, and who opened or downloaded buyers' details (admins only)", icon: "☰", color: "#5c7cfa" },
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
        {stores.length} channel{stores.length === 1 ? "" : "s"} · {ship.length} courier account{ship.length === 1 ? "" : "s"}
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
