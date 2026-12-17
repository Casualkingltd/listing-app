import type { PromptDefaults } from "./prompts";

// Ready-made AI prompts: one master standard for every listing, plus a prompt per product type.
// Each prompt is self-contained (only one AI prompt is picked on Add product), so every category
// starts with the same MASTER text, then adds its own rules. Channel boxes start with that
// channel's base rules, then the category's notes for that channel.
// Limits checked December 2026. Amazon: Item name 75 characters (from 27 July 2026, all
// categories except media) plus a separate 125-character Item highlights field.

export const STARTER_VERSION = "2026-12";

const MASTER = `QUALITY STANDARD (every listing, every channel)
Goal: a listing that is as good as or better than the best seller in this category: easy to read on a phone in a few seconds, full of the words buyers really type, and 100% accurate.

1. Accuracy first
- Use only facts from the photos, the supplier page and my notes. If a fact matters to buyers (size, material, fabric mix, pack quantity, dimensions, age range, care) and you cannot see it or read it, do not guess: add it to needs_checking.
- Never claim certifications (OEKO-TEX, GOTS, organic, Egyptian cotton, hypoallergenic, antibacterial, anti-allergy, flame retardant, eco-friendly, sustainable, waterproof, breathable to a standard) unless my notes or the supplier page clearly state them. If the page claims one, keep it out of the listing and add "Confirm the [claim] before listing" to needs_checking.
- "Egyptian cotton" and a thread count are only allowed when the page states them AND the material is cotton. Microfibre / polyester is never "cotton". If the source contradicts itself (e.g. "microfibre Egyptian cotton"), use the safer fact (microfibre) and flag the conflict.
- No health, medical, safety or temperature-regulation promises (e.g. "helps you sleep", "regulates body temperature", "safe for babies") unless the source proves them.

2. Buyer-first wording
- Lead with what the buyer is searching for: product type, then the feature that decides the purchase (size, material, fit, pack quantity, colour).
- Each sentence gives one real benefit linked to a fact: feature, then what it means for the buyer. Example: "Poppers along the bottom hold the duvet in place, so it does not bunch up overnight."
- Plain, confident UK English. Short sentences (under 20 words). No filler ("high quality", "premium", "amazing", "perfect", "best"), no hype, no exclamation marks, no emojis, no ALL CAPS words (except the Amazon bullet headings described below), no special symbols (~ ! * $ ? _ { } # < > | ; ^ ¬ ¦ ™ ® ©).
- Never use a competitor's brand or another shop's name. Never write prices, discounts, "sale", "best seller", "No. 1", "free delivery", delivery times, returns terms, guarantees, phone numbers, email addresses, websites or QR codes.
- Do not repeat the same word more than twice in a title. Do not stuff keywords; every keyword must read naturally.

3. Keywords
- Before writing, list privately the 15 to 25 phrases a UK shopper would type for this product (product type, synonyms, UK and US spellings like "colour/color" only in backend fields, size words, material, use, room/occasion, recipient, style). Put the most important ones in the title, the next ones in bullets and description, and the leftovers in the backend or tags fields.
- UK terms first: trousers (not pants), jumper, trainers, duvet cover, pillowcase, single / double / king / super king, nappies, school uniform.

4. Mobile-friendly layout
- Most buyers read on a phone. Put the key fact in the first 40 characters of the title and the first line of the description.
- Short paragraphs (2 to 3 lines), one idea per line in lists, a blank line between sections, headings on their own line. No tables except a size guide; no wide text blocks.

5. Variations (sizes, colours, packs)
- When the product has variations, write titles and descriptions that cover the whole range ("Available in Single, Double, King and Super King"). Do not name one size or colour as the only one.
- Size and colour names must be the standard ones buyers know (Single, Double, King, Super King; XS to 3XL; Age 3-4 Years; Navy, Sky Blue, Sage Green, Cream). Keep my variation names exactly.
- If prices differ by size, never mention prices.

6. Specifications and attributes
- Fill every attribute / item specific you can prove, using the channel's own value names (e.g. eBay "Department: Men", Amazon "Material: Cotton"). The more correct attributes, the higher the listing ranks in filters.
- Never state the weight of the item or the parcel (lightweight is fine).

7. needs_checking
- Add a short note for every guess, every missing must-have detail and every claim I must confirm before publishing.`;

