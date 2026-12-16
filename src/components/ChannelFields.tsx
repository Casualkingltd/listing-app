"use client";
import { useEffect, useRef, useState } from "react";
import { channelFieldsAction } from "@/app/channel-fields-actions";
import type { FieldGroup } from "@/lib/channelFields";

// The details each marketplace category requires (Amazon's Fabric Type, eBay's Department...),
// for the accounts picked. On Add product it follows the category and accounts chosen on the form;
// on the product page it shows that product's own. Values typed are offered again next time.

type Props =
  | { mode: "new"; form: string }
  | { mode: "product"; productId: number; categoryId: number | null; accountIds: number[]; hasVariations: boolean };

export function ChannelFields(props: Props) {
  const [groups, setGroups] = useState<FieldGroup[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [hasVariations, setHasVariations] = useState(props.mode === "product" ? props.hasVariations : false);
  const lastKey = useRef("");
  const depKey = JSON.stringify(props);

  useEffect(() => {
    const load = async (cat: number | null, ids: number[], productId?: number) => {
      const key = JSON.stringify([cat, ids]);
      if (key === lastKey.current) return;
      lastKey.current = key;
      setLoading(true);
      try {
        const g = await channelFieldsAction(cat, ids, productId);
        if (key !== lastKey.current) return;
        setGroups(g);
        // Kept values fill empty boxes; anything already typed stays.
        setValues((old) => {
          const next = { ...old };
          for (const gr of g) for (const f of gr.fields) if (!next[`${gr.channel}__${f.key}`] && f.value) next[`${gr.channel}__${f.key}`] = f.value;
          return next;
        });
      } catch {
        setGroups([]);
      } finally {
        setLoading(false);
      }
    };
    if (props.mode === "product") {
      load(props.categoryId, props.accountIds, props.productId);
      return;
    }
    const el = document.querySelector(props.form) as HTMLFormElement | null;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const fd = new FormData(el);
      const cat = Number(fd.get("product_category_id")) || null;
      const ids = fd.getAll("account_ids").map(Number).sort((a, b) => a - b);
      try {
        setHasVariations((JSON.parse(String(fd.get("var_rows") || "[]")) as unknown[]).length > 0 || !!String(fd.get("var_type") || ""));
      } catch {}
      clearTimeout(t);
      t = setTimeout(() => load(cat, ids), 300);
    };
    check();
    el.addEventListener("change", check);
    return () => {
      el.removeEventListener("change", check);
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [depKey]);

  if (!groups) return loading ? <p className="hint">Reading what each marketplace requires...</p> : null;
  if (!groups.length) return <p className="hint">Pick where to list it to see each marketplace&apos;s required details.</p>;
  return (
    <div className="stack">
      <input type="hidden" name="cf_present" value="1" />
      {groups.map((g) => (
        <fieldset key={g.channel} className="box">
          <legend>{g.label} required details{g.category ? ` (${g.category})` : ""}</legend>
          {g.category && <input type="hidden" name={`cf_cat__${g.channel}`} value={g.category} />}
          {g.note && <p className="hint" style={{ margin: 0 }}>{g.note}</p>}
          <div className="grid2">
            {g.fields.map((f) => {
              const name = `cf__${g.channel}__${f.key}`;
              const v = values[`${g.channel}__${f.key}`] ?? "";
              const set = (x: string) => setValues((o) => ({ ...o, [`${g.channel}__${f.key}`]: x }));
              if (f.auto) {
                return (
                  <label key={name}>
                    {f.label}
                    <span className="hint">{f.auto}</span>
                  </label>
                );
              }
              const needed = !(f.byVariation && hasVariations);
              const listId = `dl-${g.channel}-${f.key}`.replace(/[^A-Za-z0-9_-]/g, "_");
              return (
                <label key={name} data-cf={needed ? "1" : undefined} data-req={needed ? `Needed by ${g.label}` : undefined} data-missing={needed && !v.trim() ? "" : undefined}>
                  {f.label}
                  {f.options?.length && !f.free ? (
                    <select name={name} value={v} onChange={(e) => set(e.target.value)}>
                      <option value="">Choose...</option>
                      {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  ) : (
                    <>
                      <input name={name} value={v} onChange={(e) => set(e.target.value)} list={f.options?.length ? listId : undefined} />
                      {!!f.options?.length && <datalist id={listId}>{f.options.map((o) => <option key={o.value} value={o.label} />)}</datalist>}
                    </>
                  )}
                  {f.byVariation ? <span className="hint">Comes from the variations; needed only for a product without them.</span> : f.hint ? <span className="hint">{f.hint}</span> : null}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
        <input type="checkbox" name="cf_remember" value="1" defaultChecked style={{ width: "auto" }} /> Keep these for my next products in the same category (until I change them)
      </label>
    </div>
  );
}
