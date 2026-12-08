-- Periodic Table Adventure - lược đồ PostgreSQL.
-- Tệp này an toàn khi chạy nhiều lần (IF NOT EXISTS). Máy chủ tự chạy khi khởi động;
-- cũng có thể chạy tay:  psql "$DATABASE_URL" -f db/schema.sql

CREATE TABLE IF NOT EXISTS questions (
  id          BIGSERIAL PRIMARY KEY,
  game_code   TEXT        NOT NULL CHECK (game_code ~ '^G[0-9]{1,2}$'),
  lesson      SMALLINT    NOT NULL CHECK (lesson BETWEEN 1 AND 99),
  level       TEXT        NOT NULL CHECK (level IN ('Nhận biết', 'Thông hiểu', 'Vận dụng')),
  content     TEXT        NOT NULL CHECK (length(content) BETWEEN 1 AND 1000),
  option_a    TEXT        NOT NULL CHECK (length(option_a) BETWEEN 1 AND 500),
  option_b    TEXT        NOT NULL CHECK (length(option_b) BETWEEN 1 AND 500),
  option_c    TEXT        NOT NULL CHECK (length(option_c) BETWEEN 1 AND 500),
  option_d    TEXT        NOT NULL CHECK (length(option_d) BETWEEN 1 AND 500),
  correct     CHAR(1)     NOT NULL CHECK (correct IN ('A', 'B', 'C', 'D')),
  explanation TEXT        NOT NULL CHECK (length(explanation) BETWEEN 1 AND 2000),
  position    INTEGER     NOT NULL DEFAULT 0,        -- giữ thứ tự nhập trong từng trò chơi
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS questions_game_pos_idx ON questions (game_code, position, id);

-- Phòng chơi: toàn bộ trạng thái (người chơi, điểm, câu đang mở...) lưu dạng JSONB
-- để máy chủ khởi động lại vẫn khôi phục được phòng đang chơi.
CREATE TABLE IF NOT EXISTS rooms (
  code        TEXT        PRIMARY KEY CHECK (code ~ '^[0-9]{6}$'),
  snapshot    JSONB       NOT NULL,
  state       TEXT        NOT NULL CHECK (state IN ('lobby', 'open', 'closed', 'finished')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rooms_updated_idx ON rooms (updated_at);