const AMAZON = `AMAZON UK RULES
Title (Item name):
- Amazon now allows 75 characters for the title (all categories except media) and shows a separate 125-character "Item highlights" line under it. Write the title in 75 characters or fewer, including spaces. If the product has variations, keep it to 55 characters, because the app adds the size and colour in brackets to each variation's title.
- Order: Brand + product type + key feature + material/fit + size or pack count (+ colour only for a single item without variations). Example: "[Brand] Duvet Cover Set with Pillowcases, Brushed Microfibre" ([Brand] stands for the real brand; with no brand, start with the product type).
- Capitalise the first letter of each main word; keep "and, or, for, with, of, the, in" lower case. Numerals not words (2 Pack). No full stop at the end.
- After the title, put the other important search words (materials, uses, sizes, rooms, recipients) in the first bullet and in search_terms, because there is no room for them in the title any more.
Bullet points (the "About this item" box), exactly 5:
- Each starts with a short benefit heading of 2 to 5 words in CAPITAL LETTERS, then a colon, then one or two plain sentences. 150 to 250 characters each.
- Order: 1) the main reason to buy (material and feel), 2) design and construction details (closures, stitching, pockets, fit), 3) size and fit or what is included, 4) care and durability (washing instructions, fade and shrink resistance only if stated), 5) use and gift ideas (who and where it suits).
- No emojis, no symbols, no prices, no promotions, no guarantees, no "N/A". Each bullet gives facts, not repeated keywords.
Description (plain text, up to 2000 characters):
- An opening paragraph of 2 to 3 sentences that sells the product, then sections. Each section heading alone on its own line ending with a colon: "Features:", "Specifications:", "Size guide:" (if there is one), "Care:", "What's included:". Each point on its own line starting with "- ". A blank line between sections.
- Note: if the brand has A+ content, Amazon shows A+ instead of this text on most screens, but it is still read for search, so write it fully.
Search terms (backend, under 249 bytes):
- Words not already in the title or bullets: synonyms, US spellings, common misspellings, uses, rooms, recipients, styles. Single spaces, no commas, no brand names, no repeated words, no "best/cheap/sale".
Attributes:
- Fill Colour, Size, Material, Pattern, Style, Item shape, Number of items, Care instructions, Fabric type, Target gender / Department, Age range and the category's own required attributes. Use Amazon's usual value words (e.g. "Solid" for a plain pattern).`;

const EBAY = `EBAY UK RULES
Title (80 characters maximum, use 70 to 80):
- Most searched words first: Brand (if any, else skip) + product type + key feature + material + size range or pack + colour range + gender/age. Example: "Brushed Microfibre Duvet Cover Set with Pillowcases Single Double King Size".
- No ALL CAPS, no symbols (!!! *** ~ L@@K), no "free postage", no words that are not true for this item. Do not repeat words.
Item specifics:
- Fill as many as possible with true values: Brand (Unbranded if none), Type, Department, Size, Size Type, Colour, Material, Pattern, Style, Theme, Features, Character (only if licensed and confirmed), Fabric Type, Closure, Care Instructions, Number of Pieces / Unit Quantity, Country of Origin (only if known), MPN ("Does not apply" if none). Use eBay's own value words.
Description (description_html):
- Mobile-friendly HTML only: <h3>, <p>, <ul>, <li>, <strong>, and one simple <table> for a size guide. No inline widths, no fonts, no colours, no images, no scripts, no links, no iframes.
- Layout: <h3> short product name, an opening <p> of 2 to 3 sentences (this is what eBay shows first on phones, so put the key facts in the first 800 characters), <h3>Key features</h3> with a <ul> of 5 to 8 points that each start with a <strong> short heading, <h3>Specifications</h3> as a <ul> of "Name: value" points, <h3>Size guide</h3> (if a size chart was given), <h3>Care</h3>, <h3>What's included</h3>.
- Never mention postage, returns or payment; those come from the account settings.`;

const TIKTOK = `TIKTOK SHOP UK RULES
Title (25 to 255 characters; write 60 to 120):
- On phones only about the first 35 characters show in the feed, so start with the product type and its most appealing feature, e.g. "Soft Brushed Duvet Cover Set with Pillowcases | Single Double King".
- Title Case, numerals for numbers, no emojis, no ALL CAPS, no prices or promotions, no "viral", "TikTok made me buy it" or other platform names.
Description (plain text, 600 to 1200 characters):
- First line: the hook, one sentence on what it is and why people love it.
- Then "Why you'll love it:" with 4 to 6 short lines starting with "- ", then "Details:" with material, size range, colours, pack contents, then "Care:" and "In the box:". Short lines that read well on a phone. Friendly, warm tone, still factual.
- No links, no contact details, no other platforms, no medical or health claims, no before-and-after claims.
Attributes:
- Fill every attribute TikTok asks for in this category (Material, Colour, Size, Pattern, Season, Style, Gender, Age group, Quantity per pack, Care instructions) with true values only.`;

