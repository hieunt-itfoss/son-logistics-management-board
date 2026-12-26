-- Source images of imported slips and remembered customer/supplier nicknames.
CREATE TABLE IF NOT EXISTS anh_goc (
  id TEXT PRIMARY KEY,
  ten_file TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL DEFAULT 'image/jpeg',
  du_lieu TEXT NOT NULL,
  nguoi_tao TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ten_goi_tat (
  alias TEXT NOT NULL,
  loai TEXT NOT NULL CHECK(loai IN ('kh', 'hang')),
  ref_id TEXT NOT NULL,
  PRIMARY KEY (alias, loai)
);

ALTER TABLE lo_hang ADD COLUMN anh_goc_id TEXT NOT NULL DEFAULT '';
ALTER TABLE phieu_thu ADD COLUMN anh_goc_id TEXT NOT NULL DEFAULT '';
ALTER TABLE phieu_chi ADD COLUMN anh_goc_id TEXT NOT NULL DEFAULT '';
