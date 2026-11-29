"use client";
import { useState } from "react";

type A = { id: number; channel: string; channelLabel: string; name: string; owner: string | null; status?: string };

export function AccountPicker({ accounts, selected }: { accounts: A[]; selected: number[] }) {
  const [chosen, setChosen] = useState<Set<number>>(new Set(selected));
  if (!accounts.length) return <p className="hint">No selling accounts yet. Add them on the <a href="/accounts">Accounts</a> page.</p>;
  const all = chosen.size === accounts.length;
  const groups = [...new Set(accounts.map((a) => a.channelLabel))];
  const toggle = (id: number) => {
    const n = new Set(chosen);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setChosen(n);
  };
  return (
    <div className="stack">
      <label className="row" style={{ flexDirection: "row" }}>
        <input type="checkbox" checked={all} onChange={() => setChosen(all ? new Set() : new Set(accounts.map((a) => a.id)))} style={{ width: "auto" }} />
        All accounts ({accounts.length})
      </label>
      <div className="grid2">
        {groups.map((g) => (
          <div key={g}>
            <h3 style={{ margin: "0 0 4px" }}>{g}</h3>
            {accounts.filter((a) => a.channelLabel === g).map((a) => (
              <label key={a.id} className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
                <input type="checkbox" name="account_ids" value={a.id} checked={chosen.has(a.id)} onChange={() => toggle(a.id)} style={{ width: "auto" }} />
                {a.name}{a.owner ? <span className="muted">({a.owner})</span> : null}
                {a.status && a.status !== "selected" && <span className={`badge ${a.status}`}>{a.status}</span>}
              </label>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