const ETSY = `ETSY RULES
- Etsy only allows items that are handmade, designed by the seller, vintage (20+ years old) or craft supplies. If this product is a factory-made item bought in, add "Check this item is allowed on Etsy" to needs_checking.
- Title up to 140 characters, the clearest buyer phrase first, then a few descriptive phrases separated by commas. No repeated words.
- 13 tags of up to 20 characters each: multi-word phrases buyers type (e.g. "duvet cover double", "gift for her"), no repeats of the same tag, no single generic words.
- Description: first 2 lines are the hook (Etsy shows these in search on phones), then short sections: "About this item", "Details", "Size guide" (if given), "Care".`;

const OTHER = `ONBUY / TEMU / OTHER MARKETPLACES
- Title up to 150 characters: Brand (if any) + product type + key feature + material + size range + colour range.
- 5 bullets, each 100 to 200 characters, starting with a short heading and a colon.
- Description: opening paragraph, then "Features:", "Specifications:", "Size guide:" (if given), "Care:", "What's included:", one point per line.`;

const BASE: Record<string, string> = { amazon: AMAZON, ebay: EBAY, tiktok: TIKTOK, etsy: ETSY, other: OTHER };

type Cat = {
  name: string;
  intro: string;
  notes: Partial<Record<"amazon" | "ebay" | "tiktok" | "etsy" | "other", string>>;
  required: string[];
  defaults?: PromptDefaults;
};

