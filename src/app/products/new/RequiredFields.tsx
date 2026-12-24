"use client";
import { useEffect, useState } from "react";

// Shows which boxes on Add product must be filled, for ListFlow itself and for the
// channels of the accounts ticked in "Where to list it". Each box carries data-field="..."
// on its label; this marks it "Needed by ..." and turns it red while it is empty.
// It never stops the form being sent: the AI still writes the listings, and the
// product page shows the same gaps before publishing.

export type ReqAccount = { id: number; channel: string; label: string; hasCondition: boolean; hasHandling: boolean };

type Ctx = { fd: FormData; picked: ReqAccount[] };
type Rule = {
  field: string;
  label: string;
  /** Who needs it with the accounts picked now; empty means not needed. */
  who: (c: Ctx) => string[];
  filled: (c: Ctx) => boolean;
};

const val = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const positive = (s: string) => Number(s.replace(",", ".")) > 0;
const channelsOf = (picked: ReqAccount[], keys: string[]) => [...new Set(picked.filter((a) => keys.includes(a.channel)).map((a) => a.label))];
const LISTFLOW = "ListFlow";

const RULES: Rule[] = [
  {
    field: "source",
    label: "A photo, link, saved page, key features or notes",
    who: () => [LISTFLOW],
    filled: ({ fd }) =>
      !!(val(fd, "kept_photos") || val(fd, "source_url") || val(fd, "notes") || val(fd, "b_features") || val(fd, "room_photos") || hasFiles(fd, "photos") || hasFiles(fd, "page_file") || val(fd, "ref_text") || hasFiles(fd, "ref_shots")),
  },
  {
    field: "photos",
    label: "At least one photo",
    who: ({ picked }) => channelsOf(picked, ["ebay", "amazon", "etsy", "tiktok", "temu", "onbuy"]),
    filled: ({ fd }) => !!(val(fd, "kept_photos") || val(fd, "room_photos") || hasFiles(fd, "photos") || (fd.get("use_page_images") === "on" && (val(fd, "source_url") || hasFiles(fd, "page_file")))),
  },
  {
    field: "price",
    label: "Selling price",
    who: ({ picked }) => (picked.length ? channelsOf(picked, picked.map((a) => a.channel)) : [LISTFLOW]),
    filled: ({ fd }) => {
      if (positive(val(fd, "b_price"))) return true;
      try {
        const rows = JSON.parse(val(fd, "var_rows") || "[]") as { price?: string }[];
        return rows.length > 0 && rows.every((r) => positive(String(r.price ?? "")));
      } catch {
        return false;
      }
    },
  },
  {
    field: "condition",
    label: "Condition",
    // "Account default" is fine when every picked eBay/Amazon account has one.
    who: ({ fd, picked }) => (val(fd, "b_condition") ? channelsOf(picked, ["ebay", "amazon"]) : channelsOf(picked.filter((a) => !a.hasCondition), ["ebay", "amazon"])),
    filled: ({ fd }) => !!val(fd, "b_condition"),
  },
  {
    field: "handling",
    label: "Handling time",
    who: ({ fd, picked }) => (val(fd, "b_handling_days") ? channelsOf(picked, ["ebay", "amazon", "etsy"]) : channelsOf(picked.filter((a) => !a.hasHandling), ["ebay", "amazon", "etsy"])),
    filled: ({ fd }) => !!val(fd, "b_handling_days"),
  },
  {
    field: "weight",
    label: "Item weight",
    who: ({ picked }) => [LISTFLOW + " postage", ...channelsOf(picked, ["amazon", "tiktok", "temu"])],
    filled: ({ fd }) => positive(val(fd, "b_weight")) || positive(val(fd, "pkg_weight")),
  },
  {
    field: "size",
    label: "Parcel size (L × W × H)",
    who: ({ picked }) => [LISTFLOW + " postage", ...channelsOf(picked, ["tiktok", "temu"])],
    filled: ({ fd }) => ["l", "w", "h"].every((x) => positive(val(fd, `b_size_${x}`)) || positive(val(fd, `pkg_${x}`))),
  },
  {
    field: "origin",
    label: "Country of origin",
    who: ({ picked }) => channelsOf(picked, ["amazon"]),
    filled: ({ fd }) => !!val(fd, "b_origin"),
  },
  {
    field: "accounts",
    label: "At least one account to list on",
    who: () => [LISTFLOW],
    filled: ({ fd }) => fd.getAll("account_ids").length > 0,
  },
];

