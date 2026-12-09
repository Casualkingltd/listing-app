import Link from "next/link";

/** Header for one settings page: a way back to the Settings tiles, the title and a short line. */
export function SettingsShell({ title, intro, saved, children }: { title: string; intro?: string; saved?: boolean; children: React.ReactNode }) {
  return (
    <>
      <p style={{ margin: "0 0 6px" }}><Link href="/settings">← Settings</Link></p>
      <h1 style={{ marginTop: 0 }}>{title}</h1>
      {intro && <p className="muted" style={{ marginTop: -6 }}>{intro}</p>}
      {saved && <p className="ok">Saved.</p>}
      {children}
    </>
  );
}
