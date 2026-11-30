import "./globals.css";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { passwordExpired, secUser } from "@/lib/security";
import { logout } from "./actions";
import { currentUser } from "@/lib/users";
import { Sidebar } from "@/components/Sidebar";

export const metadata = { title: "Listing App" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const user = await currentUser();
  if (user) {
    const path = (await headers()).get("x-pathname") ?? "";
    const u = secUser(user.id);
    if (u && passwordExpired(u) && path && path !== "/change-password") redirect("/change-password");
  }
  return (
    <html lang="en-GB">
      <body className={user ? "with-sidebar" : ""}>
        {user && <Sidebar userName={user.name} logout={logout} />}
        <main>{children}</main>
      </body>
    </html>
  );
}
