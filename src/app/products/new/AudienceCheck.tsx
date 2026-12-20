"use client";
import { useEffect, useState } from "react";
import { audienceClash } from "@/lib/audience";

// Warns on Add product when the category, the AI prompt and "Who is it for" name different people
// (a Men's product in a Women's category). The marketplaces then refuse it, e.g. eBay's Department
// "Men" has no match in a women's category, so it is caught here, before the listings are written.

const picked = (el: HTMLFormElement, name: string) => {
  const s = el.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
  const o = s?.selectedOptions[0];
  if (!s || !o || !s.value) return "";
  const group = o.parentElement?.tagName === "OPTGROUP" ? (o.parentElement as HTMLOptGroupElement).label : "";
  return `${group} ${o.textContent ?? ""}`.trim();
};

export function AudienceCheck({ form }: { form: string }) {
  const [msg, setMsg] = useState("");
  useEffect(() => {
    const el = document.querySelector(form) as HTMLFormElement | null;
    if (!el) return;
    const check = () => {
      const target = String(new FormData(el).get("b_target") ?? "").trim();
      const parts = [
        { what: "category", text: picked(el, "product_category_id") },
        { what: "AI prompt", text: picked(el, "prompt_category_id") },
        { what: "\"Who is it for\" box", text: target },
      ].filter((p) => p.text);
      setMsg(audienceClash(parts) ?? "");
    };
    check();
    el.addEventListener("input", check);
    el.addEventListener("change", check);
    return () => {
      el.removeEventListener("input", check);
      el.removeEventListener("change", check);
    };
  }, [form]);
  if (!msg) return null;
  return <p className="warn" style={{ margin: 0 }}>{msg}</p>;
}
