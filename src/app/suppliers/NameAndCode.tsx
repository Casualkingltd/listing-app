"use client";
import { useState } from "react";

// Business name + shop code. While adding a supplier, the code is suggested from the name
// (initials, leaving out Ltd, Trading and the like) and made unique against other suppliers' codes.
const SKIP = new Set(["LTD", "LIMITED", "TRADING", "CO", "COMPANY", "UK", "PLC", "LLP", "THE", "AND", "OF", "GROUP", "INTERNATIONAL", "INT", "WHOLESALE", "WHOLESALERS", "ENTERPRISES", "&"]);

export function suggestCode(name: string, taken: string[]): string {
  const all = name.toUpperCase().split(/[^A-Z0-9&]+/).filter(Boolean);
  const words = all.filter((w) => !SKIP.has(w));
  const use = words.length ? words : all;
  if (!use.length) return "";
  const used = new Set(taken.map((t) => t.toUpperCase()));
  // Two words or more: initials (Socks World → SW). One word: its first two letters (Hoodiehub → HO).
  let base = use.length > 1 ? use.map((w) => w[0]).join("") : use[0].slice(0, 2);
  base = base.slice(0, 6);
  if (!used.has(base)) return base;
  // Taken: a longer version (Socks World → SWO, Hoodiehub → HOO), then a number (SW2).
  const last = use[use.length - 1];
  for (let i = 1; i < last.length; i++) {
    const c = (use.length > 1 ? base + last.slice(1, i + 1) : last.slice(0, i + 2)).slice(0, 8);
    if (c.length > base.length && !used.has(c)) return c;
  }
  for (let n = 2; n < 100; n++) if (!used.has(`${base}${n}`)) return `${base}${n}`;
  return base;
}

export function NameAndCode({ name, code, taken, isNew }: { name?: string; code?: string; taken: string[]; isNew: boolean }) {
  const [n, setN] = useState(name ?? "");
  const [c, setC] = useState(code ?? "");
  const [auto, setAuto] = useState(isNew && !code);
  const suggestion = suggestCode(n, taken);
  const clash = !!c && taken.some((t) => t.toUpperCase() === c.toUpperCase());
  return (
    <>
      <label>
        Business name
        <input
          name="name"
          value={n}
          onChange={(e) => {
            setN(e.target.value);
            if (auto) setC(suggestCode(e.target.value, taken));
          }}
          required
          autoFocus={isNew}
          placeholder="e.g. Socks World Trading Ltd"
        />
        <span className="hint">Their company name, as shown on purchase orders and messages.</span>
      </label>
      <label className="required">
        Shop code for SKUs
        <input
          name="short_code"
          value={c}
          onChange={(e) => {
            setC(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8));
            setAuto(false);
          }}
          placeholder={suggestion ? `Suggested: ${suggestion}` : "e.g. SW for Socks World"}
          maxLength={8}
          style={{ textTransform: "uppercase" }}
        />
        {clash ? (
          <span className="hint error">Another supplier already uses {c.toUpperCase()}.{suggestion && suggestion !== c ? <> Try <a href="#" onClick={(e) => { e.preventDefault(); setC(suggestion); }}>{suggestion}</a>.</> : null}</span>
        ) : auto && c ? (
          <span className="hint">Suggested from the name. Type to change it.</span>
        ) : !auto && suggestion && suggestion !== c ? (
          <span className="hint">Suggestion: <a href="#" onClick={(e) => { e.preventDefault(); setC(suggestion); }}>{suggestion}</a></span>
        ) : null}
        <span className="hint">Every SKU for this supplier starts with it, e.g. SW-Hoodie-BLK-S. Existing products keep their SKUs.</span>
      </label>
    </>
  );
}
