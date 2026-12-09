"use client";
import { useState } from "react";
import type { CourierInfo } from "@/lib/shippingAccounts";
import { SubmitButton } from "@/components/SubmitButton";

/** Add or change a shipping account. The login boxes follow the courier picked. */
export function AccountForm({
  couriers, action, initial, savedFields,
}: {
  couriers: CourierInfo[];
  action: (f: FormData) => void | Promise<void>;
  initial?: { id: number; courier: string; name: string; account_number: string | null; notes: string | null; active: number; is_default: number };
  savedFields?: string[];
}) {
  const [courier, setCourier] = useState(initial?.courier ?? "evri");
  const info = couriers.find((c) => c.key === courier) ?? couriers[0];
  return (
    <form action={action} className="stack">
      {initial && <input type="hidden" name="id" value={initial.id} />}
      <div className="grid2">
        <label>
          Courier
          <select name="courier" value={courier} onChange={(e) => setCourier(e.target.value)}>
            {couriers.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
        <label>Account name<input name="name" defaultValue={initial?.name ?? ""} placeholder={`e.g. ${info.label} main`} /><span className="hint">Your own name for it, so you can tell accounts apart.</span></label>
        <label>Account number<input name="account_number" defaultValue={initial?.account_number ?? ""} placeholder="As on the courier's invoices" /></label>
        <label>Notes<input name="notes" defaultValue={initial?.notes ?? ""} placeholder="e.g. Used for Casualking ltd orders" /></label>
      </div>
      {info.fields.length > 0 && (
        <div className="box stack" style={{ padding: 12 }}>
          <strong>Connect with the {info.label} API (optional)</strong>
          <p className="hint" style={{ margin: 0 }}>{info.how}</p>
          <div className="grid2">
            {info.fields.map((f) => (
              <label key={f.key}>
                {f.label}
                <input
                  name={`cred_${f.key}`}
                  type={f.secret ? "password" : "text"}
                  autoComplete="off"
                  placeholder={savedFields?.includes(f.key) ? "Saved. Leave empty to keep it" : ""}
                />
              </label>
            ))}
            {(info.optional ?? []).map((f) => (
              <label key={f.key}>
                {f.label}
                <input name={`cred_${f.key}`} autoComplete="off" placeholder={savedFields?.includes(f.key) ? "Saved. Leave empty to keep it" : ""} />
              </label>
            ))}
          </div>
          <span className="hint">Stored encrypted. Type it here only, never in a chat or email.</span>
        </div>
      )}
      {info.fields.length === 0 && <p className="hint" style={{ margin: 0 }}>{info.how}</p>}
      <div className="row">
        {initial && (
          <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
            <input type="checkbox" name="active" defaultChecked={!!initial.active} style={{ width: "auto" }} /> In use
          </label>
        )}
        {!initial?.is_default && (
          <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
            <input type="checkbox" name="make_default" style={{ width: "auto" }} /> Make this the default courier
          </label>
        )}
      </div>
      <div><SubmitButton pending="Saving...">{initial ? "Save" : "Add shipping account"}</SubmitButton></div>
    </form>
  );
}
