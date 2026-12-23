import { StaleAppWatcher } from "@/components/StaleAppWatcher";
import { ImageZoom } from "@/components/ImageZoom";
import "./globals.css";
import { Suspense, type ReactNode } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { passwordExpired, secUser } from "@/lib/security";
import { logout } from "./actions";
import { currentUser } from "@/lib/users";
import { Sidebar } from "@/components/Sidebar";
import { BackBar } from "@/components/BackBar";
import { lookOnly } from "@/lib/moveMode";
import { orderGroups } from "@/lib/orderGroups";

export const metadata = { title: "ListFlow" };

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
        {user && (
          <Suspense>
            <Sidebar userName={user.name} logout={logout} groups={orderGroups().filter((g) => g.kind !== "supplier" || g.count > 0)} />
          </Suspense>
        )}
        <StaleAppWatcher />
        {user && <ImageZoom />}
        <main>{user && <Suspense><BackBar /></Suspense>}{lookOnly() && <p className="warn">Test copy: look only. Nothing can be saved here, and it is not connected to your shops.</p>}{children}</main>
      </body>
    </html>
  );
}
