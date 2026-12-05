-- Canonical Cloudflare D1 schema for database `db` (e3dfa794-4fcd-4b15-9222-c53b74af6f47)

-- 1. 新成员计数表
CREATE TABLE IF NOT EXISTS site_counters (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    new_member_count INTEGER DEFAULT 0
);

-- 初始化计数器默认值
INSERT OR IGNORE INTO site_counters (id, new_member_count) VALUES (1, 0);

-- 2. 考试历史记录表
CREATE TABLE IF NOT EXISTS exam_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_uuid TEXT NOT NULL,
    qqid INTEGER NOT NULL,
    exam_times INTEGER NOT NULL,
    exam_result INTEGER NOT NULL,
    achtung_notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    answers TEXT, -- 存储整套试卷的 JSON 答卷
    email TEXT,
    is_noted INTEGER DEFAULT 0,
    case_status TEXT DEFAULT 'PENDING',
    is_sentemail INTEGER DEFAULT 0,
    decision_reason TEXT,
    reviewed_at TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_exam_records_qqid ON exam_records(qqid);
CREATE INDEX IF NOT EXISTS idx_exam_records_user_uuid ON exam_records(user_uuid);
CREATE INDEX IF NOT EXISTS idx_exam_records_created_at ON exam_records(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_exam_records_case_status ON exam_records(case_status);

-- 3. 入群申请考试表
CREATE TABLE IF NOT EXISTS exams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT,
    answers TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    group_id TEXT,
    social_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_exams_created_at ON exams(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_exams_status ON exams(status);

-- 4. 留言板表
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

CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status);
CREATE INDEX IF NOT EXISTS idx_messages_is_public ON messages(is_public);
CREATE INDEX IF NOT EXISTS idx_messages_token ON messages(token);