function hasFiles(fd: FormData, k: string) {
  return fd.getAll(k).some((f) => typeof f !== "string" && f.size > 0);
}

type Gap = { field: string; label: string; who: string[] };

export function RequiredFields({ form, accounts }: { form: string; accounts: ReqAccount[] }) {
  const [gaps, setGaps] = useState<Gap[]>([]);
  useEffect(() => {
    const el = document.querySelector(form) as HTMLFormElement | null;
    if (!el) return;
    let last = "";
    const check = () => {
      const fd = new FormData(el);
      const ids = new Set(fd.getAll("account_ids").map(String));
      const ctx: Ctx = { fd, picked: accounts.filter((a) => ids.has(String(a.id))) };
      const out: Gap[] = [];
      for (const r of RULES) {
        const who = r.who(ctx);
        const ok = r.filled(ctx);
        el.querySelectorAll<HTMLElement>(`[data-field="${r.field}"]`).forEach((box) => {
          if (who.length) box.setAttribute("data-req", `Needed by ${who.join(", ")}`);
          else box.removeAttribute("data-req");
          box.toggleAttribute("data-missing", !!who.length && !ok);
        });
        if (who.length && !ok) out.push({ field: r.field, label: r.label, who });
      }
      // Marketplace category details (Amazon's Fabric Type, eBay's Department...) mark themselves.
      el.querySelectorAll<HTMLElement>("[data-cf][data-missing]").forEach((box) => {
        const input = box.querySelector<HTMLInputElement | HTMLSelectElement>("input[name], select[name]");
        if (!input) return;
        out.push({ field: `cf:${input.name}`, label: box.firstChild?.textContent?.trim() || input.name, who: [(box.getAttribute("data-req") ?? "").replace(/^Needed by /, "")] });
      });
      const key = JSON.stringify(out);
      if (key !== last) {
        last = key;
        setGaps(out);
      }
    };
    check();
    el.addEventListener("input", check);
    el.addEventListener("change", check);
    // Photos and variations fill hidden boxes, which send no events: look again now and then.
    const t = setInterval(check, 800);
    return () => {
      el.removeEventListener("input", check);
      el.removeEventListener("change", check);
      clearInterval(t);
    };
  }, [form, accounts]);

  const go = (field: string) => {
    // The box may be under More details: open it first, then scroll once it shows.
    const target = field.startsWith("cf:") ? document.querySelector(`${form} [name="${CSS.escape(field.slice(3))}"]`) : document.querySelector(`${form} [data-field="${field}"]`);
    const fold = target?.closest("details");
    if (fold) fold.open = true;
    setTimeout(() => jump(field), 60);
  };
  const jump = (field: string) => {
    if (field.startsWith("cf:")) {
      const input = document.querySelector<HTMLElement>(`${form} [name="${CSS.escape(field.slice(3))}"]`);
      input?.scrollIntoView({ behavior: "smooth", block: "center" });
      input?.focus({ preventScroll: true });
      return;
    }
    const box = document.querySelector<HTMLElement>(`${form} [data-field="${field}"]`);
    if (!box) return;
    box.scrollIntoView({ behavior: "smooth", block: "center" });
    box.querySelector<HTMLElement>("input:not([type=hidden]):not([type=file]), select, textarea")?.focus({ preventScroll: true });
  };

  if (!gaps.length) return <p className="req-summary ok">All required boxes are filled for the accounts you picked.</p>;
  return (
    <div className="req-summary">
      <strong>Still to fill ({gaps.length})</strong>
      <ul>
        {gaps.map((g) => (
          <li key={g.field}>
            <button type="button" className="linklike" onClick={() => go(g.field)}>{g.label}</button> <span className="hint">needed by {g.who.join(", ")}</span>
          </li>
        ))}
      </ul>
      <span className="hint">You can still create the listings now and fill these on the product page before publishing.</span>
    </div>
  );
}
