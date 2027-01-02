import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { cleanBarcode } from "./barcode";
import { BUYER_COLS, decryptText, encryptBytes, encryptText, hasKey, isEncryptedFile } from "./secrets";

export const DATA_DIR = path.resolve(process.env.DATA_DIR || "./data");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");

const globalForDb = globalThis as unknown as { __db?: Database.Database };

function open(): Database.Database {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const db = new Database(path.join(DATA_DIR, "app.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  // Buyers' details are encrypted in the orders table: write them with enc(?), search them with dec(column).
  db.function("enc", { deterministic: false }, encryptText);
  db.function("dec", { deterministic: true }, decryptText);
  db.function("barcode_ok", { deterministic: true }, (v) => (cleanBarcode(v) ? 1 : 0));
  migrate(db);
  encryptSaved(db);
  return db;
}

/** Encrypts buyers' details and courier labels saved before encryption was added. Finds nothing to do after the first start. */
function encryptSaved(db: Database.Database) {
  if (!hasKey()) return;
  const plain = (c: string) => `(${c} != '' AND ${c} != 'Erased' AND ${c} NOT LIKE 'enc1:%')`;
  const where = BUYER_COLS.map(plain).join(" OR ");
  if (db.prepare(`SELECT 1 FROM orders WHERE ${where} LIMIT 1`).get()) {
    const n = db.prepare(`UPDATE orders SET ${BUYER_COLS.map((c) => `${c} = enc(${c})`).join(", ")} WHERE ${where}`).run().changes;
    console.log(`Encrypted the buyer's details on ${n} orders.`);
    // Rewrite the file so the old readable text is not left behind in it.
    try {
      db.exec("VACUUM");
      db.pragma("wal_checkpoint(TRUNCATE)");
    } catch (e) {
      console.error("Could not tidy the database after encrypting:", e);
    }
  }
  const dir = path.join(DATA_DIR, "labels");
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith(".pdf")) continue;
    try {
      const file = path.join(dir, f);
      const b = fs.readFileSync(file);
      if (isEncryptedFile(b)) continue;
      fs.writeFileSync(`${file}.tmp`, encryptBytes(b));
      fs.renameSync(`${file}.tmp`, file);
    } catch (e) {
      console.error(`Could not encrypt the label ${f}:`, e);
    }
  }
}

