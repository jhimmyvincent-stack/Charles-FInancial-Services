import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export function openDb(dataDir) {
  mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'portal.db'));
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('admin','client')),
      name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, pass_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
      csrf TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS engagements (
      id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES users(id),
      title TEXT NOT NULL, stage INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES users(id),
      uploaded_by INTEGER NOT NULL REFERENCES users(id), category TEXT NOT NULL,
      name TEXT NOT NULL, stored TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS requests (
      id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES users(id),
      label TEXT NOT NULL, received INTEGER NOT NULL DEFAULT 0, document_id INTEGER REFERENCES documents(id));
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES users(id),
      sender_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL,
      created_at TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS intakes (
      client_id INTEGER NOT NULL REFERENCES users(id), tax_year INTEGER NOT NULL,
      data TEXT NOT NULL, submitted INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
      PRIMARY KEY (client_id, tax_year));
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY, user_id INTEGER, action TEXT NOT NULL, detail TEXT, created_at TEXT NOT NULL);
  `);
  return db;
}

export const now = () => new Date().toISOString();

export function audit(db, userId, action, detail = '') {
  db.prepare('INSERT INTO audit (user_id, action, detail, created_at) VALUES (?,?,?,?)').run(userId, action, detail, now());
}
