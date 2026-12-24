# ListFlow

A private web app for listing products on many marketplace accounts (eBay, Amazon, Etsy, TikTok Shop, OnBuy, Temu and others) and running the daily stock and purchase-order workflow.

## What works now

- Logins for each person (the first login is created with `SETUP_CODE`). If no admin can sign in, add `RESET_CODE` (20 or more random letters and numbers) to the hosting settings and use "Forgot your password?" on the sign-in page. Each code works once, and two-step login stays on.
- Add a product from photos, a supplier link, a saved webpage and your notes. Claude writes a master product record plus listings for eBay, Amazon, Etsy, TikTok Shop and other marketplaces.
- Parcel size on Add product: pick Letter, Large Letter, Small Parcel or Medium Parcel (Royal Mail's largest sizes) and the boxes fill in, or type your own. A weight over the type's limit is flagged, and a picked type is used for shipping only, never as the product's measurements.
- Picking one of those types also uses Royal Mail Tracked 48 postage for that product's profit, target margins and lowest price (prices in Settings → Shipping integration → Evri or Royal Mail → Postage costs, starting from the public ones of October 2026). Products without a type keep the Evri bands.
- Edit each channel's listing with length checks, then approve it.
- Suppliers with order email and daily cut-off time; each SKU links to a supplier.
- Stock in hand and stockroom row for each SKU.
- Selling accounts: any number per marketplace, each with an owner. Choose which accounts each product goes to.
- CSV export per channel or per account.
- Orders: import CSV from Click & Drop, eBay, Amazon, Etsy or any channel (column names are recognised automatically; re-imports are skipped). Each sale reduces stock.
- Stock: one count per SKU, adjustments and stock counts, stock files per account.
- Stock control: each SKU is set to **I have stock** (channels show the exact count) or **Pick up from supplier** (channels never show less than its minimum, 10 by default, each sale goes on the supplier's purchase order, and the level rises once a day when it sells fast). A supplier out of stock tick shows a number you choose (counting down) and stops ordering. Alerts (oversold, supplier out of stock, fast sellers) show on the Stock page and can be emailed.
- Purchase orders: at each supplier's cut-off the shortfall (sold beyond stock, minus open POs) becomes a PO and is emailed. Book goods in to add stock.
- Shipping: at the dispatch cut-off, new orders go into a Click & Drop CSV. Upload the tracking file back; download tracking files per account.
- Printing: pick lists, packing slips, POs, stock lists grouped by SKU, supplier, item or stockroom row.
- Supplier messages: editable templates (standard, collection today, urgent) with placeholders; a default per supplier, changeable per PO.
- Local suppliers: set to "straight away" and their PO is emailed as soon as orders are imported.
- Account defaults: each selling account has its own brand, price markup and rounding, condition, dispatch time, postage/returns/payment policies, location, VAT, category, title prefix/suffix and description header/footer. Any of them (plus price and title) can be changed for one product on one account. Per-account exports apply them.
- Photos: channel-ready versions (enhance, sharpen, white background, size, file limit), on/off per channel and per product.
- Couriers: Click & Drop, Evri, DPD, Parcelforce and any other, each with its own editable CSV column layout; rules pick the courier by account, weight, value or postcode; change per order.

- Buyers' names, addresses, phones and emails, and saved Evri labels, are encrypted (AES-256) with `ENCRYPTION_KEY`, or `SESSION_SECRET` if that is not set. Never change or lose that key.
- Buyers' details can be hidden from a login (Settings → Users), old ones can be erased automatically (Settings → My data, off until you choose), with a shorter time for Temu orders, one buyer's details can be found, downloaded and erased when they ask (same page), the public privacy page says what these settings do, and the activity log (Settings → Activity log, admins) keeps sign-ins, who opened, printed or downloaded buyers' details (page, request and which orders came back), and every exchange of them with a marketplace or courier, for 13 months. Only admins can connect or remove selling accounts and courier logins. Removing a person signs them out at once.
- Direct connections to eBay, Etsy, Amazon (UK), TikTok Shop, Temu (UK local seller) and OnBuy (UK): connect each account, publish a product to every ticked account at once, orders come into the one Orders screen every 5 minutes, stock is sent to every listing within a minute of any change, and tracking goes back automatically. Each needs its app keys in `.env.example`; Etsy's keystring and shared secret are typed on each shop's own page (an Etsy seller app opens only its own shop), and Temu's app key, secret and access token on the account's own page too, and Temu answers only the server addresses on the app's IP white list. OnBuy's live consumer key and secret key are typed on the account's page too; OnBuy makes a new product within about 30 minutes, then ListFlow sends its price and stock to put it on sale. OnBuy needs a GS1 barcode for every size and colour, so a listing without them is kept ready on standby and never sent; Selling accounts → the OnBuy account → Barcodes lists those best sellers first, shows how many barcodes to buy, takes a pasted list or CSV file (used for OnBuy only), and each listing then goes live by itself.
- Royal Mail Click & Drop: send a shipping file's Royal Mail orders straight into Click & Drop, print labels there, and tracking comes back by itself.

- Suppliers: short code for SKUs (new products get e.g. SW-Hoodie001), WhatsApp number, send by email / WhatsApp / their website, collection (default) or delivery.
- Purchase orders, Done: press Done till now (or up to a chosen date and time) when you have already ordered what is listed; nothing is sent, it is saved as an open PO to book in, and later orders start a new list. A PO is done by itself once it is emailed or sent on WhatsApp (website orders: once paid too); Done on a waiting PO takes it off Ready to send.
- Purchase orders, Edit and Delete: change quantities, take items off or add one on an open PO, with a reminder to resend if it had been sent. Delete hides the PO (Undo brings it back) and puts anything not received back on the To order list.
- Purchase orders: Ready to send bar with WhatsApp and email buttons, website orders to pay with the order list, "paid online, notify when ready" WhatsApp message, and a printable collection run per supplier. VAT number on POs and packing slips.
- Orders can be deleted (stock goes back if not shipped).
- AI prompts: saved category prompts (all channels) and per-channel prompts with default settings and required details; chosen from dropdowns on Add product and remembered. Add your own channels.
- Variations (size, colour...): each with its own SKU, stock, supplier code and price; exported as parent/child rows; published to eBay and TikTok as one multi-variation listing, and to Amazon as a parent with one child per variation (the variation theme, e.g. SIZE/COLOR, is picked from what the Amazon category allows). Every detail the Amazon category requires (fabric type, country of origin, apparel size...) is filled from the product basics and listing, the rest by the AI, kept on the product and shown under Publish.
- Multi-buy offers (Settings → Multi-buy offers): tiers such as save 5% on any 2, 10% on any 3, 15% on any 4, 20% on 6. On eBay ListFlow keeps them running itself in Discounts Manager (multi-buy for 2–4 items, an order discount for bigger tiers), for every listing in the shop or only ListFlow's, with new listings joining automatically. Amazon and TikTok Shop cannot take offers from other software, so the page gives the Seller Central steps and each account's SKU list. A profit check lists products that would fall below their margin and can leave them out.
- Main photo per channel (e.g. hero image on eBay, white background on Amazon).
- Amazon A+ content (product page → A+ content tab, for Brand Registered brands): the AI writes five designed banners in the style of a full A+ page (header banner, feature icons, close-ups, who it is for, closing banner) and a Brand Story ("From the brand": background, About card, "What makes us better" card, 3 questions). ListFlow draws every picture from the product's photos at Amazon's sizes, with large text for phones, and shows each at computer and phone width. Edit the words, colours and photos, then send: ListFlow uploads the pictures, checks them with Amazon, links the ASINs (found from your SKUs) and submits for approval; the status (waiting, approved, rejected) is checked every hour. With a Gemini key (Settings → AI key) Gemini designs each whole banner (layout, lettering, lifestyle scenes) from the product photos and approved words, remaking only banners that changed; A+ can also be made automatically for every new product. Without Gemini, ListFlow's templates draw them (optionally with OpenAI lifestyle photos). Product video still goes in Seller Central.

- Image studio (Listings → Image studio, needs the Gemini key): upload reference photos, screenshots, a link or details and Gemini makes the listing pictures in your own house style (your Gemini "Listing-gallery" skill, editable): main image on pure white (#FFFFFF, product at 85%, no text, enforced after Gemini), hero infographic, eBay hero with flag and delivery badges (eBay only, never Amazon or A+), lifestyle, on a model, feature callouts, close-up, care, dimensions, size chart, what's in the pack, all colours. Each picture is checked by Claude against your reference photos (length, proportions, colours, details) and made again once if it differs. "Make a product from these" opens Add product with them; Add product can also make them automatically after the listing is written (then A+ is made from them), and each product's Photos tab can make more. A+ banners and Brand Story use the same house style and accuracy rules.
- Price check (Home → Price check, and Market watch → Price watch): always on and automatic. Every product on a selling account is watched by itself, and each account gets its own price, 5p (changeable) under the cheapest competitor on that marketplace, going up as well as down, never below the price that leaves £2 profit (changeable) after cost, fees, VAT, postage and packaging on that account (the dearest variation's cost for products with variations). Competitors are your links (each counts for one marketplace or every account), eBay's own search (your listing left out) and the AI searching Amazon, TikTok Shop, Etsy, OnBuy and Temu. A SKU or one account can have its own lowest/highest price, an account can be left out, and the check can be turned off for one SKU. A SKU without a cost price is not changed until one is added.

## Phase 2

- Accounting sync (Xero, QuickBooks).
- Direct connections for other couriers' APIs.

## Running it

Own server (Amazon Lightsail, London): see `deploy/README.md`.

Hosting: Railway (railway.com). Create a project from this GitHub repository, add a volume mounted at `/data`, and set the variables in `.env.example`. Run a single instance: the daily jobs run inside the web server.

On your own computer: Node 22, then `npm install`, `npm run build`, `npm start`.
