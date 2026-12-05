-- Cloudflare D1 数据库初始化脚本 (messages 表，与线上 D1 `db` 同步)
-- 完整全量结构请参见 db/schema.sql

-- 创建 messages 表
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content TEXT NOT NULL,
  title TEXT DEFAULT 'Untitled',
  type TEXT DEFAULT 'PENDING',
  is_public INTEGER DEFAULT 1,
  token TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  email TEXT,
  reply TEXT,
  reply_method TEXT DEFAULT 'web',
  status TEXT DEFAULT 'PENDING'
);

-- 创建索引以提高查询性能（使用表前缀避免跨表重名）
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status);
CREATE INDEX IF NOT EXISTS idx_messages_is_public ON messages(is_public);
CREATE INDEX IF NOT EXISTS idx_messages_token ON messages(token);
