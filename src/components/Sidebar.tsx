"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

const SECTIONS: { title: string; links: [string, string, string][] }[] = [
  { title: "", links: [["/", "Home", "⌂"]] },
  { title: "Listings", links: [["/products", "Products", "▦"], ["/products/new", "Add product", "＋"], ["/photos", "Photo room", "▣"], ["/studio", "Image studio", "✧"], ["/categories", "Categories", "⊞"], ["/prompts", "AI prompts", "✎"], ["/export", "Export", "⇩"]] },
  { title: "Orders", links: [["/orders", "Orders", "☰"], ["/shipping", "Despatch", "➤"], ["/profit", "Profit", "£"]] },
  { title: "Stock & buying", links: [["/stock", "Stock", "▤"], ["/purchasing", "Purchase orders", "✉"], ["/suppliers", "Suppliers", "⚑"]] },
  { title: "Market watch", links: [["/watch", "Watch list", "◉"], ["/price-watch", "Price watch", "⇅"]] },
  { title: "", links: [["/settings", "Settings", "⚙"]] },
];

type Group = { key: string; label: string; kind: string; count: number };

export function Sidebar({ userName, logout, groups = [] }: { userName: string; logout: () => Promise<void>; groups?: Group[] }) {
  const path = usePathname();
  const sp = useSearchParams();
  const group = path === "/orders" ? sp.get("group") : null;
  // Settings also covers People and the account pages; Products covers each product's page.
  const active = (href: string) =>
    href === "/" ? path === "/"
    : href === "/products" ? path === "/products" || (path.startsWith("/products/") && path !== "/products/new")
    : href === "/settings" ? path.startsWith("/settings") || path.startsWith("/people") || path.startsWith("/accounts")
    : path === href || path.startsWith(href + "/");
  return (
    <aside className="sidebar">
      <Link href="/" className="brand"><span className="logo">LF</span> ListFlow</Link>
      <nav>
        {SECTIONS.map((s) => (
          <div key={s.title || s.links[0][0]} className="nav-section">
            {s.title && <div className="nav-title">{s.title}</div>}
            {s.links.map(([href, label, icon]) => (
              <div key={href}>
                <Link href={href} className={active(href) && !(href === "/orders" && group) ? "active" : ""}>
                  <span className="nav-icon" aria-hidden>{icon}</span>{label}
                </Link>
                {href === "/orders" && groups.length > 0 && (
                  <div className="nav-sub">
                    {groups.map((g) => (
                      <Link key={g.key} href={`/orders?group=${g.key}`} className={group === g.key ? "active" : ""} title={g.kind === "supplier" ? `Orders for ${g.label}` : g.label}>
                        <span className="nav-sub-label">{g.label}</span>
                        {g.count > 0 && <span className="nav-count">{g.count}</span>}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
      </nav>
      <form action={logout} className="sidebar-user">
        <span className="avatar">{userName.slice(0, 1).toUpperCase()}</span>
        <span className="name">{userName}</span>
        <button className="link-button">Sign out</button>
      </form>
    </aside>
  );
}
