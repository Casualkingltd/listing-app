import "./globals.css";
import type { ReactNode } from "react";
import { logout } from "./actions";
import { currentUser } from "@/lib/users";
import { Sidebar } from "@/components/Sidebar";

export const metadata = { title: "Listing App" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const user = await currentUser();
  return (
    <html lang="en-GB">
      <body className={user ? "with-sidebar" : ""}>
        {user && <Sidebar userName={user.name} logout={logout} />}
        <main>{children}</main>
      </body>
    </html>
  );
}
