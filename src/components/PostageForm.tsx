import { POSTAGE_KEYS, postageCosts } from "@/lib/profit";
import { savePostageAction } from "@/app/profit-actions";
import { SubmitButton } from "@/components/SubmitButton";

/** What postage costs you (Evri bands) and the parcel sizes that decide the band. */
export function PostageForm({ back }: { back: string }) {
  const pc = postageCosts();
  return (
    <form action={savePostageAction} className="card stack" id="postage">
      <input type="hidden" name="back" value={back} />
      <h2 style={{ marginTop: 0 }}>Postage costs</h2>
      <p className="hint" style={{ margin: 0 }}>Evri UK Standard delivery, Level 2 prices (inc. VAT). Change any price when your level changes. Add product picks the band from each product&apos;s weight and size, and uses it for the profit summary.</p>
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
      <div><SubmitButton pending="Saving...">Save postage costs</SubmitButton></div>
    </form>
  );
}
