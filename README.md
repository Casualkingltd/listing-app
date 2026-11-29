# Listing App

A private web app for listing products on many marketplace accounts (eBay, Amazon, Etsy, TikTok Shop, OnBuy, Temu and others) and running the daily stock and purchase-order workflow.

## What works now

- Logins for each person (the first login is created with `SETUP_CODE`).
- Add a product from photos, a supplier link, a saved webpage and your notes. Claude writes a master product record plus listings for eBay, Amazon, Etsy, TikTok Shop and other marketplaces.
- Edit each channel's listing with length checks, then approve it.
- Suppliers with order email and daily cut-off time; each SKU links to a supplier.
- Stock in hand and stockroom row for each SKU.
- Selling accounts: any number per marketplace, each with an owner. Choose which accounts each product goes to.
- CSV export per channel or per account.

## Coming next

1. Connect eBay accounts and publish directly.
2. Connect Amazon accounts and publish directly.
3. Orders and labels through Royal Mail Click & Drop.
4. Daily purchase orders per supplier at its cut-off (shortfall only), emailed automatically.
5. Pick lists, labels and POs printed by SKU, supplier, item or stockroom row.

## Running it

Hosting: Railway (railway.com). Create a project from this GitHub repository, add a volume mounted at `/data`, and set the variables in `.env.example`.

On your own computer: Node 22, then `npm install`, `npm run build`, `npm start`.
