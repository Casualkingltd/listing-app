import { getSettings } from "@/lib/settings";

export const metadata = { title: "Privacy policy · ListFlow" };
export const dynamic = "force-dynamic";

// Public page: marketplaces (eBay, Etsy, Amazon, TikTok, Temu, OnBuy) ask for a privacy policy URL when an app is set up.
// Everything here has to be true of what ListFlow does: change it when that changes.
export default function Privacy() {
  const s = getSettings();
  const name = s.business_name.trim();
  const who = name || "The business that runs this site";
  const months = Number(s.erase_months);
  const temu = Number(s.temu_erase_days);
  return (
    <main style={{ maxWidth: 720, margin: "40px auto", padding: "0 20px", lineHeight: 1.6 }}>
      <h1>{name ? `${name} privacy policy` : "ListFlow privacy policy"}</h1>
      <p>{who} sells on online marketplaces such as eBay, Amazon, Etsy, TikTok Shop, Temu and OnBuy. ListFlow is our private tool for listing our products and handling our orders. It is not offered to the public. We are responsible for the personal details described here.</p>
      <h2>What we keep</h2>
      <p>For each order: the buyer&apos;s name, delivery address, and, where the marketplace gives them, phone and email, with the items ordered. We get these from the marketplace the order was placed on.</p>
      <h2>What we use it for</h2>
      <p>Only to deliver the order, and to handle questions, returns, refunds and the records the law asks us to keep. We need the details to carry out our contract with the buyer. We do not use them for marketing, do not sell them, and do not give them to artificial intelligence services.</p>
      <h2>Who else handles it</h2>
      <ul>
        <li>Amazon Web Services, which hosts our server and its backups in London.</li>
        <li>The courier chosen for the parcel, such as Royal Mail or Evri, which gets the name, address, and phone and email for delivery updates.</li>
        <li>The marketplace the order came from, which gets the tracking number.</li>
      </ul>
      <p>We keep the details in the UK. A courier may handle them abroad, for example for a parcel sent abroad, under the safeguards in its own privacy notice.</p>
      <h2>How long</h2>
      <p>
        We erase buyers&apos; details when they are no longer needed for the order, returns or refunds.
        {temu >= 1 && ` For Temu orders this happens by itself ${temu} days after despatch.`}
        {months >= 1 && ` For ${temu >= 1 ? "other" : "all"} orders it happens by itself ${months} months after the order.`}
        {" "}Backups are replaced within about a week. We keep the order itself, without the buyer&apos;s details, for our accounts. When eBay tells us a member has closed their account, we erase the details we can match to them from finished orders. Couriers keep their own delivery records for the time in their privacy notices.
      </p>
      <h2>Your rights</h2>
      <p>
        You can ask for a copy of your details, or ask us to correct or erase them, or object to how we use them. {s.privacy_email ? <>Write to <a href={`mailto:${s.privacy_email}`}>{s.privacy_email}</a>, or message us on the marketplace you bought from.</> : "Message us on the marketplace you bought from."} We answer within one month. If you are not happy with our answer, you can complain to the Information Commissioner&apos;s Office at <a href="https://ico.org.uk">ico.org.uk</a>.
      </p>
      <h2>Security</h2>
      <p>Data is held on a private server behind a password and two-step sign-in. Only staff who need buyer details for their work can see them, and an activity log records who opened, printed or downloaded them. Buyers&apos; names, addresses, phones and emails, saved courier labels, and marketplace sign-in tokens are stored encrypted (AES-256).</p>
    </main>
  );
}
