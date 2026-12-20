import Link from "next/link";

/** Tabs that join two related pages into one place (Photos: room + studio; Market watch: websites + prices). */
export function PageTabs({ items, current }: { items: [href: string, label: string][]; current: string }) {
  return (
    <nav className="ptabs" aria-label="Pages in this section">
      {items.map(([href, label]) => (
        <Link key={href} href={href} className={href === current ? "active" : ""} aria-current={href === current ? "page" : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

export const PHOTO_TABS: [string, string][] = [["/photos", "Photo room"], ["/studio", "Image studio"]];
export const WATCH_TABS: [string, string][] = [["/watch", "Website watch"], ["/price-watch", "Price watch"]];
