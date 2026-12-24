import { POSTAGE_KEYS, postageCosts, ROYAL_MAIL_KEYS } from "@/lib/profit";
import { savePostageAction } from "@/app/profit-actions";
import { SubmitButton } from "@/components/SubmitButton";

/** What postage costs you (Evri bands and Royal Mail prices) and the parcel sizes that decide the band. */
export function PostageForm({ back }: { back: string }) {
  const pc = postageCosts();
  return (
    <form action={savePostageAction} className="card stack" id="postage">
      <input type="hidden" name="back" value={back} />
      <h2 style={{ marginTop: 0 }}>Postage costs</h2>
      <p className="hint" style={{ margin: 0 }}>Evri UK Standard delivery, Level 2 prices (inc. VAT). Change any price when your level changes. Add product picks the band from each product&apos;s weight and size, and uses it for the profit summary.</p>
      <h3 style={{ margin: 0 }}>Evri</h3>
      <div className="grid2">
        {POSTAGE_KEYS.map(([k, l]) => (
          <label key={k}>{l} (£)<input name={k} inputMode="decimal" defaultValue={pc[k].toFixed(2)} /></label>
        ))}
        <label>
          Largest Postable parcel (cm)
          <input name="evri_postable_max" defaultValue={(pc.postableMax ?? []).join(" x ")} />
          <span className="hint">Length x width x depth that fits a letterbox, up to 1kg.</span>
        </label>
        <label>
          Largest Small parcel (cm)
          <input name="evri_small_max" defaultValue={(pc.smallMax ?? []).join(" x ")} />
          <span className="hint">Bigger than this is a Standard parcel.</span>
        </label>
        <label>
          Parcels up to 1kg with no size given go as
          <select name="postage_band_1kg" defaultValue={pc.band1kg}>
            <option value="evri_postable">Postable</option>
            <option value="evri_1kg_small">0–1kg Small</option>
            <option value="evri_1kg_standard">0–1kg Standard</option>
          </select>
        </label>
      </div>
      <h3 style={{ margin: 0 }}>Royal Mail Tracked 48</h3>
      <p className="hint" style={{ margin: 0 }}>
        Used for products with a Royal Mail parcel type picked on Add product (Letter, Large Letter, Small Parcel, Medium Parcel). These start as Royal Mail&apos;s public online prices from 5 October 2026, inc. VAT: if your business account has its own prices, type them here.
        Changing one also changes the selling price of products that use a target margin and that parcel type.
      </p>
      <div className="grid2">
        {ROYAL_MAIL_KEYS.map(([k, l]) => (
          <label key={k}>{l} (£)<input name={k} inputMode="decimal" defaultValue={pc[k].toFixed(2)} />{k === "rm_letter" && <span className="hint">Tracked 48 has no Letter price, so this is the Large Letter one.</span>}</label>
        ))}
      </div>
      <div><SubmitButton pending="Saving...">Save postage costs</SubmitButton></div>
    </form>
  );
}
