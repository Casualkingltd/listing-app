import { ACCOUNT_FIELDS as ALL_FIELDS, type AccountSettings } from "@/lib/accountSettings";

/** The settings inputs. `placeholder` shows the account default when editing one product. */
export function AccountSettingsFields({ values, placeholder, channel }: { values: AccountSettings; placeholder?: AccountSettings; channel?: string }) {
  // Amazon-only and eBay-only settings are shown only on those accounts.
  // SKU prefix, stock buffer and the difference from your other shops are whole-account settings, so not changed for one product.
  const ACCOUNT_FIELDS = ALL_FIELDS.filter((f) => (!("channel" in f) || !channel || f.channel === channel) && !(placeholder && ["sku_prefix", "stock_buffer", "price_gap"].includes(f.key)));
  const long = ACCOUNT_FIELDS.filter((f) => "type" in f && f.type === "textarea");
  const short = ACCOUNT_FIELDS.filter((f) => !("type" in f && f.type === "textarea"));
  return (
    <>
      <div className="grid2">
        {short.map((f) => {
          const v = values[f.key] ?? "";
          const ph = placeholder?.[f.key];
          const type = "type" in f ? f.type : "text";
          if (type === "checkbox")
            return (
              <label key={f.key} className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
                <input type="checkbox" name={f.key} defaultChecked={v === "1"} style={{ width: "auto" }} /> {f.label}
              </label>
            );
          if (type === "select" && "options" in f)
            return (
              <label key={f.key}>
                {f.label}
                <select name={f.key} defaultValue={v}>
                  {f.options.map((o) => <option key={o} value={o}>{o || (ph ? `Account default (${ph})` : f.key === "price_ending" ? "No rounding" : "Not set")}</option>)}
                </select>
                {"hint" in f && <span className="hint">{f.hint}</span>}
              </label>
            );
          return (
            <label key={f.key}>
              {f.label}
              <input name={f.key} type={type === "number" ? "number" : "text"} step="any" defaultValue={v} placeholder={ph ? `Account default: ${ph}` : ""} />
              {"hint" in f && <span className="hint">{f.hint}</span>}
            </label>
          );
        })}
      </div>
      {long.map((f) => (
        <label key={f.key}>
          {f.label}
          <textarea name={f.key} rows={3} defaultValue={values[f.key] ?? ""} placeholder={placeholder?.[f.key] ? `Account default: ${placeholder[f.key]}` : ""} />
          {"hint" in f && <span className="hint">{f.hint}</span>}
        </label>
      ))}
    </>
  );
}
