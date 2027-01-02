import { setCutAction } from "@/app/order-file-actions";
import { ukText, type Cut } from "@/lib/cutoff";
import { ukNow } from "@/lib/settings";
import { SubmitButton } from "./SubmitButton";

/** Till now, No cut-off time, or up to a date and time. `back` is the page (with #part) that shows the result. */
export function CutoffPicker({ cut, back }: { cut: Cut; back: string }) {
  const shown = ukNow(cut.mode === "none" ? new Date() : new Date(cut.at));
  const hidden = <input type="hidden" name="back" value={back} />;
  return (
    <div className="card cut-pick">
      <div className="row">
        <b>Take customer orders:</b>
        <div className="seg" role="group" aria-label="Cut-off">
          <form action={setCutAction}>{hidden}<input type="hidden" name="mode" value="now" /><SubmitButton pressed={cut.mode === "now"} pending="Getting the newest orders...">Till now</SubmitButton></form>
          <form action={setCutAction}>{hidden}<input type="hidden" name="mode" value="none" /><SubmitButton pressed={cut.mode === "none"}>No cut-off time</SubmitButton></form>
        </div>
        <form action={setCutAction} className={`row cut-time${cut.mode === "time" ? " on" : ""}`} key={cut.mode === "none" ? "" : cut.at}>
          {hidden}<input type="hidden" name="mode" value="time" />
          <span>or up to</span>
          <input type="date" name="d" defaultValue={shown.date} aria-label="Date" required />
          <input type="time" name="t" defaultValue={shown.time} aria-label="Time (UK)" required />
          <SubmitButton className="secondary">Use this time</SubmitButton>
        </form>
      </div>
      <p className="hint" style={{ margin: "8px 0 0" }}>
        {cut.mode === "now" ? <><strong>Till now, {ukText(cut.at)}.</strong> Every order awaiting dispatch at that moment, whatever day it was placed. Orders that come in later wait for the next time. Press Till now again to include them.</>
          : cut.mode === "time" ? <><strong>Up to {ukText(cut.at)} (UK time).</strong> Only orders placed by then.</>
          : <><strong>No cut-off time.</strong> Every order awaiting dispatch, whatever day it was placed. Till now first gets the newest orders from your shops, then stops there.</>}
      </p>
    </div>
  );
}
