import Link from "next/link";

/** Header for one settings page: the title with a link back to the Settings tiles and a short line. */
export function SettingsShell({ title, intro, saved, children }: { title: string; intro?: string; saved?: boolean; children: React.ReactNode }) {
  return (
    <>
      <h1 style={{ marginTop: 0 }}><Link href="/settings">Settings</Link> <span className="muted">/</span> {title}</h1>
      {intro && <p className="muted" style={{ marginTop: -6 }}>{intro}</p>}
      {saved && <p className="ok">Saved.</p>}
      {children}
    </>
  );
}