// Each entry runs once, in order. Add new entries at the end; never edit old ones.
const MIGRATIONS: string[] = [
  `CREATE TABLE suppliers (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     contact_name TEXT,
     email TEXT,
     phone TEXT,
     address TEXT,
     cutoff_time TEXT,
     notes TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE products (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     sku TEXT NOT NULL UNIQUE,
     title TEXT,
     supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
     supplier_sku TEXT,
     cost_price REAL,
     sell_price REAL,
     stock_qty INTEGER NOT NULL DEFAULT 0,
     source_url TEXT,
     source_text TEXT,
     notes TEXT,
     images TEXT NOT NULL DEFAULT '[]',
     master TEXT,
     status TEXT NOT NULL DEFAULT 'draft',
     ai_error TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE listings (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
     channel TEXT NOT NULL,
     data TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'draft',
     external_id TEXT,
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     UNIQUE(product_id, channel)
   );`,
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     username TEXT NOT NULL UNIQUE COLLATE NOCASE,
     password_hash TEXT NOT NULL,
     is_admin INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE accounts (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     channel TEXT NOT NULL,
     name TEXT NOT NULL,
     owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     connected INTEGER NOT NULL DEFAULT 0,
     credentials TEXT,
     active INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE listing_targets (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
     account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
     status TEXT NOT NULL DEFAULT 'selected',
     external_id TEXT,
     error TEXT,
     published_at TEXT,
     UNIQUE(product_id, account_id)
   );
   ALTER TABLE products ADD COLUMN stock_location TEXT;
   ALTER TABLE products ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;`,
  `CREATE TABLE orders (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
     channel_label TEXT,
     order_ref TEXT NOT NULL,
     order_date TEXT NOT NULL,
     buyer_name TEXT,
     address1 TEXT, address2 TEXT, address3 TEXT, city TEXT, county TEXT, postcode TEXT, country TEXT,
     phone TEXT, email TEXT,
     shipping_service TEXT,
     total REAL,
     status TEXT NOT NULL DEFAULT 'new',
     tracking_number TEXT,
     carrier TEXT,
     shipping_batch_id INTEGER,
     shipped_at TEXT,
     tracking_sent INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     UNIQUE(account_id, order_ref)
   );
   CREATE TABLE order_items (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
     product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
     sku TEXT,
     title TEXT,
     qty INTEGER NOT NULL,
     price REAL
   );
   CREATE TABLE stock_moves (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
     change INTEGER NOT NULL,
     reason TEXT NOT NULL,
     ref TEXT,
     user_id INTEGER,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE purchase_orders (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
     po_number TEXT NOT NULL UNIQUE,
     status TEXT NOT NULL DEFAULT 'open',
     email_status TEXT NOT NULL DEFAULT 'not_sent',
     email_error TEXT,
     sent_at TEXT,
     received_at TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE po_lines (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
     product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
     sku TEXT NOT NULL,
     supplier_sku TEXT,
     title TEXT,
     stock_location TEXT,
     qty INTEGER NOT NULL,
     unit_cost REAL,
     received_qty INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE shipping_batches (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     order_count INTEGER NOT NULL DEFAULT 0,
     auto INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
   CREATE TABLE job_runs (key TEXT PRIMARY KEY, last_date TEXT NOT NULL);
   ALTER TABLE products ADD COLUMN weight_g INTEGER;`,
  `CREATE TABLE message_templates (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     subject TEXT NOT NULL,
     body TEXT NOT NULL
   );
   INSERT INTO message_templates (name, subject, body) VALUES
   ('Standard order', 'Purchase order {po_number} from {business_name}',
    'Hello {contact_name},\n\nPlease supply the items below for purchase order {po_number} ({total_units} units in total).\nPlease confirm the order and let us know the delivery date.\n\nThank you,\n{business_name}'),
   ('Collection today (local)', 'Order {po_number} for collection today - {business_name}',
    'Hello {contact_name},\n\nPlease get the items below ready for collection. I will pick them up today.\nPurchase order {po_number}, {total_units} units in total.\n\nPlease let me know straight away if anything is out of stock.\n\nThank you,\n{business_name}'),
   ('Urgent order', 'URGENT: purchase order {po_number} from {business_name}',
    'Hello {contact_name},\n\nThis order is urgent. Please send the items below today if possible.\nPurchase order {po_number}, {total_units} units in total.\n\nThank you,\n{business_name}');
   ALTER TABLE suppliers ADD COLUMN template_id INTEGER REFERENCES message_templates(id) ON DELETE SET NULL;
   ALTER TABLE suppliers ADD COLUMN order_mode TEXT NOT NULL DEFAULT 'cutoff';
   ALTER TABLE purchase_orders ADD COLUMN message TEXT;
   CREATE TABLE couriers (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     default_service TEXT,
     columns TEXT NOT NULL,
     active INTEGER NOT NULL DEFAULT 1,
     sort INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE courier_rules (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     courier_id INTEGER NOT NULL REFERENCES couriers(id) ON DELETE CASCADE,
     account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
     min_weight_g INTEGER,
     max_weight_g INTEGER,
     min_value REAL,
     max_value REAL,
     postcode_prefix TEXT,
     sort INTEGER NOT NULL DEFAULT 0
   );
   ALTER TABLE orders ADD COLUMN courier_id INTEGER REFERENCES couriers(id) ON DELETE SET NULL;`,
  `ALTER TABLE products ADD COLUMN photo_mode TEXT NOT NULL DEFAULT 'auto';`,
  `ALTER TABLE accounts ADD COLUMN defaults TEXT;
   ALTER TABLE listing_targets ADD COLUMN overrides TEXT;`,
  `ALTER TABLE order_items ADD COLUMN external_line_id TEXT;
   ALTER TABLE orders ADD COLUMN clickdrop_id TEXT;
   ALTER TABLE orders ADD COLUMN tracking_error TEXT;
   ALTER TABLE listing_targets ADD COLUMN pushed_qty INTEGER;
   ALTER TABLE listing_targets ADD COLUMN offer_id TEXT;
   ALTER TABLE accounts ADD COLUMN last_sync TEXT;
   ALTER TABLE accounts ADD COLUMN sync_error TEXT;
   ALTER TABLE accounts ADD COLUMN last_order_time TEXT;
   CREATE TABLE sync_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     account_id INTEGER,
     kind TEXT NOT NULL,
     message TEXT NOT NULL,
     ok INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );`,
  `ALTER TABLE suppliers ADD COLUMN short_code TEXT;
   ALTER TABLE suppliers ADD COLUMN whatsapp TEXT;
   ALTER TABLE suppliers ADD COLUMN send_via TEXT NOT NULL DEFAULT 'email';
   ALTER TABLE suppliers ADD COLUMN webstore_url TEXT;
   ALTER TABLE suppliers ADD COLUMN fulfilment TEXT NOT NULL DEFAULT 'collection';
   ALTER TABLE purchase_orders ADD COLUMN fulfilment TEXT NOT NULL DEFAULT 'collection';
   ALTER TABLE purchase_orders ADD COLUMN whatsapp_sent_at TEXT;
   ALTER TABLE purchase_orders ADD COLUMN paid_at TEXT;
   ALTER TABLE purchase_orders ADD COLUMN collected_at TEXT;`,
  `CREATE TABLE prompts (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     kind TEXT NOT NULL,            -- 'channel' or 'category'
     channel TEXT,                  -- listing key for channel prompts
     name TEXT NOT NULL,
     body TEXT NOT NULL DEFAULT '',
     defaults TEXT,                 -- JSON of fixed values
     required TEXT,                 -- JSON list of details that must be filled
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE custom_channels (
     key TEXT PRIMARY KEY,
     label TEXT NOT NULL,
     title_limit INTEGER,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   ALTER TABLE products ADD COLUMN prompt_choice TEXT;
   ALTER TABLE products ADD COLUMN channel_main TEXT;
   ALTER TABLE products ADD COLUMN parent_id INTEGER REFERENCES products(id) ON DELETE CASCADE;
   ALTER TABLE products ADD COLUMN variant TEXT;
   CREATE INDEX products_parent ON products(parent_id);
   ALTER TABLE listing_targets ADD COLUMN pushed_sig TEXT;
   INSERT INTO prompts (kind, channel, name, body, defaults) VALUES
     ('channel', 'ebay', 'Standard eBay', 'Write for eBay UK buyers. Lead the title with the words buyers search for. Fill as many item specifics as the sources support.', '{"main_photo":"hero"}'),
     ('channel', 'amazon', 'Standard Amazon', 'Follow Amazon UK style rules strictly: no promotional words, no emojis, no prices in the text.', '{"main_photo":"white"}'),
     ('channel', 'etsy', 'Standard Etsy', 'Warm, descriptive tone. Use all 13 tags.', '{"main_photo":"hero"}'),
     ('channel', 'tiktok', 'Standard TikTok Shop', 'Short, punchy, easy to read on a phone.', '{"main_photo":"white"}'),
     ('channel', 'other', 'Standard OnBuy / Temu', 'Plain, factual listing.', '{"main_photo":"white"}'),
     ('category', NULL, 'General', 'No special rules for this category.', NULL);`,
  `ALTER TABLE users ADD COLUMN totp_secret TEXT;
   ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE users ADD COLUMN password_changed_at TEXT;
   ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE users ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE users ADD COLUMN locked_until TEXT;
   ALTER TABLE users ADD COLUMN last_totp_step INTEGER;
   -- Existing passwords were set under the old 8-character rule: ask for a new one at next login.
   UPDATE users SET must_change_password = 1, password_changed_at = datetime('now');`,
  `ALTER TABLE orders ADD COLUMN tags TEXT;`,
  `ALTER TABLE orders ADD COLUMN group_key TEXT;
   CREATE TABLE order_groups (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );`,
  `ALTER TABLE orders ADD COLUMN clone_of INTEGER;`,
  `CREATE TABLE watch_sites (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     url TEXT NOT NULL,
     notify TEXT NOT NULL DEFAULT 'none',
     email TEXT,
     whatsapp TEXT,
     every_min INTEGER NOT NULL DEFAULT 60,
     active INTEGER NOT NULL DEFAULT 1,
     last_checked TEXT,
     last_error TEXT,
     last_found INTEGER,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE watch_items (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     site_id INTEGER NOT NULL REFERENCES watch_sites(id) ON DELETE CASCADE,
     url TEXT NOT NULL,
     title TEXT NOT NULL,
     image TEXT,
     price TEXT,
     baseline INTEGER NOT NULL DEFAULT 0,
     first_seen TEXT NOT NULL DEFAULT (datetime('now')),
     UNIQUE(site_id, url)
   );
   CREATE INDEX watch_items_seen ON watch_items(first_seen);`,
  `ALTER TABLE order_items ADD COLUMN unit_cost REAL;
   -- Keep the cost price at the time of sale, so later price changes don't rewrite old profit.
   CREATE TRIGGER order_items_cost_ins AFTER INSERT ON order_items WHEN NEW.unit_cost IS NULL AND NEW.product_id IS NOT NULL
   BEGIN
     UPDATE order_items SET unit_cost = (SELECT COALESCE(p.cost_price, pp.cost_price) FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.id = NEW.product_id) WHERE id = NEW.id;
   END;
   CREATE TRIGGER order_items_cost_link AFTER UPDATE OF product_id ON order_items WHEN NEW.unit_cost IS NULL AND NEW.product_id IS NOT NULL
   BEGIN
     UPDATE order_items SET unit_cost = (SELECT COALESCE(p.cost_price, pp.cost_price) FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.id = NEW.product_id) WHERE id = NEW.id;
   END;`,
  `ALTER TABLE products ADD COLUMN ship_cost REAL;`,
  // New products wait for the seller to approve their SKUs before anything is listed. Existing ones count as approved.
  `ALTER TABLE products ADD COLUMN sku_ok INTEGER NOT NULL DEFAULT 1;`,
  // EAN per product or variation, and the photo shown for a variation.
  `ALTER TABLE products ADD COLUMN ean TEXT;
   ALTER TABLE products ADD COLUMN image TEXT;`,
  // Each category holds one prompt per channel, saved together.
  `CREATE TABLE category_prompts (
     category_id INTEGER NOT NULL REFERENCES prompts(id) ON DELETE CASCADE,
     channel TEXT NOT NULL,
     body TEXT NOT NULL DEFAULT '',
     PRIMARY KEY (category_id, channel)
   );`,
  // Product basics common to every channel, package size, and AI photo drafts.
  `ALTER TABLE products ADD COLUMN basics TEXT;
   ALTER TABLE products ADD COLUMN package TEXT;
   ALTER TABLE products ADD COLUMN photo_drafts TEXT;
   ALTER TABLE products ADD COLUMN draft_images TEXT;`,
  // Photo room: photos kept in named groups, ready to use on listings.
  `CREATE TABLE photo_groups (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE room_photos (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     group_id INTEGER REFERENCES photo_groups(id) ON DELETE SET NULL,
     file TEXT NOT NULL,
     original_name TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE INDEX room_photos_group ON room_photos(group_id);`,
  // Listings asked for on an account that is not live yet: published when it goes live.
  `ALTER TABLE listing_targets ADD COLUMN queued INTEGER NOT NULL DEFAULT 0;`,
  // Competitor price watch: rules per SKU, competitor links, prices seen and changes made.
  `CREATE TABLE price_rules (
     product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
     mode TEXT NOT NULL DEFAULT 'suggest',        -- 'auto' or 'suggest'
     floor_price REAL,
     ceiling_price REAL,
     beat_by REAL NOT NULL DEFAULT 0.01,
     beat_unit TEXT NOT NULL DEFAULT 'gbp',      -- 'gbp' or 'pct'
     match_postage INTEGER NOT NULL DEFAULT 1,   -- compare price + postage
     every_hours INTEGER NOT NULL DEFAULT 6,
     last_run TEXT,
     last_note TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE competitors (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
     url TEXT NOT NULL,
     label TEXT,
     price REAL,
     postage REAL,
     manual INTEGER NOT NULL DEFAULT 0,
     active INTEGER NOT NULL DEFAULT 1,
     checked_at TEXT,
     error TEXT
   );
   CREATE INDEX competitors_product ON competitors(product_id);
   CREATE TABLE price_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
     competitor_id INTEGER,
     kind TEXT NOT NULL,                         -- 'seen' (competitor price) or 'ours' (our price changed)
     old_price REAL,
     new_price REAL,
     note TEXT,
     at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE INDEX price_log_product ON price_log(product_id, at);`,
  // The SKU prefix a listing was published with, so stock updates reach the same SKU if the prefix changes later.
  `ALTER TABLE listing_targets ADD COLUMN sku_prefix TEXT`,
  // The marketplace's item number and photo for each order line, so orders show a photo even when the SKU is not in Products.
  `ALTER TABLE order_items ADD COLUMN item_ref TEXT;
   ALTER TABLE order_items ADD COLUMN image_url TEXT;`,
  // Shipping accounts: several accounts per courier (Evri, Royal Mail, DPD...), one of them the default.
  `CREATE TABLE shipping_accounts (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     courier TEXT NOT NULL,                 -- evri, royalmail, dpd, parcelforce, yodel, dhl, ups, fedex, other
     name TEXT NOT NULL,
     account_number TEXT,
     mode TEXT NOT NULL DEFAULT 'file',     -- 'file' (upload file on the courier's website) or 'api' (connected)
     credentials TEXT,                      -- encrypted API key / login for 'api'
     is_default INTEGER NOT NULL DEFAULT 0,
     active INTEGER NOT NULL DEFAULT 1,
     notes TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   ALTER TABLE couriers ADD COLUMN shipping_account_id INTEGER REFERENCES shipping_accounts(id) ON DELETE SET NULL;
   ALTER TABLE couriers ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE orders ADD COLUMN shipping_account_id INTEGER;`,
  // Evri is the default service for orders no shipping rule sends elsewhere.
  `UPDATE couriers SET is_default = 1 WHERE id = (SELECT id FROM couriers WHERE name LIKE 'Evri%' ORDER BY sort, id LIMIT 1) AND NOT EXISTS (SELECT 1 FROM couriers WHERE is_default = 1);`,
  // Labels made directly with a courier's API (Evri): the saved PDF and any error.
  `ALTER TABLE orders ADD COLUMN label_file TEXT;
   ALTER TABLE orders ADD COLUMN label_error TEXT;`,
  // When labels and despatch notes were last printed, for the order status icons.
  `ALTER TABLE orders ADD COLUMN label_printed_at TEXT;
   ALTER TABLE orders ADD COLUMN note_printed_at TEXT;`,
  // Undo and Redo for order actions: the orders before and after, and the stock change.
  `CREATE TABLE IF NOT EXISTS undo_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     user_id INTEGER,
     label TEXT NOT NULL,
     before TEXT NOT NULL,
     after TEXT NOT NULL,
     stock TEXT NOT NULL,
     undone INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );`,
  // Shipping services table per courier: service code, other names, favourite.
  `ALTER TABLE couriers ADD COLUMN service_code TEXT;
   ALTER TABLE couriers ADD COLUMN aliases TEXT;
   ALTER TABLE couriers ADD COLUMN favourite INTEGER NOT NULL DEFAULT 0;`,
  // Each courier's own upload file / label layout (Header = field), used by all its services.
  `ALTER TABLE shipping_accounts ADD COLUMN columns TEXT;`,
  // Courier labels: the reference shows units x SKU (e.g. 1xCK16-BLK-XL) instead of the order number.
  `UPDATE couriers SET columns = replace(replace(replace(columns, 'Order reference = order_ref', 'Order reference = units_sku'), 'Customer Reference = order_ref', 'Customer Reference = units_sku'), 'Reference = order_ref', 'Reference = units_sku');
   UPDATE shipping_accounts SET columns = replace(replace(replace(columns, 'Order reference = order_ref', 'Order reference = units_sku'), 'Customer Reference = order_ref', 'Customer Reference = units_sku'), 'Reference = order_ref', 'Reference = units_sku') WHERE columns IS NOT NULL;`,
  // Reference 1 = ListFlow order number, Reference 2 = units x SKU.
  `UPDATE couriers SET columns = replace(columns, ' = units_sku', ' = lf_no' || char(10) || 'Reference 2 = units_sku') WHERE columns LIKE '%= units_sku%' AND columns NOT LIKE '%Reference 2 =%';
   UPDATE shipping_accounts SET columns = replace(columns, ' = units_sku', ' = lf_no' || char(10) || 'Reference 2 = units_sku') WHERE columns LIKE '%= units_sku%' AND columns NOT LIKE '%Reference 2 =%';`,
  // Supplier's registered business name (separate from the short trading name).
  `ALTER TABLE suppliers ADD COLUMN business_name TEXT;`,
  // One name per supplier: the business name. Where one was typed, it becomes the supplier's name.
  `UPDATE suppliers SET name = trim(business_name) WHERE business_name IS NOT NULL AND trim(business_name) != '';
   UPDATE suppliers SET business_name = NULL;`,
  // How ListFlow fills a supplier's basket on their website: list (copy), shopify, quick (CSV upload) or custom link.
  `ALTER TABLE suppliers ADD COLUMN basket_mode TEXT NOT NULL DEFAULT 'list';
   ALTER TABLE suppliers ADD COLUMN basket_url TEXT;`,
  // Photo room folders belong to a supplier (shop), each folder holding one item's photos.
  `ALTER TABLE photo_groups ADD COLUMN supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL;`,
  // Photos made for one channel only (e.g. the Amazon colour grid, the eBay banner photo): {"file.jpg":"amazon"}.
  `ALTER TABLE products ADD COLUMN channel_only TEXT;`,
  // Category tree (Men > T-shirts): a category can sit under another one.
  // category_channels: the marketplace's own category for it (eBay category number, Amazon product type, Etsy/TikTok category number).
  // category_shops: the matching category made on one selling account (eBay Store category, Etsy shop section).
  `ALTER TABLE prompts ADD COLUMN parent_id INTEGER REFERENCES prompts(id) ON DELETE CASCADE;
   CREATE TABLE category_channels (
     category_id INTEGER NOT NULL REFERENCES prompts(id) ON DELETE CASCADE,
     channel TEXT NOT NULL,
     value TEXT NOT NULL,
     label TEXT,
     PRIMARY KEY (category_id, channel)
   );
   CREATE TABLE category_shops (
     category_id INTEGER NOT NULL REFERENCES prompts(id) ON DELETE CASCADE,
     account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
     external_id TEXT NOT NULL,
     name TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     PRIMARY KEY (category_id, account_id)
   );`,
  // Product categories get their own list, apart from AI prompts. The tree made in the AI prompts list moves here
  // (with its marketplace and shop links); a moved category that had prompt text written in it also stays as an AI prompt.
  `CREATE TABLE product_categories (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     parent_id INTEGER REFERENCES product_categories(id) ON DELETE CASCADE,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TEMP TABLE _moved AS
     SELECT id FROM prompts WHERE kind = 'category' AND (
       parent_id IS NOT NULL
       OR id IN (SELECT parent_id FROM prompts WHERE parent_id IS NOT NULL)
       OR id IN (SELECT category_id FROM category_channels)
       OR id IN (SELECT category_id FROM category_shops));
   CREATE TEMP TABLE _texty AS
     SELECT id FROM prompts WHERE id IN (SELECT id FROM _moved) AND (trim(body) != ''
       OR id IN (SELECT category_id FROM category_prompts WHERE trim(body) != ''));
   INSERT INTO product_categories (id, name, parent_id)
     SELECT id, name, parent_id FROM prompts WHERE id IN (SELECT id FROM _moved) ORDER BY parent_id IS NOT NULL, id;
   ALTER TABLE category_channels RENAME TO _cc_old;
   ALTER TABLE category_shops RENAME TO _cs_old;
   CREATE TABLE category_channels (
     category_id INTEGER NOT NULL REFERENCES product_categories(id) ON DELETE CASCADE,
     channel TEXT NOT NULL,
     value TEXT NOT NULL,
     label TEXT,
     PRIMARY KEY (category_id, channel)
   );
   CREATE TABLE category_shops (
     category_id INTEGER NOT NULL REFERENCES product_categories(id) ON DELETE CASCADE,
     account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
     external_id TEXT NOT NULL,
     name TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     PRIMARY KEY (category_id, account_id)
   );
   INSERT INTO category_channels SELECT * FROM _cc_old WHERE category_id IN (SELECT id FROM product_categories);
   INSERT INTO category_shops SELECT * FROM _cs_old WHERE category_id IN (SELECT id FROM product_categories);
   DROP TABLE _cc_old;
   DROP TABLE _cs_old;
   ALTER TABLE products ADD COLUMN category_id INTEGER REFERENCES product_categories(id) ON DELETE SET NULL;
   UPDATE products SET category_id = json_extract(prompt_choice, '$.category.id')
     WHERE prompt_choice IS NOT NULL AND json_valid(prompt_choice) AND json_extract(prompt_choice, '$.category.id') IN (SELECT id FROM product_categories);
   UPDATE prompts SET name = (SELECT p.name FROM prompts p WHERE p.id = prompts.parent_id) || ' ' || name
     WHERE id IN (SELECT id FROM _texty) AND parent_id IS NOT NULL;
   UPDATE prompts SET parent_id = NULL WHERE parent_id IS NOT NULL;
   DELETE FROM category_prompts WHERE category_id IN (SELECT id FROM _moved) AND category_id NOT IN (SELECT id FROM _texty);
   DELETE FROM prompts WHERE id IN (SELECT id FROM _moved) AND id NOT IN (SELECT id FROM _texty);
   DROP TABLE _moved;
   DROP TABLE _texty;`,
  // Size charts: {"image":"file.jpg","text":"..."} as the default for a category, and as used for one product.
  `ALTER TABLE product_categories ADD COLUMN size_chart TEXT;
   ALTER TABLE products ADD COLUMN size_chart TEXT;`,
  // A slightly different title for each selling account, made from the listing title (base_title).
  `CREATE TABLE title_variants (
     product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
     account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
     base_title TEXT NOT NULL,
     title TEXT NOT NULL,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     PRIMARY KEY (product_id, account_id)
   );`,
  // Which saved products suit each selling account: the categories it sells (none = all),
  // and products you chose to leave off it, so they never go up there by themselves.
  `CREATE TABLE account_categories (
     account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
     category_id INTEGER NOT NULL,
     PRIMARY KEY (account_id, category_id)
   );
   CREATE TABLE backlog_skips (
     account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
     product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     PRIMARY KEY (account_id, product_id)
   );`,
  // Stock control. keep_qty: channels never show less than this and each sale is reordered to bring it back (0 = off, NULL = not set yet: the default is filled in).
  // supplier_oos: the supplier is out of stock, so top-ups stop, it is left off purchase orders and channels show manual_qty,
  // which counts down as it sells. Stored on each SKU that sells (a variation, or a product without variations).
  `ALTER TABLE products ADD COLUMN keep_qty INTEGER;
   ALTER TABLE products ADD COLUMN supplier_oos INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE products ADD COLUMN manual_qty INTEGER;
   -- 1: keep_qty stays as set, even when levels follow sales speed.
   ALTER TABLE products ADD COLUMN keep_fixed INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE stock_alerts (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,            -- oversold, supplier_oos, level
     message TEXT NOT NULL,
     emailed INTEGER NOT NULL DEFAULT 0,
     dismissed INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE INDEX stock_alerts_open ON stock_alerts(dismissed, created_at);`,
  // Variation photos: one photo per colour, {"Black": "file.jpg"}. Other colours' photos are left out of each colour's gallery.
  `ALTER TABLE products ADD COLUMN colour_photos TEXT;`,
  // Amazon's required details for the product's Amazon category, filled once (from the product's facts, else by the AI) and reused: {"SHIRT": {"common": {...}, "per_sku": {...}}}.
  `ALTER TABLE products ADD COLUMN amazon_attrs TEXT;`,
  // Details each marketplace category requires, typed on Add product ({"amazon": {"fabric_type": "Cotton"}}),
  // and the last values typed for each marketplace category, offered again until changed.
  `ALTER TABLE products ADD COLUMN channel_fields TEXT;
   CREATE TABLE channel_field_defaults (
     channel TEXT NOT NULL,
     category TEXT NOT NULL,
     field TEXT NOT NULL,
     value TEXT NOT NULL,
     PRIMARY KEY (channel, category, field)
   );`,
  // A value changed to the one a marketplace category accepts (eBay Size XXL → 2XL), kept so it is the same every time.
  `CREATE TABLE value_maps (
     channel TEXT NOT NULL,
     category TEXT NOT NULL,
     aspect TEXT NOT NULL,
     value TEXT NOT NULL,
     mapped TEXT NOT NULL,
     PRIMARY KEY (channel, category, aspect, value)
   );`,
  // When a publish to this account started in the background (cleared when it ends).
  `ALTER TABLE listing_targets ADD COLUMN publishing_at TEXT;`,
  // Amazon A+ content for a product on one Amazon account: the banners and Brand Story (doc),
  // and what Amazon holds for each (amazon: the A+ document; brand_amazon: the Brand Story document).
  `CREATE TABLE aplus (
     product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
     account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
     doc TEXT NOT NULL,
     amazon TEXT,
     brand_amazon TEXT,
     instructions TEXT,
     error TEXT,
     busy_at TEXT,
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     PRIMARY KEY (product_id, account_id)
   );`,
  // Image studio: one run of Gemini product pictures (main on white, infographic, lifestyle...),
  // from reference photos, screenshots and details, for a product or on its own (product_id NULL).
  // results: [{ kind, file, error }] in the order asked. keep: add the pictures straight to the product.
  `CREATE TABLE studio_jobs (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
     name TEXT,
     refs TEXT NOT NULL DEFAULT '[]',
     details TEXT,
     extra TEXT,
     kinds TEXT NOT NULL DEFAULT '[]',
     results TEXT NOT NULL DEFAULT '[]',
     keep INTEGER NOT NULL DEFAULT 0,
     then_aplus INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'running',
     error TEXT,
     created_by INTEGER,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   );`,
  // Tracksuits added under Men, Women and Kids (the top categories of those names you already have), unless already there.
  `INSERT INTO product_categories (name, parent_id)
     SELECT 'Tracksuits', t.id FROM product_categories t
     WHERE t.parent_id IS NULL AND lower(trim(t.name)) IN ('men', 'women', 'kids')
       AND NOT EXISTS (SELECT 1 FROM product_categories c WHERE c.parent_id = t.id AND c.name = 'Tracksuits' COLLATE NOCASE);`,
  // The photo order chosen on each channel (Photos for each channel, dragged into place): {"amazon": ["a.jpg", "b.jpg"]}.
  `ALTER TABLE products ADD COLUMN channel_order TEXT;`,
  // Vests added under Men (the top category of that name you already have), unless already there.
  `INSERT INTO product_categories (name, parent_id)
     SELECT 'Vests', t.id FROM product_categories t
     WHERE t.parent_id IS NULL AND lower(trim(t.name)) = 'men'
       AND NOT EXISTS (SELECT 1 FROM product_categories c WHERE c.parent_id = t.id AND c.name COLLATE NOCASE IN ('Vests', 'Vest'));`,
  // Price check per SKU and per selling account. A rule belongs to the product as listed (a variation's
  // rule moves to its parent, as every variation shares one price on each account). Competitor links
  // can belong to one marketplace; the AI's own market check is kept per marketplace; each account has
  // its own price, lowest and highest price.
  `INSERT OR IGNORE INTO price_rules (product_id, mode, floor_price, ceiling_price, beat_by, beat_unit, match_postage, every_hours)
     SELECT p.parent_id, r.mode, r.floor_price, r.ceiling_price, r.beat_by, r.beat_unit, r.match_postage, r.every_hours
     FROM price_rules r JOIN products p ON p.id = r.product_id WHERE p.parent_id IS NOT NULL;
   UPDATE competitors SET product_id = (SELECT parent_id FROM products WHERE id = competitors.product_id)
     WHERE product_id IN (SELECT id FROM products WHERE parent_id IS NOT NULL);
   DELETE FROM price_rules WHERE product_id IN (SELECT id FROM products WHERE parent_id IS NOT NULL);
   ALTER TABLE price_rules ADD COLUMN use_ai INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE price_rules ADD COLUMN ai_every_hours INTEGER NOT NULL DEFAULT 24;
   ALTER TABLE price_rules ADD COLUMN ai_checked_at TEXT;
   ALTER TABLE price_rules ADD COLUMN market TEXT;
   ALTER TABLE competitors ADD COLUMN marketplace TEXT;
   ALTER TABLE price_log ADD COLUMN account_id INTEGER;
   CREATE TABLE price_rule_accounts (
     product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
     account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
     enabled INTEGER NOT NULL DEFAULT 1,
     floor_price REAL,
     ceiling_price REAL,
     price REAL,
     target REAL,
     note TEXT,
     changed_at TEXT,
     PRIMARY KEY (product_id, account_id)
   );`,
  // Price check is always on and automatic, 5p under the cheapest competitor (Arif, 20 Dec).
  `UPDATE price_rules SET mode = 'auto', beat_by = 0.05, beat_unit = 'gbp';`,
  // Screenshots and pasted text from Add product box 2: read by the listing AI, never listed as photos.
  `ALTER TABLE products ADD COLUMN ref_images TEXT;
   ALTER TABLE products ADD COLUMN ref_text TEXT;`,
  // Purchase orders "Done": sent, or ordered another way (phone, in the shop...), nothing left to send.
  // Ones already sent count as done; website orders only once they are paid and the supplier has been told.
  `ALTER TABLE purchase_orders ADD COLUMN done_at TEXT;
   ALTER TABLE purchase_orders ADD COLUMN edited_at TEXT;
   ALTER TABLE purchase_orders ADD COLUMN deleted_from TEXT;
   UPDATE purchase_orders SET done_at = COALESCE(whatsapp_sent_at, sent_at, datetime('now'))
     WHERE (whatsapp_sent_at IS NOT NULL OR email_status = 'sent')
       AND (supplier_id NOT IN (SELECT id FROM suppliers WHERE send_via = 'webstore') OR (paid_at IS NOT NULL AND whatsapp_sent_at IS NOT NULL));`,
  // A stock level nobody has set (NULL) is now filled in with the default, so a level turned off by hand becomes 0:
  // SKUs whose last level change was turning it off, and products whose variations are all off.
  `UPDATE products SET keep_qty = 0 WHERE keep_qty IS NULL AND 'top-up turned off' =
     (SELECT m.reason FROM stock_moves m WHERE m.product_id = products.id AND (m.reason = 'top-up turned off' OR m.reason LIKE 'keep listed at %') ORDER BY m.id DESC LIMIT 1);
   UPDATE products SET keep_qty = 0 WHERE keep_qty IS NULL
     AND EXISTS (SELECT 1 FROM products c WHERE c.parent_id = products.id)
     AND NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = products.id AND c.keep_qty IS NOT 0);`,
  // Two ways to stock a SKU: keep_qty 0 = "I have stock" (exact count), above 0 = "Pick up from supplier".
  // keep_min: the lowest level typed for a picked-up SKU; keep_qty rises above it when it sells fast (on from now).
  // SKUs never given a level: with stock in hand they keep their exact count, the rest are filled in with the default.
  `ALTER TABLE products ADD COLUMN keep_min INTEGER;
   UPDATE products SET keep_min = keep_qty WHERE keep_qty > 0
     AND (keep_fixed = 1 OR NOT EXISTS (SELECT 1 FROM settings WHERE key = 'stock_auto' AND value = '1'));
   UPDATE products SET keep_min = MIN(keep_qty, COALESCE(NULLIF(CAST((SELECT value FROM settings WHERE key = 'pd_quantity') AS INTEGER), 0), 10))
     WHERE keep_qty > 0 AND keep_min IS NULL;
   UPDATE products SET keep_qty = 0 WHERE keep_qty IS NULL AND stock_qty > 0
     AND NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = products.id);
   UPDATE products SET keep_qty = 0 WHERE keep_qty IS NULL
     AND EXISTS (SELECT 1 FROM products c WHERE c.parent_id = products.id)
     AND NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = products.id AND c.keep_qty IS NOT 0);
   -- On 23 Dec 2026 every SKU without a level was raised to the default, ones with stock in hand too. Those get their
   -- count back and become "I have stock", unless their level or count was changed by hand since.
   CREATE TEMP TABLE raised AS SELECT m.id AS move_id, m.product_id, m.change FROM stock_moves m JOIN products p ON p.id = m.product_id
     WHERE m.user_id IS NULL AND m.reason LIKE 'keep listed at %' AND m.created_at >= '2026-12-23 13:05:00' AND m.created_at < '2026-12-24 03:00:00'
       AND m.reason = 'keep listed at ' || p.keep_qty
       AND NOT EXISTS (SELECT 1 FROM stock_moves x WHERE x.product_id = m.product_id AND x.id != m.id AND (x.reason LIKE 'keep listed at %' OR x.reason = 'top-up turned off'))
       AND NOT EXISTS (SELECT 1 FROM stock_moves x WHERE x.product_id = m.product_id AND x.id > m.id AND x.reason = 'stock count')
       AND p.stock_qty - (SELECT SUM(x.change) FROM stock_moves x WHERE x.product_id = m.product_id AND x.id >= m.id) > 0;
   UPDATE products SET keep_qty = 0, keep_min = NULL, stock_qty = stock_qty - (SELECT r.change FROM raised r WHERE r.product_id = products.id)
     WHERE id IN (SELECT product_id FROM raised);
   INSERT INTO stock_moves (product_id, change, reason) SELECT product_id, -change, 'exact count put back' FROM raised;
   UPDATE products SET keep_qty = 0, keep_min = NULL WHERE EXISTS (SELECT 1 FROM raised r JOIN products c ON c.id = r.product_id WHERE c.parent_id = products.id)
     AND NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = products.id AND c.keep_qty IS NOT 0);
   DROP TABLE raised;
   INSERT INTO settings (key, value) VALUES ('stock_auto', '1') ON CONFLICT(key) DO UPDATE SET value = '1';`,
  // Who can see buyers' details (admins always can; everyone already added keeps access), and the activity log.
  `ALTER TABLE users ADD COLUMN see_buyers INTEGER NOT NULL DEFAULT 1;
   CREATE TABLE audit_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     at TEXT NOT NULL DEFAULT (datetime('now')),
     user_id INTEGER,
     username TEXT,
     action TEXT NOT NULL,
     detail TEXT NOT NULL DEFAULT '',
     ip TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX audit_log_at ON audit_log(at);`,
  `ALTER TABLE audit_log ADD COLUMN page TEXT NOT NULL DEFAULT '';
   ALTER TABLE audit_log ADD COLUMN request TEXT NOT NULL DEFAULT '';
   ALTER TABLE audit_log ADD COLUMN result TEXT NOT NULL DEFAULT '';
   ALTER TABLE audit_log ADD COLUMN service TEXT NOT NULL DEFAULT '';`,
  // GS1 barcodes used for OnBuy only (src/lib/onbuyBarcodes.ts); eBay and Amazon keep using products.ean.
  `ALTER TABLE products ADD COLUMN onbuy_ean TEXT;
   CREATE UNIQUE INDEX products_onbuy_ean ON products(onbuy_ean) WHERE onbuy_ean IS NOT NULL;`,
  // A cost added after an item sold is used for those past sales, wherever it is typed (product page, SKU table,
  // Stock, Profit). Only sales with no cost take it: one already recorded stays when the cost changes later.
  `CREATE TRIGGER products_cost_past_sales AFTER UPDATE OF cost_price ON products WHEN NEW.cost_price IS NOT NULL
   BEGIN
     UPDATE order_items SET unit_cost = NEW.cost_price
     WHERE unit_cost IS NULL AND (product_id = NEW.id OR product_id IN (SELECT id FROM products WHERE parent_id = NEW.id AND cost_price IS NULL));
   END;
   UPDATE order_items SET unit_cost = (SELECT COALESCE(p.cost_price, pp.cost_price) FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.id = order_items.product_id)
     WHERE unit_cost IS NULL AND product_id IS NOT NULL;`,
  // Products Claude added from folders (Settings → Claude, src/lib/claudeImport.ts). ref: the folder ("Kapton/1"), once only.
  // meta: what was sent with it; checks and version: what was found the last time the listings were checked.
  `CREATE TABLE claude_imports (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     ref TEXT NOT NULL COLLATE NOCASE UNIQUE,
     product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
     state TEXT NOT NULL DEFAULT 'working',      -- working, ready or failed
     step TEXT NOT NULL DEFAULT '',
     error TEXT,
     meta TEXT NOT NULL,
     photo_hash TEXT,
     checks TEXT,
     version TEXT,
     user_id INTEGER,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   );`,
  // Purchase orders: Auto or Manual for each supplier, in place of one switch for all of them (Settings → Miscellaneous).
  // Daily cut-off suppliers keep what that switch said. "Straight away" ones start on Manual: they now also order when
  // a shop's own orders come in (it was CSV imports only), so that waits until the seller presses Auto.
  `ALTER TABLE suppliers ADD COLUMN auto_send INTEGER NOT NULL DEFAULT 0;
   UPDATE suppliers SET auto_send = 1 WHERE order_mode != 'instant' AND EXISTS (SELECT 1 FROM settings WHERE key = 'po_auto_send' AND value = '1');
   DELETE FROM settings WHERE key = 'po_auto_send';
   INSERT INTO job_runs (key, last_date) SELECT 'po-last-order', COALESCE(MAX(id), 0) FROM orders WHERE 1 ON CONFLICT(key) DO NOTHING;`,
  // When the order was ticked off the packing list (src/lib/packingList.ts).
  `ALTER TABLE orders ADD COLUMN packed_at TEXT;`,
  // Orders CSV files, downloaded and imported, with the order lines in each (src/lib/orderFiles.ts).
  // A file for one supplier holds only that supplier's lines. item_id is 0 for an order that came in without items. cut: the cut-off used (src/lib/cutoff.ts).
  `CREATE TABLE order_files (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     kind TEXT NOT NULL,                         -- export (downloaded) or import
     name TEXT,
     cut TEXT NOT NULL DEFAULT 'none',
     user_id INTEGER,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE order_file_items (
     file_id INTEGER NOT NULL REFERENCES order_files(id) ON DELETE CASCADE,
     order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
     item_id INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (file_id, order_id, item_id)
   ) WITHOUT ROWID;
   CREATE INDEX order_file_items_order ON order_file_items(order_id);
   ALTER TABLE purchase_orders ADD COLUMN cut TEXT;`,
  // The status an order had when it was deleted, to bring it back. Empty on orders deleted before this was kept.
  `ALTER TABLE orders ADD COLUMN deleted_from TEXT;`,
  // Set when ListFlow found the order already dispatched on its marketplace. channel_check = 0: put back to To ship by hand, so never marked again.
  `ALTER TABLE orders ADD COLUMN channel_shipped_at TEXT;
   ALTER TABLE orders ADD COLUMN channel_check INTEGER NOT NULL DEFAULT 1;`,
  // Keywords of competing listings, for the AI to write from (src/lib/keywords.ts). words and rivals are JSON lists.
  `CREATE TABLE product_keywords (
     product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
     query TEXT NOT NULL DEFAULT '',
     words TEXT NOT NULL DEFAULT '[]',
     rivals TEXT NOT NULL DEFAULT '[]',
     note TEXT,
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   );`,
  // Researched keywords for a type of product ("hi vis polo shirt"), given to every new product of that type.
  `CREATE TABLE keyword_types (
     phrase TEXT NOT NULL,
     source TEXT NOT NULL,
     words TEXT NOT NULL DEFAULT '[]',
     rivals TEXT NOT NULL DEFAULT '[]',
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     PRIMARY KEY (phrase, source)
   );`,
  // Photos looked at before going to Amazon (src/lib/amazonPhotos.ts). off = 1: left off Amazon. by_hand = 1: the seller's own choice.
  `CREATE TABLE amazon_photos (
     name TEXT PRIMARY KEY,
     off INTEGER NOT NULL,
     why TEXT NOT NULL DEFAULT '',
     by_hand INTEGER NOT NULL DEFAULT 0,
     checked_at TEXT NOT NULL DEFAULT (datetime('now'))
   ) WITHOUT ROWID;`,
  // ship_by: when the shop says the order must go out by (UTC). archived_at: moved to Archived on the Orders page (src/lib/orderStatus.ts).
  `ALTER TABLE orders ADD COLUMN ship_by TEXT;
   ALTER TABLE orders ADD COLUMN archived_at TEXT;`,
  // Every supplier on Manual once: daily cut-off ones could be on Auto from the old single switch, not because Auto was pressed for them.
  `UPDATE suppliers SET auto_send = 0;`,
  // Units counted into stock when the order was dispatched without a purchase order, as {product: units} (goodsNotNeeded in src/lib/purchasing.ts).
  `ALTER TABLE orders ADD COLUMN goods_in TEXT;`,
  // 1: added, or its quantity changed, by hand. Dispatching orders never lowers it (goodsNotNeeded in src/lib/purchasing.ts).
  `ALTER TABLE po_lines ADD COLUMN by_hand INTEGER NOT NULL DEFAULT 0;`,
  // Items sold that are not in Products: their supplier, and the purchase order line each order line was bought on (src/lib/unlisted.ts).
  `CREATE TABLE unlisted_items (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     key TEXT NOT NULL UNIQUE,
     supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE
   );
   ALTER TABLE order_items ADD COLUMN po_line_id INTEGER;
   CREATE INDEX order_items_po_line ON order_items(po_line_id);`,
  // The message of one purchase order: its template and its own subject, when not the supplier's usual ones (message is already there).
  `ALTER TABLE purchase_orders ADD COLUMN subject TEXT;
   ALTER TABLE purchase_orders ADD COLUMN template_id INTEGER;`,
  // How a supplier was last sent a purchase order by hand (WhatsApp, email or both), chosen again next time. Auto sending goes by
  // send_via and never looks at this. Changing how they take orders on the Suppliers page starts again from that.
  `ALTER TABLE suppliers ADD COLUMN last_send TEXT;
   CREATE TRIGGER suppliers_last_send AFTER UPDATE OF send_via ON suppliers WHEN NEW.send_via IS NOT OLD.send_via
   BEGIN UPDATE suppliers SET last_send = NULL WHERE id = NEW.id; END;`,
  // When units were last added to a line of a purchase order not sent yet: orders up to then are on it. Empty: when the order was made.
  `ALTER TABLE po_lines ADD COLUMN topped_at TEXT;`,
  // What other suppliers charge for an item (src/lib/itemSuppliers.ts), and the supplier one order's item is bought from
  // when it is not the usual one (src/lib/switchSupplier.ts).
  `CREATE TABLE item_suppliers (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     item TEXT NOT NULL,
     supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
     code TEXT,
     cost REAL,
     UNIQUE(item, supplier_id)
   );
   ALTER TABLE order_items ADD COLUMN buy_from INTEGER REFERENCES suppliers(id) ON DELETE SET NULL;
   CREATE INDEX order_items_buy_from ON order_items(buy_from) WHERE buy_from IS NOT NULL;`,
  // Unsent purchase orders follow the waiting orders (updateDraft in src/lib/purchasing.ts). added: on a line with by_hand = 1, the units
  // put there for waiting orders, not typed; typed_at: when its number was typed. po_left_off: units taken off by hand, not to be put back (item: product id, or minus the id in unlisted_items).
  `ALTER TABLE po_lines ADD COLUMN added INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE po_lines ADD COLUMN typed_at TEXT;
   CREATE TABLE po_left_off (
     po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
     item INTEGER NOT NULL,
     qty INTEGER NOT NULL,
     PRIMARY KEY (po_id, item)
   );`,
];

function migrate(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS _migrations (n INTEGER PRIMARY KEY)`);
  const done = new Set(
    (db.prepare(`SELECT n FROM _migrations`).all() as { n: number }[]).map((r) => r.n),
  );
  MIGRATIONS.forEach((sql, i) => {
    if (done.has(i)) return;
    db.transaction(() => {
      db.exec(sql);
      db.prepare(`INSERT INTO _migrations (n) VALUES (?)`).run(i);
    })();
  });
}

export function db(): Database.Database {
  if (!globalForDb.__db) globalForDb.__db = open();
  return globalForDb.__db;
}

export type Supplier = {
  id: number;
  name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  cutoff_time: string | null;
  notes: string | null;
  template_id: number | null;
  order_mode: string;
  short_code: string | null;
  business_name: string | null;
  whatsapp: string | null;
  send_via: string; // email | whatsapp | both | webstore
  webstore_url: string | null;
  basket_mode: string;
  basket_url: string | null;
  fulfilment: string; // collection | delivery
  auto_send: number; // 1: purchase orders are made and sent by themselves; 0: only when the seller presses a button
};

export type ProductRow = {
  id: number;
  sku: string;
  title: string | null;
  supplier_id: number | null;
  supplier_sku: string | null;
  cost_price: number | null;
  sell_price: number | null;
  ship_cost?: number | null;
  sku_ok?: number;
  ean?: string | null;
  /** GS1 barcode used for OnBuy only (src/lib/onbuyBarcodes.ts). */
  onbuy_ean?: string | null;
  image?: string | null;
  basics?: string | null;
  package?: string | null;
  photo_drafts?: string | null;
  draft_images?: string | null;
  /** Reference pictures (JSON list of file names): screenshots of the supplier page, label, size chart. Read by the AI, never listed. */
  ref_images?: string | null;
  /** Text the seller pasted about the product (supplier description, email, size chart). */
  ref_text?: string | null;
  stock_qty: number;
  keep_qty?: number | null;
  keep_min?: number | null;
  supplier_oos?: number;
  manual_qty?: number | null;
  keep_fixed?: number;
  stock_location: string | null;
  weight_g: number | null;
  photo_mode: string;
  prompt_choice: string | null;
  category_id?: number | null;
  size_chart?: string | null;
  created_by: number | null;
  channel_main: string | null;
  channel_only: string | null;
  channel_order?: string | null;
  colour_photos?: string | null;
  amazon_attrs?: string | null;
  channel_fields?: string | null;
  parent_id: number | null;
  variant: string | null;
  source_url: string | null;
  source_text: string | null;
  notes: string | null;
  images: string;
  master: string | null;
  status: string;
  ai_error: string | null;
  created_at: string;
  updated_at: string;
};

export type User = { id: number; name: string; username: string; is_admin: number; see_buyers: number };

export type Account = {
  id: number;
  channel: string;
  name: string;
  owner_user_id: number | null;
  connected: number;
  active: number;
  owner_name?: string | null;
  last_sync?: string | null;
  sync_error?: string | null;
  last_order_time?: string | null;
};

export type ListingRow = {
  id: number;
  product_id: number;
  channel: string;
  data: string;
  status: string;
  external_id: string | null;
  updated_at: string;
};
