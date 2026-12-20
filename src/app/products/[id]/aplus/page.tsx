import Link from "next/link";
import { notFound } from "next/navigation";
import { getProduct, getTargets } from "@/lib/products";
import { accountOptions } from "@/lib/pickers";
import { parseFix } from "@/lib/aplus/fix";
import { DirtyNote } from "@/components/DirtyNote";
import { SubmitButton } from "@/components/SubmitButton";
import { AplusSaveBar } from "@/components/AplusSaveBar";
import { listAplus } from "@/lib/aplus/store";
import { aplusNextStep } from "@/lib/productTabs";
import { AutoRefresh } from "@/components/AutoRefresh";
import { defaultInstructions, getAplus, minutesUntilCheck, productPhotos } from "@/lib/aplus/store";
import { imageAiReady } from "@/lib/aplus/imageAi";
import { ICONS, LIMITS, MODULE_INFO, type AmazonSide, type Module } from "@/lib/aplus/types";
import { aplusCheckAction, aplusFindAsinsAction, aplusRedesignAction, aplusSaveAction, aplusSceneAction, aplusSendAction, aplusWriteAction } from "@/app/aplus-actions";
import { engineOf, unfinished, type Unfinished } from "@/lib/aplus/design";
import { geminiReady } from "@/lib/aplus/gemini";

export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; cls: string; note: string }> = {
  SUBMITTED: { label: "Waiting for Amazon's review", cls: "publishing", note: "Amazon usually reviews A+ within 7 working days. ListFlow checks every hour." },
  APPROVED: { label: "Approved and live", cls: "approved", note: "It shows on the ASINs below. It can take a day to appear on the page." },
  REJECTED: { label: "Rejected", cls: "error", note: "Open A+ Content Manager in Seller Central to read Amazon's reasons, change the words or pictures here, then send again." },
  DRAFT: { label: "Saved, not submitted", cls: "", note: "Amazon has it as a draft. Send again to submit it." },
};

