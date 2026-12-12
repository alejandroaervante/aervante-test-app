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
    CREATE TABLE IF NOT EXISTS push_subs (
      endpoint TEXT PRIMARY KEY,
      card_id TEXT NOT NULL REFERENCES cards(id),
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  // Shops made before owner accounts existed have no owner and keep their PIN.
  const shopColumns = db.prepare('PRAGMA table_info(shops)').all().map((c) => c.name);
  if (!shopColumns.includes('owner_id')) db.exec('ALTER TABLE shops ADD COLUMN owner_id TEXT REFERENCES owners(id)');
  // One Stripe subscription per shop; sub_status is Stripe's own word for its state.
  for (const col of ['stripe_customer', 'stripe_sub', 'sub_status']) {
    if (!shopColumns.includes(col)) db.exec(`ALTER TABLE shops ADD COLUMN ${col} TEXT`);
  }
  // The kind of business picks the reminder wording; remind_days NULL means that kind's usual gap, 0 means off.
  if (!shopColumns.includes('kind')) db.exec("ALTER TABLE shops ADD COLUMN kind TEXT NOT NULL DEFAULT 'other'");
  if (!shopColumns.includes('remind_days')) db.exec('ALTER TABLE shops ADD COLUMN remind_days INTEGER');
  if (!shopColumns.includes('remind_text')) db.exec("ALTER TABLE shops ADD COLUMN remind_text TEXT NOT NULL DEFAULT ''");
  // Growth: review link, what a visit is worth, extra free days, who referred the shop, last "open spots" message.
  if (!shopColumns.includes('review_url')) db.exec("ALTER TABLE shops ADD COLUMN review_url TEXT NOT NULL DEFAULT ''");
  if (!shopColumns.includes('avg_price')) db.exec('ALTER TABLE shops ADD COLUMN avg_price INTEGER');
  if (!shopColumns.includes('bonus_days')) db.exec('ALTER TABLE shops ADD COLUMN bonus_days INTEGER NOT NULL DEFAULT 0');
  if (!shopColumns.includes('referred_by')) db.exec('ALTER TABLE shops ADD COLUMN referred_by TEXT');
  if (!shopColumns.includes('ref_rewarded')) db.exec('ALTER TABLE shops ADD COLUMN ref_rewarded INTEGER NOT NULL DEFAULT 0');
  if (!shopColumns.includes('last_blast_at')) db.exec('ALTER TABLE shops ADD COLUMN last_blast_at INTEGER');
  const cardColumns = db.prepare('PRAGMA table_info(cards)').all().map((c) => c.name);
  // Extras: birthdays, a double-stamp day (0 = Sunday) in the shop's own time zone, and owner nudges.
  if (!shopColumns.includes('double_day')) db.exec('ALTER TABLE shops ADD COLUMN double_day INTEGER');
  if (!shopColumns.includes('tz')) db.exec("ALTER TABLE shops ADD COLUMN tz TEXT NOT NULL DEFAULT 'America/New_York'");
  if (!cardColumns.includes('birthday')) db.exec('ALTER TABLE cards ADD COLUMN birthday TEXT');
  if (!cardColumns.includes('bday_at')) db.exec('ALTER TABLE cards ADD COLUMN bday_at INTEGER');
  if (!cardColumns.includes('nudged_at')) db.exec('ALTER TABLE cards ADD COLUMN nudged_at INTEGER');
  if (!cardColumns.includes('winback_at')) db.exec('ALTER TABLE cards ADD COLUMN winback_at INTEGER');
  if (!cardColumns.includes('referred_by')) db.exec('ALTER TABLE cards ADD COLUMN referred_by TEXT');
  if (!cardColumns.includes('friend_done')) db.exec('ALTER TABLE cards ADD COLUMN friend_done INTEGER NOT NULL DEFAULT 0');
  if (!cardColumns.includes('last_visit_at')) {
    db.exec('ALTER TABLE cards ADD COLUMN last_visit_at INTEGER');
    db.exec('UPDATE cards SET last_visit_at = updated_at WHERE visits > 0');
  }
  if (!cardColumns.includes('gwallet')) db.exec('ALTER TABLE cards ADD COLUMN gwallet INTEGER NOT NULL DEFAULT 0');
  if (!cardColumns.includes('reminded_at')) db.exec('ALTER TABLE cards ADD COLUMN reminded_at INTEGER');
  if (!cardColumns.includes('remind_count')) db.exec('ALTER TABLE cards ADD COLUMN remind_count INTEGER NOT NULL DEFAULT 0');
  if (!cardColumns.includes('reminder')) db.exec("ALTER TABLE cards ADD COLUMN reminder TEXT NOT NULL DEFAULT ''");
  const ownerColumns = db.prepare('PRAGMA table_info(owners)').all().map((c) => c.name);
  if (!ownerColumns.includes('session_version')) db.exec('ALTER TABLE owners ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0');
  // Who made each change: 'owner', 'pin', or a team member's id.
  const eventColumns = db.prepare('PRAGMA table_info(events)').all().map((c) => c.name);
  if (!eventColumns.includes('by')) db.exec('ALTER TABLE events ADD COLUMN by TEXT');
  return db;
}

module.exports = { openDb };
