// Simple wordmarks for each channel and courier, drawn with text in the brand's colours.

const EBAY = [["e", "#e53238"], ["b", "#0064d2"], ["a", "#f5af02"], ["y", "#86b817"]] as const;

export function ChannelMark({ channel, size = 22 }: { channel: string; size?: number }) {
  const s = { fontSize: size };
  switch (channel) {
    case "ebay":
      return <span className="mark mark-ebay" style={s}>{EBAY.map(([l, c]) => <span key={l} style={{ color: c }}>{l}</span>)}</span>;
    case "amazon":
      return <span className="mark mark-amazon" style={s}>amazon<span className="mark-smile" /></span>;
    case "etsy":
      return <span className="mark mark-etsy" style={s}>Etsy</span>;
    case "tiktok":
      return <span className="mark mark-tiktok" style={s}><span className="mark-note">♪</span>TikTok <small>Shop</small></span>;
    case "temu":
      return <span className="mark" style={{ ...s, color: "#fb7701" }}>Temu</span>;
    case "onbuy":
      return <span className="mark" style={{ ...s, color: "#0070f2" }}>OnBuy</span>;
    case "manual":
      return <span className="mark mark-manual" style={{ fontSize: size * 0.8 }}>✎ Manual &amp; file</span>;
    default:
      return <span className="mark" style={{ ...s, color: "#344054" }}>{channel.charAt(0).toUpperCase() + channel.slice(1)}</span>;
  }
}

const COURIER: Record<string, { text: string; color: string; bg?: string }> = {
  evri: { text: "evri", color: "#fff", bg: "#007bc4" },
  royalmail: { text: "Royal Mail", color: "#fff", bg: "#e60000" },
  dpd: { text: "dpd", color: "#fff", bg: "#dc0032" },
  parcelforce: { text: "Parcelforce", color: "#fff", bg: "#e30613" },
  yodel: { text: "yodel", color: "#fff", bg: "#7ab929" },
  dhl: { text: "DHL", color: "#d40511", bg: "#ffcc00" },
  ups: { text: "UPS", color: "#ffb500", bg: "#351c15" },
  fedex: { text: "FedEx", color: "#fff", bg: "#4d148c" },
  other: { text: "Other", color: "#344054", bg: "#eef0f3" },
};

export function CourierMark({ courier, size = 15 }: { courier: string; size?: number }) {
  const c = COURIER[courier] ?? COURIER.other;
  return <span className="mark mark-courier" style={{ fontSize: size, color: c.color, background: c.bg }}>{c.text}</span>;
}

export function flagOf(country: string) {
  const cc = country.toUpperCase();
  if (cc.length !== 2) return "";
  return String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}
