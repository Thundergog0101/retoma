const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  // Accent and case insensitive search (SQLite's LIKE only folds ASCII).
  db.function('norm', { deterministic: true }, (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase());
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      pass TEXT NOT NULL,
      company TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      paid_until TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS quotes (
      id INTEGER PRIMARY KEY,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      version INTEGER NOT NULL DEFAULT 1,
      client TEXT NOT NULL,
      client_phone TEXT NOT NULL,
      title TEXT NOT NULL,
      items TEXT NOT NULL,
      discount INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      valid_until TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','aprovado','recusado')),
      sent_at TEXT,
      contacts INTEGER NOT NULL DEFAULT 0,
      next_contact TEXT,
      last_contact_day TEXT,
      first_view TEXT,
      last_view TEXT,
      views INTEGER NOT NULL DEFAULT 0,
      decided_at TEXT,
      decided_by TEXT,
      reason TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS quotes_account ON quotes(account_id, status, next_contact);
  `);
  return db;
}

module.exports = { openDb };
