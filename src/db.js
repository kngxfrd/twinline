import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function openDb(file = process.env.DB_PATH || './data/twinline.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS profiles (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      token        TEXT NOT NULL UNIQUE,
      created_at   TEXT NOT NULL DEFAULT (datetime('now')),
      card         TEXT NOT NULL,      -- traits printed on their Audio Twin card
      me           TEXT NOT NULL,      -- traits they gave about themselves
      artists      TEXT NOT NULL DEFAULT '[]',
      socials      TEXT NOT NULL DEFAULT '{}',
      card_hash    TEXT UNIQUE,
      twin_id      INTEGER REFERENCES profiles(id) ON DELETE SET NULL,
      twin_hits    TEXT,
      twin_mutual  INTEGER NOT NULL DEFAULT 0,
      twin_score   REAL,
      linked_at    TEXT
    );
    CREATE INDEX IF NOT EXISTS profiles_twin ON profiles(twin_id);
    CREATE TABLE IF NOT EXISTS skips (
      profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      skipped_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      PRIMARY KEY (profile_id, skipped_id)
    );
  `);
  return db;
}

export function hydrate(row) {
  if (!row) return null;
  return {
    id: row.id,
    token: row.token,
    createdAt: row.created_at,
    card: JSON.parse(row.card),
    me: JSON.parse(row.me),
    artists: JSON.parse(row.artists),
    socials: JSON.parse(row.socials),
    twinId: row.twin_id,
    twinHits: row.twin_hits ? JSON.parse(row.twin_hits) : [],
    twinMutual: !!row.twin_mutual,
    twinScore: row.twin_score,
    linkedAt: row.linked_at,
    takenCount: row.taken_count ?? 0,
  };
}
