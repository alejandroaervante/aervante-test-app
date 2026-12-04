const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS owners (
      id TEXT PRIMARY KEY,
      google_sub TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS shops (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      reward TEXT NOT NULL,
      stamps_required INTEGER NOT NULL,
      color TEXT NOT NULL,
      pin_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id),
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      stamps INTEGER NOT NULL DEFAULT 0,
      visits INTEGER NOT NULL DEFAULT 0,
      rewards INTEGER NOT NULL DEFAULT 0,
      auth_token TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (shop_id, phone)
    );
    CREATE TABLE IF NOT EXISTS devices (
      device_id TEXT NOT NULL,
      serial TEXT NOT NULL REFERENCES cards(id),
      push_token TEXT NOT NULL,
      PRIMARY KEY (device_id, serial)
    );
    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id),
      name TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      removed_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id TEXT NOT NULL REFERENCES cards(id),
      type TEXT NOT NULL,
      at INTEGER NOT NULL
    );
  `);
  // Shops made before owner accounts existed have no owner and keep their PIN.
  const shopColumns = db.prepare('PRAGMA table_info(shops)').all().map((c) => c.name);
  if (!shopColumns.includes('owner_id')) db.exec('ALTER TABLE shops ADD COLUMN owner_id TEXT REFERENCES owners(id)');
  // One Stripe subscription per shop; sub_status is Stripe's own word for its state.
  for (const col of ['stripe_customer', 'stripe_sub', 'sub_status']) {
    if (!shopColumns.includes(col)) db.exec(`ALTER TABLE shops ADD COLUMN ${col} TEXT`);
  }
  const ownerColumns = db.prepare('PRAGMA table_info(owners)').all().map((c) => c.name);
  if (!ownerColumns.includes('session_version')) db.exec('ALTER TABLE owners ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0');
  // Who made each change: 'owner', 'pin', or a team member's id.
  const eventColumns = db.prepare('PRAGMA table_info(events)').all().map((c) => c.name);
  if (!eventColumns.includes('by')) db.exec('ALTER TABLE events ADD COLUMN by TEXT');
  return db;
}

module.exports = { openDb };
