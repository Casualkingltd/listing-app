import { PageTabs, PHOTO_TABS } from "@/components/PageTabs";
import Link from "next/link";
import { getJob, kindLabel, recentJobs, studioSettings, studioReady, STUDIO_KINDS, DEFAULT_SKILL, KIND_PROMPTS } from "@/lib/studio";
import { redoStudioAction, saveStudioSettingsAction, startStudioAction, studioToProductAction, studioToRoomAction } from "@/app/studio-actions";
import { roomForPicker } from "@/lib/photoRoom";
import { PhotoDrop } from "@/components/PhotoDrop";
import { SubmitButton } from "@/components/SubmitButton";
import { StudioKinds } from "@/components/StudioKinds";
import { AutoRefresh } from "@/components/AutoRefresh";

export const dynamic = "force-dynamic";

export default async function StudioPage({ searchParams }: { searchParams: Promise<{ job?: string; err?: string; saved?: string }> }) {
  const sp = await searchParams;
  const s = studioSettings();
  const ready = studioReady();
  const job = sp.job ? getJob(Number(sp.job)) : null;
  const recent = recentJobs();
  const made = job ? job.results.filter((r) => r.file).length : 0;
  const failed = job ? job.results.filter((r) => r.error).length : 0;
  return (
    <>
      <PageTabs items={PHOTO_TABS} current="/studio" />
      <div className="spread">
        <h1>Image studio</h1>
        <span className="hint">Gemini makes your listing pictures. They go into the product, every channel, A+ and publishing.</span>
      </div>
      <ol className="studio-steps">
        <li className={!job ? "now" : ""}>1. Reference photos, screenshots and details</li>
        <li className={job?.status === "running" ? "now" : ""}>2. Gemini makes the pictures</li>
        <li className={job && job.status !== "running" ? "now" : ""}>3. Make a product from them (or add to one)</li>
        <li>4. Approve and publish</li>
      </ol>
      {sp.err && <p className="warn">{sp.err}</p>}
      {sp.saved && <p className="ok">Saved. Every new picture uses these instructions.</p>}
      {!ready && (
        <p className="warn">
          Add your Gemini key first on <Link href="/settings/ai#gemini">Settings → AI keys</Link>. The studio uses the same key as the A+ banners.
        </p>
      )}

      {job && (
        <div className="card stack" id="job">
          {job.status === "running" && <AutoRefresh every={5000} />}
          <div className="spread">
            <h2 style={{ margin: 0 }}>{job.name || `Studio run ${job.id}`}</h2>
            <span className={`badge ${job.status === "running" ? "publishing" : job.status === "error" ? "error" : "listed"}`}>
              {job.status === "running" ? `Making... ${made} of ${job.results.length || job.kinds.length} ready` : `${made} made${failed ? `, ${failed} not made` : ""}`}
            </span>
          </div>
          {job.error && job.status !== "running" && <p className="warn" style={{ margin: 0 }}>{job.error}</p>}
          <div className="studio-results">
            {(job.results.length ? job.results : job.kinds.map((k) => ({ kind: k, file: null, error: null }))).map((r) => (
              <div key={r.kind} className="studio-result">
                <strong>{kindLabel(r.kind)}</strong>
                {r.file ? (
                  <a href={`/files/${r.file}`} target="_blank"><img src={`/files/${r.file}`} alt={kindLabel(r.kind)} /></a>
                ) : (
                  <div className={`wait ${r.error ? "bad" : ""}`}>{r.error ?? (job.status === "running" ? "Gemini is making this..." : "Not made")}</div>
                )}
                {"note" in r && r.note && <span className={/^Still/.test(r.note) ? "error" : "hint"} style={{ fontSize: 12 }}>{r.note}</span>}
                <div className="row" style={{ gap: 6 }}>
                  {r.file && <a className="hint" href={`/files/${r.file}`} download={`${r.kind}.jpg`}>Download</a>}
                  {job.status !== "running" && (
                    <form action={redoStudioAction}>
                      <input type="hidden" name="job_id" value={job.id} />
                      <input type="hidden" name="kind" value={r.kind} />
                      <SubmitButton className="secondary" pending="Starting...">Make again</SubmitButton>
                    </form>
                  )}
                </div>
              </div>
            ))}
          </div>
          {job.status !== "running" && (
            <>
              <form action={redoStudioAction} className="stack">
                <input type="hidden" name="job_id" value={job.id} />
                <label>
                  Change something before making again (optional)
                  <textarea name="extra" rows={2} defaultValue={job.extra ?? ""} placeholder="e.g. Use navy and gold. Make the lifestyle a boy at the park. Bigger lettering." />
                </label>
                {failed > 0 && <div><SubmitButton name="kind" value="failed" className="secondary" pending="Starting...">Make the {failed} missing picture(s) again</SubmitButton></div>}
                <span className="hint">The words here are used for every picture you make again from this run.</span>
              </form>
              {made > 0 && (
                <div className="row">
                  <form action={studioToProductAction}>
                    <input type="hidden" name="job_id" value={job.id} />
                    <SubmitButton pending="Opening Add product...">Make a product from these →</SubmitButton>
                  </form>
                  <form action={studioToRoomAction}>
                    <input type="hidden" name="job_id" value={job.id} />
                    <SubmitButton className="secondary" pending="Saving...">Save to the Photo room</SubmitButton>
                  </form>
                  <span className="hint">Make a product opens Add product with these pictures (main first) and your details filled in. The AI then writes every channel&apos;s listing from them.</span>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <form action={startStudioAction} className="card stack">
        <h2 style={{ margin: 0 }}>{job ? "Make another set" : "New set of pictures"}</h2>
        <label>
          Name (for you)
          <input name="name" placeholder="e.g. Kids zip hoodie navy" />
        </label>
        <div className="stack" style={{ gap: 6 }}>
          <strong>Reference photos and screenshots</strong>
          <span className="hint">Your own product photos, a supplier&apos;s photo, a screenshot of a listing or page, a size chart. The first should show the product clearly.</span>
          <PhotoDrop room={roomForPicker()} max={6} />
        </div>
        <div className="grid2">
          <label>
            Product details
            <textarea name="details" rows={7} placeholder={"Anything you know, e.g.\nKids zip hoodie, 80% cotton 20% polyester\nSizes 3-4Y to 12-13Y\nBrushed fleece inside, kangaroo pocket\nChest 66/71/76/81 cm"} />
            <span className="hint">Gemini only writes on the pictures what is here or in the photos, so add measurements for the dimensions and size chart.</span>
          </label>
          <div className="stack">
            <label>
              Supplier or product link (optional)
              <input type="url" name="source_url" placeholder="https://..." />
              <span className="hint">Its words are read as product details. If the site blocks it, upload a screenshot instead.</span>
            </label>
            <label>
              Anything else for this set (optional)
              <textarea name="extra" rows={3} placeholder="e.g. Christmas feel. Navy and gold. Lifestyle with a boy aged 8." />
            </label>
          </div>
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <strong>Pictures to make</strong>
          <StudioKinds selected={s.kinds} />
          <span className="hint">Amazon allows 9 photos, eBay 24, TikTok Shop 9. The main image is always made pure white with no text, as Amazon and TikTok require.</span>
        </div>
        <div className="row">
          <SubmitButton pending="Sending to Gemini...">Make the pictures with Gemini</SubmitButton>
          <span className="hint">About a minute each, three at a time. You can leave this page; the run keeps going.</span>
        </div>
      </form>

      {recent.length > 0 && (
        <div className="card stack">
          <h2 style={{ margin: 0 }}>Recent runs</h2>
          <div className="draft-row">
            {recent.map((j) => {
              const cover = j.results.find((r) => r.file)?.file ?? j.refs[0];
              return (
                <a key={j.id} href={`/studio?job=${j.id}`} className="draft-thumb" style={{ textDecoration: "none" }}>
                  {cover ? <img src={`/files/${cover}`} alt="" /> : <span className="room-empty" />}
                  <span className="hint">{j.name || `Run ${j.id}`} · {j.results.filter((r) => r.file).length} made</span>
                </a>
              );
            })}
          </div>
        </div>
      )}

      <form action={saveStudioSettingsAction} className="card stack" id="skill">
        <h2 style={{ margin: 0 }}>Your Gemini instructions (skill)</h2>
        <p className="hint" style={{ margin: 0 }}>
          The house style used for every picture, here, on Add product and on each product&apos;s Photos tab. Paste your Gemini Gem&apos;s instructions here (in Gemini: open the Gem → Edit → copy the Instructions box). The safety rules (the real product, no invented claims, Amazon&apos;s pure white main image) are always added.
        </p>
        <label>
          House style
          <textarea name="skill" rows={10} defaultValue={s.skill} />
        </label>
        <details>
          <summary style={{ cursor: "pointer" }}>What each picture should be (edit any of them)</summary>
          <div className="stack" style={{ marginTop: 10 }}>
            {STUDIO_KINDS.map((k) => (
              <label key={k.key}>
                {k.label}
                <textarea name={`prompt_${k.key}`} rows={5} defaultValue={s.prompts[k.key]} />
                {s.prompts[k.key].trim() !== KIND_PROMPTS[k.key].trim() && <span className="hint">Changed from the ready-made text.</span>}
              </label>
            ))}
          </div>
        </details>
        <div className="stack" style={{ gap: 6 }}>
          <strong>Ticked by default</strong>
          <StudioKinds selected={s.kinds} />
        </div>
        <label className="check">
          <input type="checkbox" name="auto" value="1" defaultChecked={s.auto} />
          <span>
            <strong>Make pictures for every new product on Add product</strong>
            <span className="hint">Ticked there by default. The pictures are added to the product (main photo first) before A+ is made, so A+ uses them too.</span>
          </span>
        </label>
        <div className="row">
          <SubmitButton pending="Saving...">Save instructions</SubmitButton>
          {s.skill !== DEFAULT_SKILL && <SubmitButton className="secondary" name="reset" value="1" pending="Resetting...">Back to the ready-made text</SubmitButton>}
        </div>
      </form>
    </>
  );
}
