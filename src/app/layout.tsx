import "./globals.css";
import Link from "next/link";
import type { ReactNode } from "react";
import { logout } from "./actions";
import { currentUser } from "@/lib/users";

export const metadata = { title: "Listing App" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const user = await currentUser();
  return (
    <html lang="en-GB">
      <body>
        {user && (
        <header className="topbar">
          <Link href="/" className="brand">Listing App</Link>
          <nav>
            <Link href="/">Products</Link>
            <Link href="/products/new">Add product</Link>
            <Link href="/orders">Orders</Link>
            <Link href="/stock">Stock</Link>
            <Link href="/purchasing">Purchase orders</Link>
            <Link href="/shipping">Shipping</Link>
            <Link href="/couriers">Couriers</Link>
            <Link href="/suppliers">Suppliers</Link>
            <Link href="/accounts">Accounts</Link>
            <Link href="/export">Export</Link>
            <Link href="/settings">Settings</Link>
            <Link href="/people">People</Link>
          </nav>
          <form action={logout} className="row" style={{ marginLeft: "auto", color: "#e5e7eb" }}>
            {user.name}
            <button className="secondary" style={{ padding: "4px 10px" }}>Sign out</button>
          </form>
        </header>
        )}
        <main>{children}</main>
      </body>
    </html>
  );
}
