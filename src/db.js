const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_DIR = process.env.DB_DIR || path.join(__dirname, '..', 'data');
if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

const db = new Database(path.join(DB_DIR, 'profiles.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    avatar TEXT NOT NULL,
    avatar_type TEXT NOT NULL DEFAULT 'emoji',
    pin TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS watchlist (
    profile_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    type TEXT NOT NULL,
    name TEXT,
    poster TEXT,
    added_at INTEGER DEFAULT (strftime('%s','now')),
    PRIMARY KEY (profile_id, item_id)
  );

  CREATE TABLE IF NOT EXISTS watch_history (
    profile_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    type TEXT NOT NULL,
    name TEXT,
    poster TEXT,
    video_id TEXT,
    progress REAL DEFAULT 0,
    duration REAL DEFAULT 0,
    watched_at INTEGER DEFAULT (strftime('%s','now')),
    PRIMARY KEY (profile_id, item_id)
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    active_profile_id TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    FOREIGN KEY (active_profile_id) REFERENCES profiles(id)
  );
`);

module.exports = db;
