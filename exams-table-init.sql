-- Cloudflare D1 数据库初始化脚本 (exams 表，与线上 D1 `db` 同步)
-- 完整全量结构请参见 db/schema.sql

-- 创建 exams 表（用于 DPMBG 和其他群组的申请）
CREATE TABLE IF NOT EXISTS exams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT,
  answers TEXT NOT NULL,
  status TEXT DEFAULT 'pending',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  group_id TEXT,
  social_id TEXT
);

-- 创建索引以提高查询性能（使用表前缀避免跨表重名）
CREATE INDEX IF NOT EXISTS idx_exams_created_at ON exams(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_exams_status ON exams(status);