const CATEGORIES: Cat[] = [
  {
    name: "Bedding & home textiles",
    intro: `CATEGORY: BEDDING AND HOME TEXTILES (duvet covers and sets, fitted and flat sheets, pillowcases, duvets and pillows, throws, bedspreads)
- Use UK bed sizes and always give the exact measurements in cm with inches in brackets for every size: duvet cover width x length, pillowcase size (standard 50 x 75 cm or housewife / Oxford where stated), fitted sheet width x length x pocket depth.
- Say exactly what is in the set for each size (e.g. Single: 1 duvet cover + 1 pillowcase; Double and King: 1 duvet cover + 2 pillowcases). If not given, flag it.
- Name the closure (poppers / press studs, buttons, zip, envelope pillowcases) and the fabric (brushed microfibre, polycotton 50/50, 100% cotton, cotton percale, sateen, flannelette, fleece) only as stated. Thread count only for cotton and only if stated.
- Describe feel in honest words: soft, smooth, brushed, crisp, cosy, easy-iron, quick-drying.
- Care: wash temperature, tumble dry and ironing as stated. "Easy care" or "non-iron" only if stated.
- Buyer questions to answer: Will it fit my duvet? What colour is it really (describe the shade, e.g. "pale sky blue")? Does it shrink or bobble? Is a pillowcase included?
- Good search words: duvet cover set, quilt cover, bedding set, bed linen, pillow cases, double bed, king size, super king, single bed, poppers, non iron, easy care, brushed, microfibre, polycotton, bedroom, guest room, kids room.`,
    notes: {
      amazon: `BEDDING ON AMAZON
- Title example (under 75): "[Brand] Double Duvet Cover Set, Brushed Microfibre with Pillowcases".
- Bullet 3 heading e.g. "SIZE AND WHAT'S INCLUDED:" with exact cm sizes for the variation range.
- Attributes: Size (Single, Double, King, Super King), Colour, Material, Thread count (cotton only, if stated), Pattern, Closure type, Number of pieces, Fabric type, Care instructions, Room type (Bedroom).`,
      ebay: `BEDDING ON EBAY
- Item specifics: Type (Duvet Cover Set / Fitted Sheet / Pillowcase...), Size, Colour, Material, Pattern, Thread Count (cotton only, if stated), Closure, Number of Pieces, Features (Easy Care, Non-Iron... only if stated), Room (Bedroom), Department (Adults / Kids).
- Put a size table in the description: Size | Duvet cover (cm and in) | Pillowcases (number and size).`,
      tiktok: `BEDDING ON TIKTOK SHOP
- Hook on comfort and look, e.g. "Hotel-style softness for your bedroom, in four calm colours."
- Mention the bedroom makeover angle (fresh look, matching colours) without promising results.`,
      etsy: "BEDDING ON ETSY: tags such as \"duvet cover double\", \"bedding set\", \"bedroom decor\", \"housewarming gift\".",
    },
    required: ["Size", "Colour", "Material", "Pieces included"],
    defaults: { tone: "warm, calm, premium but factual" },
  },
  {
    name: "Men's clothing",
    intro: `CATEGORY: MEN'S CLOTHING (T-shirts, shirts, hoodies and sweatshirts, joggers, jeans and trousers, shorts, jackets and coats)
- Sizes: UK letter sizes (S, M, L, XL, XXL, 3XL) or waist/leg in inches for trousers and jeans. Give chest / waist / inside leg measurements in cm (inches) from the size chart only. Say if it is regular, slim, relaxed or oversized fit only if stated or clearly visible.
- Fabric: exact composition if stated (e.g. 80% cotton, 20% polyester), fabric type (fleece, French terry, jersey, denim, twill), and feel (soft brushed inside, stretch).
- Construction details buyers care about: pockets (zip, side, back), waistband (elasticated, drawcord), cuffs (ribbed, open hem), hood, zip, collar, sleeve length, leg shape (tapered, straight, cuffed).
- Uses: everyday, gym, running, lounging, work, travel, gifts for him (dad, husband, boyfriend).
- Good search words for joggers: joggers, jogging bottoms, tracksuit bottoms, sweatpants, trackies, fleece joggers, cuffed joggers, open hem, gym bottoms, men's lounge pants, zip pockets.`,
    notes: {
      amazon: `MEN'S CLOTHING ON AMAZON
- Title example (under 55 with variations): "[Brand] Men's Fleece Joggers with Zip Pockets, Cuffed".
- Attributes: Department (Men), Size, Size system (UK), Fit type, Colour, Material composition, Closure type, Pocket description, Leg style / Sleeve type / Neck style, Care instructions, Occasion.`,
      ebay: `MEN'S CLOTHING ON EBAY
- Item specifics: Department (Men), Type, Size, Size Type (Regular / Big & Tall), Colour, Material, Fit, Style, Closure, Pattern, Features (Pockets, Drawstring...), Occasion, Season, Theme, Inside Leg / Waist Size (trousers), Sleeve Length / Neckline (tops).`,
      tiktok: "MEN'S CLOTHING ON TIKTOK SHOP: hook on comfort and everyday style, e.g. \"Your new go-to joggers for gym days and lazy Sundays.\" Mention how it fits (true to size, relaxed) only from the size chart or my notes.",
    },
    required: ["Size", "Colour", "Material", "Fit"],
    defaults: { tone: "confident, practical, friendly" },
  },
  {
    name: "Women's clothing",
    intro: `CATEGORY: WOMEN'S CLOTHING (dresses, tops and T-shirts, hoodies and sweatshirts, jeans and trousers, jackets and coats, knitwear)
- Sizes: UK dress sizes (6 to 24) or S to XXL as given; if the supplier uses EU or US sizes, show the UK size and say "EU 38 / UK 10" only where the chart shows it. Measurements in cm (inches) from the size chart only.
- Describe fit and shape precisely: bodycon, A-line, wrap, shift, oversized, cropped, high-waisted, wide leg, straight leg; length (mini, midi, maxi); neckline; sleeve style.
- Fabric composition, stretch, lining, see-through or not (only if known), closures.
- Occasions: work, evening, holiday, wedding guest, casual, lounge. Gift angle only when it suits.`,
    notes: {
      amazon: "WOMEN'S CLOTHING ON AMAZON\n- Attributes: Department (Women), Size, Size system (UK), Fit type, Colour, Material composition, Neck style, Sleeve type, Length, Pattern, Occasion, Care instructions.",
      ebay: "WOMEN'S CLOTHING ON EBAY\n- Item specifics: Department (Women), Type, Size, Size Type (Regular / Petite / Plus), Colour, Material, Style, Dress Length / Leg Style, Neckline, Sleeve Length, Pattern, Occasion, Season, Fit, Closure, Features.",
      tiktok: "WOMEN'S CLOTHING ON TIKTOK SHOP: hook on the look and how to wear it, e.g. \"The easy midi dress that goes from desk to dinner.\" Give 2 or 3 styling ideas.",
    },
    required: ["Size", "Colour", "Material", "Fit"],
    defaults: { tone: "stylish, warm, factual" },
  },
  {
    name: "Kids & baby clothing",
    intro: `CATEGORY: KIDS AND BABY CLOTHING (boys, girls, baby clothing, school uniform)
- Sizes by age: "Age 3-4 Years", "Age 5-6 Years", baby "0-3 Months", "6-12 Months". Give height and chest in cm from the size chart only.
- Safety: never claim a product is "safe", "tested", "certified" or "suitable from birth" unless stated. Hoods and necklines on clothes for young children must not have drawstrings or functional cords (UK standard BS EN 14682): if a photo shows cords on a hood or neck of a kids' item, add "Check drawstrings meet BS EN 14682" to needs_checking.
- Do not put any child's name or personal details in listings. Describe models only as "model" if shown.
- Parents care about: soft and comfortable fabric, easy on and off (poppers, elastic waist), washable at 40 or 60 degrees, room to grow, school-ready colours (grey, black, navy, bottle green, maroon, white).
- School uniform search words: school trousers, school skirt, school polo shirt, school jumper, cardigan, pinafore, PE kit, back to school, boys, girls, unisex.`,
    notes: {
      amazon: "KIDS ON AMAZON\n- Title includes Boys / Girls / Baby / Unisex and the age range, e.g. \"[Brand] Girls School Pinafore Dress, Age 3-12 Years\".\n- Attributes: Department (Boys / Girls / Baby), Age range description, Size (age), Size system (UK), Colour, Material, Closure type, Care instructions.",
      ebay: "KIDS ON EBAY\n- Item specifics: Department (Boys / Girls / Unisex Kids / Baby), Age Group / Size (Age), Type, Colour, Material, Style, Closure, Features, Occasion (School, Casual), Character (only if licensed and confirmed).\n- Put the age range at the start of the title.",
      tiktok: "KIDS ON TIKTOK SHOP: speak to parents, e.g. \"Soft, comfy and easy to wash, ready for busy school mornings.\" Never ask children to buy.",
    },
    required: ["Age range", "Colour", "Material"],
    defaults: { tone: "warm, reassuring, practical" },
  },
  {
    name: "Nightwear & loungewear",
    intro: `CATEGORY: NIGHTWEAR AND LOUNGEWEAR (pyjamas, nightdresses, dressing gowns, onesies, lounge sets, for adults and children)
- Children's nightwear in the UK must meet the Nightwear (Safety) Regulations and carry the right label. Never say "flame retardant" or "meets fire safety" unless my notes say so; for children's nightwear always add "Confirm nightwear safety label" to needs_checking.
- Describe fabric and feel (cotton jersey, fleece, coral fleece, satin, flannel), what is in the set (top + bottoms), waistband, cuffs, pockets, buttons.
- Sizes by age for kids, UK sizes for adults, with measurements from the chart only.
- Uses: sleep, lounging, Christmas Eve box, matching family pyjamas, gifts.`,
    notes: {
      amazon: "NIGHTWEAR ON AMAZON\n- Attributes: Department, Size, Colour, Material, Set contents / Number of pieces, Sleeve type, Leg style, Closure type, Care instructions.",
      ebay: "NIGHTWEAR ON EBAY\n- Item specifics: Department, Type (Pyjama Set, Nightdress, Dressing Gown...), Size, Colour, Material, Sleeve Length, Pattern, Theme (Christmas only if it is), Occasion.",
      tiktok: "NIGHTWEAR ON TIKTOK SHOP: cosy hook, e.g. \"Cosy pyjamas for slow mornings and movie nights.\"",
    },
    required: ["Size", "Colour", "Material", "Set contents"],
    defaults: { tone: "cosy, warm, factual" },
  },
  {
    name: "Socks & underwear",
    intro: `CATEGORY: SOCKS AND UNDERWEAR (multipacks, boxers, briefs, trunks, bras, vests, socks)
- Pack quantity is the most important fact: put it near the start of the title and in the first bullet ("Pack of 5"). Say if colours are mixed / assorted and show which.
- Shoe size range for socks (UK 6-11), waist size for underwear, from the chart only.
- Fabric composition, stretch, waistband, cushioned sole, reinforced heel and toe, seams, only as stated.
- Hygiene: these items cannot be returned once opened on many shops, but never write returns terms in the listing.
- Good search words: multipack, pack of, cotton rich, everyday, sports, work socks, ankle socks, trainer socks, boxers for men, gift set.`,
    notes: {
      amazon: "SOCKS AND UNDERWEAR ON AMAZON\n- Attributes: Number of items (pack quantity), Size, Colour (Multicolour for mixed packs), Material composition, Department, Style (ankle, crew, trainer), Care instructions.",
      ebay: "SOCKS AND UNDERWEAR ON EBAY\n- Item specifics: Department, Type, Size (Shoe size range for socks), Colour, Material, Number in Pack, Style, Features, Occasion.",
      tiktok: "SOCKS AND UNDERWEAR ON TIKTOK SHOP: value and comfort hook, e.g. \"Fresh everyday socks for the whole week, in one pack.\" No prices.",
    },
    required: ["Pack quantity", "Size", "Colour", "Material"],
    defaults: { tone: "practical, friendly" },
  },
  {
    name: "Hats, caps & accessories",
    intro: `CATEGORY: HATS, CAPS AND ACCESSORIES (beanies, baseball caps, bucket hats, sun hats, scarves, gloves, snoods)
- Size: one size or head circumference in cm (inches), adjustable strap or stretch, age range for kids, only as stated.
- Fabric: knit, acrylic, wool blend (with percentage), fleece lining, cotton twill; peak shape; brim width; turn-up cuff; pom pom (faux fur or yarn).
- Season and use: winter warmth, sun protection (never give UPF numbers unless stated), running, festivals, school, gifts and stocking fillers.
- Unisex where it is; say men's / women's / kids' only when clear.`,
    notes: {
      amazon: "HATS ON AMAZON\n- Attributes: Department, Size (One Size or head size), Colour, Material, Hat style (Beanie, Baseball cap...), Closure type, Care instructions, Season.",
      ebay: "HATS ON EBAY\n- Item specifics: Department, Type (Beanie, Baseball Cap...), Size, Colour, Material, Style, Pattern, Features (Adjustable, Lined...), Season, Occasion.",
      tiktok: "HATS ON TIKTOK SHOP: style hook, e.g. \"The cosy beanie that goes with every winter coat.\"",
    },
    required: ["Size", "Colour", "Material"],
    defaults: { tone: "friendly, stylish" },
  },
  {
    name: "Shoes & slippers",
    intro: `CATEGORY: SHOES AND SLIPPERS (trainers, school shoes, boots, sandals, slippers for men, women and kids)
- UK shoe sizes first; EU or US only where the chart shows them. Width fitting only if stated. Foot length in cm from the chart only.
- Upper material, lining, sole (rubber, EVA, non-slip only if stated), fastening (laces, Velcro / hook and loop, slip-on, zip), heel height in cm.
- Comfort words only when supported: cushioned insole, memory foam, padded collar.
- Uses: school, running, walking, everyday, indoor / outdoor.`,
    notes: {
      amazon: "SHOES ON AMAZON\n- Attributes: Department, Shoe size, Size system (UK), Width, Colour, Outer material, Inner material, Sole material, Closure type, Heel height, Occasion.",
      ebay: "SHOES ON EBAY\n- Item specifics: Department, Type, UK Shoe Size, EU Shoe Size (only if shown), Colour, Upper Material, Lining Material, Outsole Material, Closure, Heel Height, Style, Occasion, Features.",
      tiktok: "SHOES ON TIKTOK SHOP: comfort and style hook, e.g. \"Easy slip-on comfort for school runs and weekends.\"",
    },
    required: ["Size", "Colour", "Upper material"],
    defaults: { tone: "practical, friendly" },
  },
];

export type StarterPrompt = { name: string; body: string; channels: Record<string, string>; required: string[]; defaults: PromptDefaults };

export const GENERAL_STARTER: StarterPrompt = {
  name: "General",
  body: MASTER,
  channels: BASE,
  required: [],
  defaults: {},
};

/** Every ready-made prompt, General first. */
export const STARTER_PROMPTS: StarterPrompt[] = [
  GENERAL_STARTER,
  ...CATEGORIES.map((c) => ({
    name: c.name,
    body: `${MASTER}\n\n${c.intro}`,
    channels: Object.fromEntries(Object.entries(BASE).map(([k, base]) => [k, c.notes[k as keyof Cat["notes"]] ? `${base}\n\n${c.notes[k as keyof Cat["notes"]]}` : base])),
    required: c.required,
    defaults: c.defaults ?? {},
  })),
];
