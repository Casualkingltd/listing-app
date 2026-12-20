"use client";
import { useEffect, useState } from "react";

// Add product, one step at a time. All five steps stay in the same form (the others are only hidden),
// so Back and Next never lose what was typed. FormMemory keeps the boxes; this keeps the step.

export const STEP_KEY = "addproduct:step";
const ALL_KEY = "lf.addproduct.allsteps";
export const STEPS = ["Photos and source", "Product basics", "Category and prompt", "Where to list it", "Required details"];
const LAST = STEPS.length;

/** Shows the step holding this element (for "Still to fill" links, which jump to a box). */
export function revealStep(el: Element | null) {
  const n = Number(el?.closest("[data-step]")?.getAttribute("data-step"));
  if (n) window.dispatchEvent(new CustomEvent("lf:step", { detail: n }));
}

export type Steps = { step: number; all: boolean; go: (n: number) => void; setAll: (on: boolean) => void };

export function useSteps(): Steps {
  const [step, setStep] = useState(1);
  const [all, setAllState] = useState(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`form:${STEP_KEY}`) || "{}");
      if (saved.step >= 1 && saved.step <= LAST) setStep(saved.step);
      setAllState(localStorage.getItem(ALL_KEY) === "1");
    } catch {
      /* storage off */
    }
    const on = (e: Event) => setStep((e as CustomEvent<number>).detail);
    window.addEventListener("lf:step", on);
    return () => window.removeEventListener("lf:step", on);
  }, []);
  const go = (n: number) => {
    const s = Math.min(LAST, Math.max(1, n));
    setStep(s);
    try {
      localStorage.setItem(`form:${STEP_KEY}`, JSON.stringify({ step: s }));
    } catch {}
    document.querySelector("form.add-product")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const setAll = (v: boolean) => {
    setAllState(v);
    try {
      localStorage.setItem(ALL_KEY, v ? "1" : "0");
    } catch {}
  };
  return { step, all, go, setAll };
}

/** The numbered steps across the top. Any step can be opened; what was typed in the others stays. */
export function StepBar({ step, all, go, setAll }: Steps) {
  return (
    <div className="step-bar">
      {!all && (
        <ol>
          {STEPS.map((t, i) => (
            <li key={t}>
              <button type="button" className={step === i + 1 ? "on" : i + 1 < step ? "done" : ""} onClick={() => go(i + 1)} aria-current={step === i + 1 ? "step" : undefined}>
                <span className="n">{i + 1}</span> {t}
              </button>
            </li>
          ))}
        </ol>
      )}
      <label className="check step-all">
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
        <span>Show all steps on one page</span>
      </label>
    </div>
  );
}

/** Back and Next at the foot of a step. */
export function StepNav({ step, all, go, n }: Steps & { n: number }) {
  if (all || step !== n) return null;
  return (
    <div className="row step-nav">
      {n > 1 && <button type="button" className="secondary" onClick={() => go(n - 1)}>← Back to {STEPS[n - 2]}</button>}
      {n < LAST && <button type="button" onClick={() => go(n + 1)}>Next: {STEPS[n]} →</button>}
      <span className="hint">Everything you type is kept when you go back or forward, or leave the page.</span>
    </div>
  );
}
