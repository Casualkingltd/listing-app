import type { Sign } from "./OrdersTable";

// Our own small line icons (24px grid), one per sign.
const PATHS: Record<string, React.ReactNode> = {
  needs: <><path d="M3 8l9-5 9 5v8l-9 5-9-5z" /><path d="M3 8l9 5 9-5M12 13v8" /></>,
  late: <><circle cx="12" cy="13" r="8" /><path d="M12 9v4l3 2M9 2h6" /></>,
  service: <><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7" /><circle cx="7" cy="18" r="1.6" /><circle cx="17" cy="18" r="1.6" /></>,
  label_error: <><path d="M4 5h11l5 7-5 7H4z" /><path d="M8 9l5 6M13 9l-5 6" /></>,
  label: <><path d="M4 5h11l5 7-5 7H4z" /><circle cx="15" cy="12" r="1.4" /></>,
  printed: <><path d="M7 8V3h10v5M7 17H4v-7h16v7h-3" /><path d="M7 14h10v7H7z" /></>,
  note: <><path d="M6 3h9l4 4v14H6z" /><path d="M9 11h7M9 15h7M9 7h4" /></>,
  tracking: <><circle cx="12" cy="10" r="3" /><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" /></>,
  shipped: <><path d="M4 12l5 5L20 6" /></>,
  csv: <><path d="M12 3v11M7.5 10l4.5 4.5 4.5-4.5M4 20h16" /></>,
  csv_in: <><path d="M12 15V4M7.5 8.500l4.500-4.500 4.500 4.500M4 20h16" /></>,
  multi: <><path d="M3 8l6-3 6 3-6 3zM3 8v6l6 3 6-3V8" /><path d="M15 11l6-3M15 17l6-3V8" /></>,
  sku: <><path d="M4 7h2M8 7h1M11 7h3M16 7h4M4 17h3M9 17h2M13 17h1M16 17h4" /><path d="M12 10v3M12 15.5v.5" /></>,
  address: <><path d="M3 11l9-7 9 7v9H3z" /><path d="M12 11v4M12 17.5v.5" /></>,
  intl: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></>,
  clone: <><path d="M9 9h11v11H9z" /><path d="M5 15H4V4h11v1" /></>,
  cancelled: <><circle cx="12" cy="12" r="9" /><path d="M6 6l12 12" /></>,
};

const STAGE = new Set(["needs", "label", "shipped", "cancelled"]);

/** The status icons on an order, with the meaning on hover. */
export function OrderSigns({ signs }: { signs?: Sign[] }) {
  if (!signs?.length) return null;
  return (
    <div className="signs" aria-label="Order status">
      {signs.map((s) => (
        <span key={s.key} className={`sign sign-${s.tone}${STAGE.has(s.key) ? " sign-stage" : ""}`} title={s.label} aria-label={s.label} role="img">
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{PATHS[s.key]}</svg>
        </span>
      ))}
    </div>
  );
}

const KEY: Sign[] = [
  { key: "needs", label: "Needs postage (no label yet)", tone: "warn" },
  { key: "late", label: "Late", tone: "bad" },
  { key: "service", label: "No shipping service", tone: "warn" },
  { key: "label_error", label: "Label failed", tone: "bad" },
  { key: "label", label: "Label created", tone: "ok" },
  { key: "printed", label: "Label printed", tone: "ok" },
  { key: "note", label: "Despatch note printed", tone: "info" },
  { key: "tracking", label: "Tracking (green: sent to marketplace)", tone: "ok" },
  { key: "csv", label: "Already downloaded (CSV)", tone: "ok" },
  { key: "csv_in", label: "Imported from a CSV file", tone: "info" },
  { key: "shipped", label: "Dispatched", tone: "ok" },
  { key: "multi", label: "More than one item", tone: "info" },
  { key: "sku", label: "SKU not in Products", tone: "warn" },
  { key: "address", label: "Address incomplete", tone: "bad" },
  { key: "intl", label: "International", tone: "info" },
  { key: "clone", label: "Copy of another order", tone: "info" },
  { key: "cancelled", label: "Cancelled", tone: "bad" },
];

/** "Icon key": what each order icon means. */
export function SignsKey() {
  return (
    <details className="signs-key">
      <summary className="linklike">Icon key</summary>
      <div className="signs-pop">
        <div className="signs-legend">
          {KEY.map((k) => (
            <span key={k.key}><OrderSigns signs={[k]} /> {k.label}</span>
          ))}
        </div>
        <p className="hint" style={{ margin: "10px 0 0" }}>Hover an icon on an order to see the details.</p>
      </div>
    </details>
  );
}
