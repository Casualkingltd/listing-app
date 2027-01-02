"use client";
import { PACK_BY, PACK_SHOW, PACK_SORT, type PackShow, type PackView } from "@/lib/packView";
import { packViewAction } from "@/app/workflow-actions";

/** How to print the packing list. Each change is applied straight away and remembered in this browser. */
export function PackOptions({ view, back, buyers }: { view: PackView; back: string; buyers: boolean }) {
  return (
    <form action={packViewAction} key={JSON.stringify(view)} className="card pack-options" onChange={(e) => e.currentTarget.requestSubmit()}>
      <input type="hidden" name="back" value={back} />
      <label>Print by
        <select name="by" defaultValue={view.by}>{Object.entries(PACK_BY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </label>
      <label>Order of the list
        <select name="sort" defaultValue={view.sort}>{Object.entries(PACK_SORT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </label>
      <fieldset>
        <legend>Show</legend>
        {(Object.entries(PACK_SHOW) as [PackShow, string][])
          .filter(([k]) => (k !== "buyer" || buyers) && (k !== "count" || view.by === "supplier"))
          .map(([k, v]) => <label key={k}><input type="checkbox" name="show" value={k} defaultChecked={!view.hide.includes(k)} /> {v}</label>)}
        {view.by !== "order" && <label><input type="checkbox" name="newpage" value="1" defaultChecked={view.newpage} /> Each group on a new page</label>}
      </fieldset>
      {/* Boxes not on screen keep their setting. */}
      {(["buyer", "count"] as PackShow[]).filter((k) => !view.hide.includes(k) && ((k === "buyer" && !buyers) || (k === "count" && view.by !== "supplier"))).map((k) => <input key={k} type="hidden" name="show" value={k} />)}
      {view.by === "order" && view.newpage && <input type="hidden" name="newpage" value="1" />}
    </form>
  );
}
