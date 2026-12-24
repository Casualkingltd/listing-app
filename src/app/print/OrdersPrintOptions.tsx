"use client";
import { ORDER_BY, ORDER_ROWS, ORDER_SHOW, ORDER_SORT, type OrderPrintView, type OrderShow } from "@/lib/orderPrintView";
import { orderPrintViewAction } from "@/app/order-actions";

const BUYER = ["buyer", "address", "contact"];
const options = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => <option key={k} value={k}>{v}</option>);

/** How to print the orders and what goes in the CSV file. Each change is applied straight away and remembered in this browser. */
export function OrdersPrintOptions({ view, back, buyers }: { view: OrderPrintView; back: string; buyers: boolean }) {
  return (
    <form action={orderPrintViewAction} key={JSON.stringify(view)} className="card pack-options" onChange={(e) => e.currentTarget.requestSubmit()}>
      <input type="hidden" name="back" value={back} />
      <label>Print by<select name="by" defaultValue={view.by}>{options(ORDER_BY)}</select></label>
      <label>Order of the list<select name="sort" defaultValue={view.sort}>{options(ORDER_SORT)}</select></label>
      <label>CSV file<select name="rows" defaultValue={view.rows}>{options(ORDER_ROWS)}</select></label>
      <fieldset style={{ flexBasis: "100%" }}>
        <legend>Show</legend>
        {(Object.entries(ORDER_SHOW) as [OrderShow, string][])
          .filter(([k]) => buyers || !BUYER.includes(k))
          .map(([k, v]) => <label key={k}><input type="checkbox" name="show" value={k} defaultChecked={view.show.includes(k)} /> {v}</label>)}
        {view.by !== "order" && <label><input type="checkbox" name="newpage" value="1" defaultChecked={view.newpage} /> Each group on a new page</label>}
      </fieldset>
      {/* Boxes not on screen keep their setting. */}
      {!buyers && view.show.filter((k) => BUYER.includes(k)).map((k) => <input key={k} type="hidden" name="show" value={k} />)}
      {view.by === "order" && view.newpage && <input type="hidden" name="newpage" value="1" />}
    </form>
  );
}
