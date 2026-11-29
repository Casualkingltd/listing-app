import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = path.resolve(process.env.DATA_DIR || "./data");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");

const globalForDb = globalThis as unknown as { __db?: Database.Database };

function open(): Database.Database {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const db = new Database(path.join(DATA_DIR, "app.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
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
};

export type ProductRow = {
  id: number;
  sku: string;
  title: string | null;
  supplier_id: number | null;
  supplier_sku: string | null;
  cost_price: number | null;
  sell_price: number | null;
  stock_qty: number;
  stock_location: string | null;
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

export type User = { id: number; name: string; username: string; is_admin: number };

export type Account = {
  id: number;
  channel: string;
  name: string;
  owner_user_id: number | null;
  connected: number;
  active: number;
  owner_name?: string | null;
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
