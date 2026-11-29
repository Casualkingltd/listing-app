"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const SECTIONS: { title: string; links: [string, string, string][] }[] = [
  { title: "Selling", links: [["/", "Products", "▦"], ["/products/new", "Add product", "＋"], ["/prompts", "AI prompts", "✎"], ["/accounts", "Selling accounts", "◎"], ["/export", "Export", "⇩"]] },
  { title: "Orders", links: [["/orders", "Orders", "☰"], ["/shipping", "Shipping", "➤"], ["/couriers", "Couriers", "⛟"]] },
  { title: "Stock & buying", links: [["/stock", "Stock", "▤"], ["/purchasing", "Purchase orders", "✉"], ["/suppliers", "Suppliers", "⌂"]] },
  { title: "Admin", links: [["/settings", "Settings", "⚙"], ["/people", "People", "☺"]] },
];

export function Sidebar({ userName, logout }: { userName: string; logout: () => Promise<void> }) {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" || (path.startsWith("/products/") && path !== "/products/new") : path === href || path.startsWith(href + "/"));
  return (
    <aside className="sidebar">
      <Link href="/" className="brand"><span className="logo">LA</span> Listing App</Link>
      <nav>
        {SECTIONS.map((s) => (
          <div key={s.title} className="nav-section">
            <div className="nav-title">{s.title}</div>
            {s.links.map(([href, label, icon]) => (
              <Link key={href} href={href} className={active(href) ? "active" : ""}>
                <span className="nav-icon" aria-hidden>{icon}</span>{label}
              </Link>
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
