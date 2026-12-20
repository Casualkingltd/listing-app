import { ChannelMark } from "@/components/Brand";
import { currentPrice, targetFor, type Watched } from "@/lib/competitors";

const gbp = (n: number | null | undefined) => (n == null ? "-" : `£${n.toFixed(2)}`);

/** One chip per selling account: the price there now, and where the price check would move it (↑ / ↓). */
export function AccountPriceChips({ w }: { w: Watched }) {
  const on = w.accounts.filter((a) => a.enabled);
  if (!on.length) return <span className="muted">Not on any selling account yet</span>;
  return (
    <div className="rp-chips">
      {on.map((a) => {
        const now = currentPrice(a);
        const t = targetFor(w, a);
        const move = t.price != null && now != null && t.price !== now ? (t.price > now ? "up" : "down") : null;
        const atFloor = t.price != null && t.floor != null && t.price === t.floor && t.cheapest != null && t.cheapest.total < t.floor;
        return (
          <span key={a.account_id} className={`rp-chip ${move ? `is-${move}` : ""} ${atFloor ? "is-floor" : ""}`} title={`${a.name}: ${t.note}`}>
            <ChannelMark channel={a.channel} size={14} />
            <span className="rp-acc">{a.name}</span>
            <strong>{gbp(now)}</strong>
            {move && <span className="rp-move">{move === "up" ? "↑" : "↓"} {gbp(t.price)}</span>}
            {!move && t.price != null && <span className="rp-ok">✓</span>}
            {atFloor && <span className="rp-floor">at lowest</span>}
          </span>
        );
      })}
    </div>
  );
}
