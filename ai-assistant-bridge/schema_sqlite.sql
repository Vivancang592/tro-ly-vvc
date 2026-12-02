-- Cấu trúc bảng SQLite cho Trợ Lý Vvc (mặc định, không cần XAMPP/MySQL).
-- File này được posts.py tự chạy khi tạo database lần đầu.
-- Các bảng đều có tiền tố vvc_ nên không đụng tới bảng khác.

CREATE TABLE IF NOT EXISTS vvc_batches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  skill       TEXT,
  source_name TEXT,
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS vvc_posts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id      INTEGER REFERENCES vvc_batches(id) ON DELETE SET NULL,
  skill         TEXT,
  seq           INTEGER,
  fingerprint   TEXT NOT NULL UNIQUE,
  topic         TEXT NOT NULL,
  tone          TEXT,
  content       TEXT NOT NULL,
  outline       TEXT,
  research      TEXT,
  hashtags      TEXT,
  sources       TEXT,
  image_prompt  TEXT,
  scheduled_at  TEXT,
  status        TEXT NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft','approved','scheduled','published','failed','rejected')),
  image_status  TEXT NOT NULL DEFAULT 'none'
                CHECK (image_status IN ('none','queued','generating','done','failed')),
  image_path    TEXT,
  image_error   TEXT,
  meta_post_id  TEXT,
  meta_error    TEXT,
  created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_vvc_posts_status_time ON vvc_posts(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_vvc_posts_batch ON vvc_posts(batch_id);
CREATE INDEX IF NOT EXISTS idx_vvc_posts_image_status ON vvc_posts(image_status);

CREATE TABLE IF NOT EXISTS vvc_brand (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  name        TEXT,
  audience    TEXT,
  tone        TEXT,
  signature   TEXT,
  cta         TEXT,
  dos         TEXT,
  donts       TEXT,
  hashtags    TEXT,
  updated_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO vvc_brand (id, name, audience, tone, signature, cta, dos, donts, hashtags)
VALUES (1, '', '', '', '', '', '', '', '');

CREATE TABLE IF NOT EXISTS vvc_lead_profile (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  industry     TEXT,
  company_size TEXT,
  location     TEXT,
  problems     TEXT,
  signals      TEXT,
  exclusions   TEXT,
  offer        TEXT,
  tone         TEXT,
  updated_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO vvc_lead_profile (id) VALUES (1);

CREATE TABLE IF NOT EXISTS vvc_lead_batches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  source_name TEXT,
  count       INTEGER DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS vvc_leads (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id       INTEGER REFERENCES vvc_lead_batches(id) ON DELETE SET NULL,
  name           TEXT NOT NULL,
  company        TEXT,
  website        TEXT,
  domain         TEXT,
  source_url     TEXT,
  source_name    TEXT,
  public_contact TEXT,
  city           TEXT,
  industry       TEXT,
  signals        TEXT,
  score          INTEGER NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
  score_reason   TEXT,
  status         TEXT NOT NULL DEFAULT 'new'
                 CHECK (status IN ('new','qualified','contacted','replied','won','lost','unsubscribed')),
  outreach       TEXT,
  follow_up_at   TEXT,
  notes          TEXT,
  dedupe_key     TEXT NOT NULL UNIQUE,
  created_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_vvc_leads_status_score ON vvc_leads(status, score);
CREATE INDEX IF NOT EXISTS idx_vvc_leads_follow_up ON vvc_leads(follow_up_at);

-- SQLite không có ON UPDATE CURRENT_TIMESTAMP; trigger cập nhật updated_at.
CREATE TRIGGER IF NOT EXISTS trg_vvc_posts_updated
AFTER UPDATE ON vvc_posts
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE vvc_posts SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS trg_vvc_leads_updated
AFTER UPDATE ON vvc_leads
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE vvc_leads SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;



