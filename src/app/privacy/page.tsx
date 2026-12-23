export const metadata = { title: "Privacy policy · ListFlow" };

// Public page: marketplaces (eBay, Etsy, Amazon, TikTok, Temu) ask for a privacy policy URL when an app is set up.
export default function Privacy() {
  return (
    <main style={{ maxWidth: 720, margin: "40px auto", padding: "0 20px", lineHeight: 1.6 }}>
      <h1>ListFlow privacy policy</h1>
      <p>ListFlow is a private tool used by one business to list its own products and handle its own orders on online marketplaces. It is not offered to the public.</p>
      <h2>What we keep</h2>
      <p>For each order: the buyer&apos;s name, delivery address, and, where the marketplace gives them, phone and email. We use these only to post the order and to answer questions about it.</p>
      <h2>Who sees it</h2>
      <p>Only the business&apos;s own staff, and the courier chosen for each parcel (for the delivery label). We never sell or share buyer details for marketing.</p>
      <h2>How long</h2>
      <p>Details are kept for as long as needed for orders, returns and accounting, then erased. When a marketplace tells us a member has closed their account, we erase that member&apos;s details from finished orders.</p>
      <h2>Security</h2>
      <p>Data is held on a private server behind a password and two-step sign-in. Only staff who need buyer details for their work can see them, and an activity log records who opened, printed or downloaded them. Buyers&apos; names, addresses, phones and emails, saved courier labels, and marketplace sign-in tokens are stored encrypted (AES-256).</p>
    </main>
  );
}
