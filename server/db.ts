import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Each entry runs once, in order. Never edit a released entry: add a new one. */
const MIGRATIONS = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('superadmin', 'admin', 'employee')),
    password_hash TEXT NOT NULL,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    last_login_at INTEGER
  ) STRICT;
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE login_attempts (
    id INTEGER PRIMARY KEY,
    ip TEXT NOT NULL,
    username TEXT NOT NULL,
    at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX login_attempts_ip ON login_attempts(ip, at);
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    user_id INTEGER,
    user_name TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT ''
  ) STRICT;
  `,
  `
  CREATE TABLE conversations (
    id INTEGER PRIMARY KEY,
    channel TEXT NOT NULL CHECK (channel IN ('facebook', 'test')),
    customer_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    last_message_at INTEGER NOT NULL DEFAULT 0,
    last_customer_at INTEGER NOT NULL DEFAULT 0,
    pending INTEGER NOT NULL DEFAULT 0,
    paused_until INTEGER NOT NULL DEFAULT 0,
    needs_human INTEGER NOT NULL DEFAULT 0,
    needs_human_reason TEXT NOT NULL DEFAULT '',
    UNIQUE (channel, customer_id)
  ) STRICT;
  CREATE INDEX conversations_recent ON conversations(last_message_at);
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    mid TEXT UNIQUE,
    sender TEXT NOT NULL CHECK (sender IN ('customer', 'ai', 'human')),
    kind TEXT NOT NULL CHECK (kind IN ('text', 'audio', 'image', 'other')),
    text TEXT NOT NULL,
    media_url TEXT,
    media_text TEXT,
    at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sending', 'sent', 'failed', 'unknown')),
    note TEXT NOT NULL DEFAULT ''
  ) STRICT;
  CREATE INDEX messages_chat ON messages(conversation_id, at);
  CREATE TABLE complaints (
    id INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    summary TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    resolved_by INTEGER REFERENCES users(id)
  ) STRICT;
  CREATE UNIQUE INDEX complaints_open ON complaints(conversation_id) WHERE resolved_at IS NULL;
  CREATE TABLE ai_usage (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
    model TEXT NOT NULL,
    cost_usd REAL NOT NULL
  ) STRICT;
  CREATE INDEX ai_usage_at ON ai_usage(at);
  `,
  // The inbox: who on the team wrote a message, and when the team last read each chat.
  `
  ALTER TABLE messages ADD COLUMN user_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE conversations ADD COLUMN read_at INTEGER NOT NULL DEFAULT 0;
  UPDATE conversations SET read_at = last_message_at;
  `,
  // The lead sheet: customers who want to buy, found by the AI in a chat or added by the team.
  `
  CREATE TABLE leads (
    id INTEGER PRIMARY KEY,
    conversation_id INTEGER UNIQUE REFERENCES conversations(id) ON DELETE SET NULL,
    name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    need TEXT NOT NULL DEFAULT '',
    budget TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'talking', 'quoted', 'won', 'lost')),
    note TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL CHECK (source IN ('ai', 'team')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL DEFAULT ''
  ) STRICT;
  CREATE INDEX leads_recent ON leads(updated_at);
  `,
  // Who on the team answered each lead.
  `
  ALTER TABLE leads ADD COLUMN staff TEXT NOT NULL DEFAULT '';
  UPDATE leads SET staff = coalesce((
    SELECT group_concat(user_name, ', ') FROM (SELECT DISTINCT user_name FROM messages
      WHERE conversation_id = leads.conversation_id AND sender = 'human' AND user_name <> '' ORDER BY id)
  ), '');
  `,
  // Each change of a lead's status, for the report: when it became an order, and who did it.
  `
  CREATE TABLE lead_events (
    id INTEGER PRIMARY KEY,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    status TEXT NOT NULL,
    by TEXT NOT NULL DEFAULT ''
  ) STRICT;
  CREATE INDEX lead_events_at ON lead_events(at);
  INSERT INTO lead_events (lead_id, at, status, by) SELECT id, created_at, 'new', updated_by FROM leads;
  INSERT INTO lead_events (lead_id, at, status, by) SELECT id, updated_at, status, updated_by FROM leads WHERE status <> 'new';
  `,
  // More channels. A chat also keeps the customer's number or username, and where they came from (an ad, a page, a video).
  // SQLite cannot change a CHECK, so the table is copied; this runs with foreign keys off, so no message is lost.
  `
  CREATE TABLE conversations_new (
    id INTEGER PRIMARY KEY,
    channel TEXT NOT NULL CHECK (channel IN ('facebook', 'instagram', 'whatsapp', 'website', 'youtube', 'test')),
    customer_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    contact TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    last_message_at INTEGER NOT NULL DEFAULT 0,
    last_customer_at INTEGER NOT NULL DEFAULT 0,
    pending INTEGER NOT NULL DEFAULT 0,
    paused_until INTEGER NOT NULL DEFAULT 0,
    needs_human INTEGER NOT NULL DEFAULT 0,
    needs_human_reason TEXT NOT NULL DEFAULT '',
    read_at INTEGER NOT NULL DEFAULT 0,
    UNIQUE (channel, customer_id)
  ) STRICT;
  INSERT INTO conversations_new (id, channel, customer_id, name, created_at, last_message_at, last_customer_at, pending, paused_until, needs_human, needs_human_reason, read_at)
    SELECT id, channel, customer_id, name, created_at, last_message_at, last_customer_at, pending, paused_until, needs_human, needs_human_reason, read_at FROM conversations;
  DROP TABLE conversations;
  ALTER TABLE conversations_new RENAME TO conversations;
  CREATE INDEX conversations_recent ON conversations(last_message_at);
  ALTER TABLE leads ADD COLUMN channel TEXT NOT NULL DEFAULT 'manual';
  UPDATE leads SET channel = coalesce((SELECT channel FROM conversations WHERE id = leads.conversation_id), 'manual');
  `,
  // What each AI answer cost. Older answers get the cost that was noted in the moment before they were saved.
  `
  ALTER TABLE messages ADD COLUMN cost_usd REAL;
  UPDATE messages SET cost_usd = (SELECT u.cost_usd FROM ai_usage u WHERE u.conversation_id = messages.conversation_id
      AND u.model <> 'demo' AND u.at BETWEEN messages.at - 1000 AND messages.at ORDER BY u.id DESC LIMIT 1)
    WHERE sender = 'ai' AND NOT EXISTS (SELECT 1 FROM messages e WHERE e.conversation_id = messages.conversation_id
      AND e.sender = 'ai' AND e.id < messages.id AND e.at >= messages.at - 1000);
  `,
  // Posts to the Facebook Page, Instagram and YouTube, with the numbers each one got.
  `
  CREATE TABLE media (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, name TEXT NOT NULL,
    created_at INTEGER NOT NULL, removed INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE posts (
    id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, user_name TEXT NOT NULL, text TEXT NOT NULL, link TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '', media_id TEXT REFERENCES media(id), privacy TEXT NOT NULL DEFAULT 'public',
    publish_at INTEGER NOT NULL, status TEXT NOT NULL, base_url TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX posts_due ON posts (status, publish_at);
  CREATE TABLE post_targets (
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, channel TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'waiting',
    remote_id TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', published_at INTEGER,
    views INTEGER, likes INTEGER, comments INTEGER, shares INTEGER, stats_at INTEGER,
    PRIMARY KEY (post_id, channel)
  );
  `,
];

export type Db = DatabaseSync;

export function openDb(dataDir: string): Db {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'app.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  // Foreign keys are off while the tables change, so copying a table never deletes the rows that point to it.
  db.exec('PRAGMA foreign_keys = OFF');
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[v]);
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error(`migration ${v + 1} broke a link between tables`);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}

/** `fn` must be synchronous: an await inside would let other requests join the transaction. */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
