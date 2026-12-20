import { PageTabs, WATCH_TABS } from "@/components/PageTabs";
import Link from "next/link";
import { EVERY_CHOICES, listBaseline, listItems, listSites, whatsappConfigured, type WatchItem } from "@/lib/watch";
import { emailConfigured } from "@/lib/email";
import { checkSiteAction, deleteSiteAction, saveSiteAction, testAlertAction } from "@/app/watch-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const TZ = "Europe/London";
const asDate = (s: string) => new Date(s.replace(" ", "T") + "Z");
function dayLabel(s: string) {
  const d = asDate(s);
  const k = (x: Date) => x.toLocaleDateString("en-GB", { timeZone: TZ });
  const now = new Date();
  if (k(d) === k(now)) return "Today";
  if (k(d) === k(new Date(now.getTime() - 864e5))) return "Yesterday";
  return d.toLocaleDateString("en-GB", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
const time = (s: string) => asDate(s).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const NOTIFY = { none: "No alerts", email: "Email", whatsapp: "WhatsApp", both: "Email and WhatsApp" } as const;

function Card({ i, showSite }: { i: WatchItem; showSite: boolean }) {
  return (
    <a className="wi" href={i.url} target="_blank" rel="noreferrer noopener">
      {i.image ? <img src={i.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <div className="wi-noimg">No picture</div>}
      <div className="wi-body">
        <div className="wi-title" title={i.title}>{i.title}</div>
        <div className="wi-meta">
          {i.price && <b>{i.price}</b>}
          <span className="muted">{showSite ? `${i.site_name} · ` : ""}{time(i.first_seen)}</span>
        </div>
      </div>
    </a>
  );
}

export default async function WatchPage({ searchParams }: { searchParams: Promise<{ site?: string; msg?: string; error?: string; edit?: string; baseline?: string }> }) {
  const sp = await searchParams;
  const sites = listSites();
  const siteId = Number(sp.site) || undefined;
  const current = sites.find((s) => s.id === siteId);
  const items = listItems({ site: current?.id });
  const days = new Map<string, WatchItem[]>();
  for (const i of items) {
    const k = dayLabel(i.first_seen);
    if (!days.has(k)) days.set(k, []);
    days.get(k)!.push(i);
  }
  const editing = sites.find((s) => s.id === Number(sp.edit));
  const wa = whatsappConfigured();
  const em = emailConfigured();
  const biz = getSettings();
  const form = editing ?? null;
  return (
    <>
      <PageTabs items={WATCH_TABS} current="/watch" />
      <div className="spread">
        <h1>Website watch{current && <span className="muted" style={{ fontWeight: 500 }}> · {current.name}</span>}</h1>
      </div>
      <p className="hint">Add the link to a page that lists products, such as a supplier&apos;s “New in” or a category page. The app looks at it on a timer and shows any product that wasn&apos;t there before, with its picture, under the day it appeared.</p>
      {sp.msg && <p className="ok">{sp.msg}</p>}
      {sp.error && <p className="error">{sp.error}</p>}

      <div className="watch-layout">
        <div>
          <div className="watch-sites card">
            <Link href="/watch" className={!current ? "on" : ""}>
              <span>All websites</span>
              <span className="nav-count dark">{sites.reduce((t, s) => t + (s.item_count ?? 0), 0)}</span>
            </Link>
            {sites.map((s) => (
              <Link key={s.id} href={`/watch?site=${s.id}`} className={current?.id === s.id ? "on" : ""} title={s.url}>
                <span className="watch-site-name">
                  {!s.active && <span className="muted">⏸ </span>}
                  {s.name}
                  {s.last_error && <span className="error" title={s.last_error}> ⚠</span>}
                </span>
                <span className="nav-count dark">{s.item_count ?? 0}</span>
              </Link>
            ))}
            {!sites.length && <p className="muted" style={{ padding: "6px 10px" }}>No websites yet.</p>}
          </div>

          <form action={saveSiteAction} className="card stack" id="add">
            <h2 style={{ marginTop: 0 }}>{form ? `Edit ${form.name}` : "Add a website link"}</h2>
            {form && <input type="hidden" name="id" value={form.id} />}
            <label>Page link<input name="url" required placeholder="https://supplier.co.uk/collections/new-in" defaultValue={form?.url} /></label>
            <label>Name <span className="hint">(optional)</span><input name="name" placeholder="e.g. Socks World new in" defaultValue={form?.name} /></label>
            <label>
              Check
              <select name="every_min" defaultValue={form?.every_min ?? 60}>
                {EVERY_CHOICES.map(([m, l]) => <option key={m} value={m}>{l}</option>)}
              </select>
            </label>
            <label>
              Tell me by
              <select name="notify" defaultValue={form?.notify ?? (em ? "email" : "none")}>
                {Object.entries(NOTIFY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label>Email address<input name="email" type="email" defaultValue={form?.email ?? biz.business_email} placeholder="you@example.com" /></label>
            <label>WhatsApp number<input name="whatsapp" defaultValue={form?.whatsapp ?? biz.business_phone} placeholder="07…" /></label>
            {form && (
              <label>
                Status
                <select name="active" defaultValue={form.active ? "1" : "0"}>
                  <option value="1">Checking</option>
                  <option value="0">Paused</option>
                </select>
              </label>
            )}
            {!wa && <p className="hint">WhatsApp alerts need a Twilio account first (see the note below). Email alerts use your existing email settings{em ? "" : ", which are not set up yet"}.</p>}
            <div className="row">
              <SubmitButton pending={form ? "Saving..." : "Adding and looking..."}>{form ? "Save" : "Add and look now"}</SubmitButton>
              {form && <Link className="button secondary" href={`/watch?site=${form.id}`}>Cancel</Link>}
            </div>
          </form>

          <details className="card">
            <summary style={{ cursor: "pointer", fontWeight: 600 }}>Test alerts</summary>
            <form action={testAlertAction} className="row" style={{ marginTop: 10 }}>
              <input type="hidden" name="how" value="email" />
              <input name="to" placeholder="Email address" defaultValue={biz.business_email} style={{ flex: 1 }} />
              <button className="secondary" disabled={!em}>Send test email</button>
            </form>
            <form action={testAlertAction} className="row" style={{ marginTop: 8 }}>
              <input type="hidden" name="how" value="whatsapp" />
              <input name="to" placeholder="WhatsApp number" defaultValue={biz.business_phone} style={{ flex: 1 }} />
              <button className="secondary" disabled={!wa}>Send test WhatsApp</button>
            </form>
            {!wa && (
              <p className="hint" style={{ marginTop: 10 }}>
                WhatsApp needs a Twilio account. Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_WHATSAPP_FROM in Railway Variables, then restart.
              </p>
            )}
          </details>
        </div>

        <div>
          {current && (
            <div className="card watch-head">
              <div style={{ minWidth: 0 }}>
                <a href={current.url} target="_blank" rel="noreferrer noopener" className="watch-url">{current.url}</a>
                <div className="hint">
                  {EVERY_CHOICES.find(([m]) => m === current.every_min)?.[1] ?? `Every ${current.every_min} minutes`} · {NOTIFY[current.notify]}
                  {current.last_checked ? ` · last looked ${dayLabel(current.last_checked).toLowerCase()} ${time(current.last_checked)}` : ""}
                  {current.last_found != null ? ` · ${current.last_found} products on the page` : ""}
                  {!current.active ? " · paused" : ""}
                </div>
                {current.last_error && <div className="error">{current.last_error}</div>}
              </div>
              <div className="row" style={{ flexWrap: "nowrap" }}>
                <form action={checkSiteAction}>
                  <input type="hidden" name="id" value={current.id} />
                  <SubmitButton pending="Looking..." className="secondary">Check now</SubmitButton>
                </form>
                <Link className="button secondary" href={`/watch?site=${current.id}&edit=${current.id}#add`}>Edit</Link>
                <form action={deleteSiteAction}>
                  <input type="hidden" name="id" value={current.id} />
                  <ConfirmButton className="danger-outline" message={`Stop watching ${current.name} and remove its products from this page?`}>Remove</ConfirmButton>
                </form>
              </div>
            </div>
          )}

          {items.length === 0 ? (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                {sites.length ? "No new products yet. Anything added to your watched pages from now on shows here." : "Add your first website link on the left."}
              </p>
            </div>
          ) : (
            [...days.entries()].map(([day, list]) => (
              <section key={day} className="watch-day">
                <h2>{day} <span className="muted" style={{ fontWeight: 500, fontSize: 14 }}>· {list.length} new</span></h2>
                <div className="watch-grid">{list.map((i) => <Card key={i.id} i={i} showSite={!current} />)}</div>
              </section>
            ))
          )}

          {current && (
            <details className="card" style={{ marginTop: 16 }} open={sp.baseline === "1"}>
              <summary style={{ cursor: "pointer", fontWeight: 600 }}>Products already on the page when you added it</summary>
              <p className="hint">These were there on the first look, so they don&apos;t count as new. Shown so you can check the app reads the page correctly.</p>
              <div className="watch-grid">{listBaseline(current.id).map((i) => <Card key={i.id} i={i} showSite={false} />)}</div>
            </details>
          )}
        </div>
      </div>
    </>
  );
}