function PhotoPick({ name, value, photos, auto = "Pick for me" }: { name: string; value: string | null; photos: string[]; auto?: string }) {
  return (
    <div className="ap-photos" role="radiogroup">
      <label className="ap-photo ap-auto">
        <input type="radio" name={name} value="" defaultChecked={!value} />
        <span>{auto}</span>
      </label>
      {photos.map((ph) => (
        <label key={ph} className="ap-photo">
          <input type="radio" name={name} value={ph} defaultChecked={value === ph} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/files/${ph}`} alt="" loading="lazy" />
        </label>
      ))}
    </div>
  );
}

function Field({ label, name, value, max, area }: { label: string; name: string; value: string; max: number; area?: boolean }) {
  return (
    <label>
      <span>{label} <span className="hint">(up to {max})</span></span>
      {area ? <textarea name={name} defaultValue={value} maxLength={max} rows={3} /> : <input name={name} defaultValue={value} maxLength={max} />}
    </label>
  );
}

function Preview({ image, w, h, label }: { image: string | null; w: number; h: number; label: string }) {
  if (!image) return <div className="ap-empty">No picture yet: write with AI, then press Save all changes at the bottom.</div>;
  return (
    <div className="ap-preview">
      <figure>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/files/${image}`} alt={label} width={w} height={h} />
        <figcaption>Computer</figcaption>
      </figure>
      <figure className="ap-phone">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/files/${image}`} alt="" />
        <figcaption>Phone width</figcaption>
      </figure>
    </div>
  );
}

function FixNote({ msg, productId, lead }: { msg: string; productId: number; lead?: string }) {
  const f = parseFix(msg, productId);
  return (
    <div className="warn fix-note">
      <span>{lead && <b>{lead} </b>}{f.text}</span>
      {f.href && <a className="button" href={f.href}>{f.label} →</a>}
    </div>
  );
}

const todoClass = (t: Unfinished[]) => (t.some((x) => x.bad) ? "ap-bad" : t.length ? "ap-todo" : "");

function TodoNote({ items }: { items: Unfinished[] }) {
  if (!items.length) return null;
  return <p className={items.some((t) => t.bad) ? "warn" : "ap-todo-note"} style={{ margin: 0 }}><b>Not finished:</b> {items.map((t) => t.why).join(" ")}</p>;
}

function ModuleCard({ m, photos, canMake, n, gemini, todo }: { m: Module; photos: string[]; canMake: boolean; n: number; gemini: boolean; todo: Unfinished[] }) {
  const info = MODULE_INFO[m.key];
  const k = `m.${m.key}`;
  const hasScript = m.key !== "closeups";
  const hasTagline = m.key !== "closeups";
  const hasPhoto = m.key !== "features";
  return (
    <div className={`card stack ${todoClass(todo)}`} id={`m-${m.key}`}>
      <div className="spread">
        <h2 style={{ margin: 0 }}>{n}. {info.label}</h2>
        <label className="inline"><input type="checkbox" name={`${k}.on`} value="1" defaultChecked={m.on} /> Use this banner</label>
      </div>
      <TodoNote items={todo} />
      <p className="hint" style={{ margin: 0 }}>{info.what}</p>
      <Preview image={m.on ? m.image : null} w={970} h={600} label={m.alt || info.label} />
      <div className="grid2">
        {hasScript && <Field label="Script line" name={`${k}.script`} value={m.script} max={LIMITS.script} />}
        <Field label={m.key === "closeups" ? "Small headline (optional)" : "Headline"} name={`${k}.headline`} value={m.headline} max={LIMITS.headline} />
        {hasTagline && <Field label="Tagline (colour bar)" name={`${k}.tagline`} value={m.tagline} max={LIMITS.tagline} />}
        <Field label="Alt text (read by Amazon search and screen readers)" name={`${k}.alt`} value={m.alt} max={LIMITS.alt} />
      </div>
      {m.items.length > 0 && (
        <div className="ap-items">
          {m.items.map((it, i) => (
            <fieldset key={i} className="ap-item">
              <legend>{m.key === "features" ? `Icon ${i + 1}` : m.key === "closeups" ? `Close-up ${i + 1}` : `Panel ${i + 1}`}</legend>
              <Field label={m.key === "audience" ? "Label" : "Title"} name={`${k}.item.${i}.title`} value={it.title} max={LIMITS.itemTitle} />
              {m.key === "features" && (
                <label>
                  Icon
                  <select name={`${k}.item.${i}.icon`} defaultValue={it.icon}>
                    {ICONS.map((ic) => <option key={ic} value={ic}>{ic}</option>)}
                  </select>
                </label>
              )}
              {m.key === "closeups" && <Field label="One line" name={`${k}.item.${i}.text`} value={it.text} max={LIMITS.itemText} area />}
              {m.key !== "features" && (
                <div>
                  <span className="label-text">Photo</span>
                  <PhotoPick name={`${k}.item.${i}.photo`} value={it.photo} photos={photos} auto={m.key === "closeups" ? "Zoom on main photo" : "Pick for me"} />
                </div>
              )}
              {m.key === "audience" && (
                <label>
                  {gemini ? "Scene for this panel (Gemini draws it)" : "Scene for the image AI"}
                  <textarea name={`${k}.item.${i}.scene`} defaultValue={it.scene} rows={2} />
                  {canMake && <SubmitButton className="secondary" formAction={aplusSceneAction.bind(null, `${m.key}.${i}`)} pending="Starting...">Make this photo with AI</SubmitButton>}
                </label>
              )}
            </fieldset>
          ))}
        </div>
      )}
      {hasPhoto && m.key !== "audience" && (
        <div className="stack">
          <div>
            <span className="label-text">{m.key === "closeups" ? "Main product photo" : "Photo"}</span>
            <PhotoPick name={`${k}.photo`} value={m.photo} photos={photos} />
          </div>
          {m.key !== "closeups" && (
            <label>
              {gemini ? "Scene for the photo (Gemini draws it)" : "Scene for the image AI"}
              <textarea name={`${k}.scene`} defaultValue={m.scene} rows={2} />
              {canMake && <SubmitButton className="secondary" formAction={aplusSceneAction.bind(null, m.key)} pending="Starting...">Make this photo with AI</SubmitButton>}
            </label>
          )}
        </div>
      )}
      <div className="spread" style={{ justifyContent: "flex-start" }}>
        {m.on && m.image && <SubmitButton className="secondary" formAction={aplusRedesignAction.bind(null, m.key)} pending="Starting...">{gemini ? "Design this banner again" : "Redraw this banner"}</SubmitButton>}
      </div>
    </div>
  );
}

const londonTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", hour: "2-digit", minute: "2-digit" });

function SideStatus({ title, s }: { title: string; s: AmazonSide }) {
  if (s.retry) {
    return (
      <p className="ap-todo-note" style={{ margin: 0 }}>
        <b>{title}: waiting for Amazon&apos;s catalog.</b> It does not know {s.retry.missing.join(", ") || "the new ASINs"} yet. ListFlow sends it again by itself at about {londonTime(s.retry.next)} (tried {s.retry.tries} time{s.retry.tries > 1 ? "s" : ""}; keeps trying until {londonTime(s.retry.until)}).
      </p>
    );
  }
  if (!s.key) return <p className="muted" style={{ margin: 0 }}>{title}: not sent yet.</p>;
  const st = STATUS[s.status ?? ""] ?? { label: s.status ?? "Unknown", cls: "", note: "" };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div>
        <b>{title}:</b> <span className={`badge ${st.cls}`}>{st.label}</span>
        {s.checked_at && <span className="hint"> Last checked {new Date(s.checked_at).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })}</span>}
      </div>
      {st.note && <span className="hint">{st.note}</span>}
      {s.asins.length > 0 && <span className="hint">ASINs: {s.asins.join(", ")}</span>}
      {s.messages.length > 0 && <ul className="hint" style={{ margin: 0 }}>{s.messages.map((m, i) => <li key={i}>{m}</li>)}</ul>}
    </div>
  );
}

export default async function AplusPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ account?: string; msg?: string; err?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const p = getProduct(Number(id));
  if (!p) notFound();
  if (p.parent_id) notFound();
  const targets = getTargets(p.id);
  const amazonAccounts = accountOptions().filter((a) => a.channel === "amazon");
  const accountId = Number(sp.account) || amazonAccounts.find((a) => targets[a.id])?.id || amazonAccounts[0]?.id;
  const account = amazonAccounts.find((a) => a.id === accountId);

  if (!account) {
    return (
      <>
        <h1>A+ content: {p.title || p.sku}</h1>
        <p className="warn">Add an Amazon account first (Accounts), then come back here.</p>
      </>
    );
  }

  const row = getAplus(p.id, account.id);
  const doc = row.doc;
  const photos = productPhotos(p, doc);
  const engine = engineOf(doc);
  const gemini = engine === "gemini";
  const hasGemini = geminiReady();
  // The OpenAI scene buttons are for the templates; Gemini draws scenes as part of each banner.
  const canMake = imageAiReady() && !gemini;
  const written = doc.modules.some((m) => m.headline);
  const hidden = (
    <>
      <input type="hidden" name="product_id" value={p.id} />
      <input type="hidden" name="account_id" value={account.id} />
    </>
  );
  const b = doc.brand;
  const todo = unfinished(doc);
  const allRows = listAplus(p.id);
  const waitMins = Math.max(minutesUntilCheck(row.amazon), minutesUntilCheck(row.brand_amazon));

  return (
    <>
      {row.busy && <AutoRefresh every={3000} />}
      <div className="spread">
        <h1 style={{ marginBottom: 4 }}>A+ content</h1>
        <Link href={`/products/${p.id}`}>← Back to {p.title || p.sku}</Link>
      </div>
      <p className="hint">The banners under &quot;Product description&quot; on Amazon and the &quot;From the brand&quot; carousel. The AI writes the words, ListFlow draws the pictures from your photos, and sends them to Amazon for approval. Needs Brand Registry.</p>
      {amazonAccounts.length > 1 && (
        <div className="ap-accounts">
          {amazonAccounts.map((a) => (
            (() => {
              const next = aplusNextStep(allRows.find((r) => r.account_id === a.id), !!targets[a.id]);
              return (
                <Link key={a.id} href={`/products/${p.id}/aplus?account=${a.id}`} title={next.text} className={`button ${a.id === account.id ? "" : "secondary"} ap-acc-${next.level}`}>
                  {next.level === "todo" && <span className="ptab-dot" aria-hidden />}
                  {a.name}{targets[a.id] ? "" : " (not ticked)"}
                  {next.level !== "off" && <span className="ap-acc-why">{next.short}</span>}
                </Link>
              );
            })()
          ))}
        </div>
      )}
      {sp.msg && <p className="ok">{sp.msg}</p>}
      {sp.err && <FixNote msg={sp.err} productId={p.id} />}
      {row.error && <FixNote msg={row.error} productId={p.id} lead={row.amazon.retry || row.brand_amazon.retry ? "Waiting for Amazon:" : "Last step did not finish:"} />}
      {row.busy && <p className="ok">Working on it: {gemini ? `Gemini is designing the banners (${doc.modules.filter((m) => m.on && m.image).length} of ${doc.modules.filter((m) => m.on).length} ready, about a minute each)` : "writing, drawing or sending"}. This page updates by itself.</p>}

      <form action={aplusWriteAction} className={`card stack ${todoClass(todo.filter((t) => t.id === "write"))}`} id="write">
        {hidden}
        <h2 style={{ margin: 0 }}>{written ? "Write it again with AI" : "1. Write it with AI"}</h2>
        <label>
          Your instructions for the AI (optional)
          <textarea name="instructions" rows={4} defaultValue={row.instructions || defaultInstructions()} placeholder="e.g. Brand voice: warm and family friendly. Mention the poppers closure. Panels: Babies / Adults / Seniors. Colours: purple and blue like our logo." />
        </label>
        <label className="inline"><input type="checkbox" name="remember" value="1" /> Use these instructions for every product that has none of its own</label>
        <div><SubmitButton pending="Starting...">{written ? "Write again (replaces the words)" : "Write A+ content"}</SubmitButton></div>
        <span className="hint">Uses the Amazon listing, the product details and the photos. Your photo choices are kept.</span>
      </form>

      {doc.notes.length > 0 && (
        <div className="warn">
          <b>Check before sending:</b>
          <ul style={{ margin: "6px 0 0" }}>{doc.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </div>
      )}

      <form action={aplusSaveAction} className="stack" style={{ gap: 0 }} data-track>
        {hidden}
        <div className="card stack">
          <h2 style={{ margin: 0 }}>2. Colours and pictures</h2>
          <div className="ap-engine" role="radiogroup" aria-label="Who makes the pictures">
            <label className={`ap-engine-opt ${gemini ? "on" : ""}`}>
              <input type="radio" name="engine" value="gemini" defaultChecked={gemini} disabled={!hasGemini} />
              <span><b>Gemini designs each banner</b><span className="hint">Whole designed banners with lifestyle scenes and lettering, from your photos and the words below. About a minute a banner; only changed banners are remade.{!hasGemini && <> Add a Gemini key on <Link href="/settings/ai#gemini">Settings → AI keys</Link> first.</>}</span></span>
            </label>
            <label className={`ap-engine-opt ${!gemini ? "on" : ""}`}>
              <input type="radio" name="engine" value="templates" defaultChecked={!gemini} />
              <span><b>ListFlow templates</b><span className="hint">Drawn instantly from your own photos, same layout every time, words always spelled right.</span></span>
            </label>
          </div>
          {gemini && (
            <label>
              Design notes for Gemini (optional)
              <textarea name="style" rows={2} defaultValue={doc.style} maxLength={1500} placeholder="e.g. Like my example: purple to blue gradients, white waves, a happy family on the bed in the header, cosy bedroom scenes." />
            </label>
          )}
          <div className="ap-colours">
            <label>Main colour <input type="color" name="theme.primary" defaultValue={doc.theme.primary} /></label>
            <label>Second colour <input type="color" name="theme.secondary" defaultValue={doc.theme.secondary} /></label>
            <label>Highlight <input type="color" name="theme.accent" defaultValue={doc.theme.accent} /></label>
          </div>
          <span className="hint">
            Each banner is drawn at 970 x 600 px with large text, and shown below at computer and phone width. Most buyers see A+ on a phone: if the phone view is hard to read, shorten the words.
            {gemini ? " Gemini writes the lettering into the picture: check the spelling in each preview, and press \"Design this banner again\" for a new design." : canMake ? " The image AI can make lifestyle photos (people, rooms) from your main photo." : " The templates use your own photos."}
          </span>
        </div>

        {doc.modules.map((m, i) => <ModuleCard key={m.key} m={m} photos={photos} canMake={canMake} n={i + 1} gemini={gemini} todo={todo.filter((t) => t.id === `m-${m.key}`)} />)}

        <div className={`card stack ${todoClass(todo.filter((t) => t.id === "brand"))}`} id="brand">
          <div className="spread">
            <h2 style={{ margin: 0 }}>Brand Story (&quot;From the brand&quot;)</h2>
            <label className="inline"><input type="checkbox" name="brand.on" value="1" defaultChecked={b.on} /> Send a Brand Story too</label>
          </div>
          <TodoNote items={todo.filter((t) => t.id === "brand")} />
          <p className="hint" style={{ margin: 0 }}>A swipe carousel above the banners: a background with your logo, an About card, a &quot;What makes us better&quot; card and three questions. Amazon puts your title and text over the left of the background.</p>
          {b.on && b.images.desktop && (
            <>
              <span className="label-text">Preview: how Amazon shows it (swipe the cards on a phone)</span>
              <div className={`ap-bs ${gemini ? "" : "ap-bs-dark"}`} style={{ backgroundImage: `url(/files/${b.images.desktop})` }}>
                <div className="ap-bs-text">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {b.images.logo ? <img src={`/files/${b.images.logo}`} alt="Logo" className="ap-bs-logo" /> : <span className="ap-bs-nologo">Your logo</span>}
                  {b.title && <b>{b.title}</b>}
                  {b.description && <p>{b.description}</p>}
                </div>
                <div className="ap-bs-cards">
                  <div className="ap-bs-card">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {b.images.logo ? <img src={`/files/${b.images.logo}`} alt="" className="ap-bs-card-logo" /> : <span className="ap-bs-nologo">Your logo</span>}
                    {b.about_title && <b>{b.about_title}</b>}
                    {b.slogan && <p>{b.slogan}</p>}
                  </div>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {b.images.better && <img src={`/files/${b.images.better}`} alt="What makes us better card" className="ap-bs-card ap-bs-img" />}
                  {b.qa.some((x) => x.q) && (
                    <div className="ap-bs-card ap-bs-qa">
                      {b.qa.filter((x) => x.q).map((x, i) => (
                        <div key={i}><b>{x.q}</b><p>{x.a}</p></div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              {!b.logo && <p className="warn" style={{ margin: 0 }}>Upload your logo below: Amazon needs it for the About card.</p>}
            </>
          )}
          <div className="grid2">
            <Field label="Title" name="brand.title" value={b.title} max={LIMITS.bsTitle} />
            <Field label="Text over the background" name="brand.description" value={b.description} max={LIMITS.bsDescription} area />
            <Field label="About card title" name="brand.about_title" value={b.about_title} max={LIMITS.bsTitle} />
            <Field label="About card text" name="brand.slogan" value={b.slogan} max={LIMITS.bsSlogan} area />
            <Field label="Facts card title" name="brand.better_title" value={b.better_title} max={LIMITS.bsTitle} />
            <div className="stack" style={{ gap: 6 }}>
              <span className="label-text">Facts (only ones you can prove)</span>
              {[0, 1, 2, 3, 4].map((i) => <input key={i} name={`brand.better.${i}`} defaultValue={b.better[i] ?? ""} maxLength={LIMITS.betterLine} placeholder={i < 3 ? "e.g. UK family business" : "(optional)"} />)}
            </div>
          </div>
          <div className="grid2">
            {[0, 1, 2].map((i) => (
              <fieldset key={i} className="ap-item">
                <legend>Question {i + 1}</legend>
                <Field label="Question" name={`brand.qa.${i}.q`} value={b.qa[i]?.q ?? ""} max={LIMITS.bsQuestion} />
                <Field label="Answer" name={`brand.qa.${i}.a`} value={b.qa[i]?.a ?? ""} max={LIMITS.bsAnswer} area />
              </fieldset>
            ))}
          </div>
          <label>
            Brand logo (PNG or JPG; shown on the About card) {b.logo && <span className="badge listed">Uploaded</span>}
            <input type="file" name="brand.logo_file" accept="image/*" />
          </label>
          <div>
            <span className="label-text">Background photo</span>
            <PhotoPick name="brand.photo" value={b.photo} photos={photos} />
          </div>
          <label>
            {gemini ? "Scene for the background (Gemini draws it)" : "Scene for the image AI"}
            <textarea name="brand.scene" defaultValue={b.scene} rows={2} />
            {canMake && <SubmitButton className="secondary" formAction={aplusSceneAction.bind(null, "brand")} pending="Starting...">Make the background with AI</SubmitButton>}
          </label>
          <div className="spread" style={{ justifyContent: "flex-start" }}>
            {b.on && b.images.desktop && <SubmitButton className="secondary" formAction={aplusRedesignAction.bind(null, "brand")} pending="Starting...">{gemini ? "Design the Brand Story again" : "Redraw"}</SubmitButton>}
          </div>
        </div>
        <AplusSaveBar busy={row.busy} gemini={gemini} error={row.error || sp.err || null} todo={todo} productId={p.id} />
      </form>

      <div className="card stack" id="amazon">
        <h2 style={{ margin: 0 }}>3. Send to Amazon ({account.name})</h2>
        <SideStatus title="A+ banners" s={row.amazon} />
        {b.on && <SideStatus title="Brand Story" s={row.brand_amazon} />}
        <form action={aplusSendAction} className="stack" id="send-form">
          {hidden}
          <label id="asins" className="fix-target">
            ASINs to show it on (the main listing and every variation)
            <textarea name="asins" rows={2} defaultValue={row.amazon.asins.join(", ")} placeholder="B0XXXXXXXX, B0YYYYYYYY" />
          </label>
          <DirtyNote formId="send-form" text="ASINs changed: press Send to Amazon below to save them and send." />
          <div className="spread" style={{ justifyContent: "flex-start" }}>
            <SubmitButton className="secondary" formAction={aplusFindAsinsAction} pending="Asking Amazon...">Find ASINs from my SKUs</SubmitButton>
            {row.busy ? <button type="button" disabled>Wait: still saving the banners</button> : <SubmitButton pending="Starting...">{row.amazon.key ? "Send changes for approval" : "Send to Amazon for approval"}</SubmitButton>}
          </div>
          <span className="hint">ListFlow uploads the pictures, checks them with Amazon, saves the content, links the ASINs and submits it. Amazon reviews it (usually within 7 working days); the status above updates every hour.</span>
        </form>
        {(row.amazon.key || row.brand_amazon.key) && (
          <form action={aplusCheckAction}>
            {hidden}
            {waitMins > 0 ? <span className="hint">Amazon allows one status check an hour: next check in {waitMins} min.</span> : <SubmitButton className="secondary" pending="Checking...">Check status now</SubmitButton>}
          </form>
        )}
        <p className="hint" style={{ margin: 0 }}>
          Product video: Amazon&apos;s API takes video only inside Premium A+ modules, and only for brands Amazon has made eligible for Premium A+. Upload the product video in Seller Central under Catalogue → Upload and manage videos.
        </p>
      </div>
    </>
  );
}
