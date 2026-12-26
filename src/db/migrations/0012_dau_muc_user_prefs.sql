-- Managed đầu mục list (slips keep referencing the name) and per-user UI preferences.
CREATE TABLE IF NOT EXISTS dau_muc (
  id TEXT PRIMARY KEY,
  ten TEXT NOT NULL UNIQUE,
  loai TEXT NOT NULL DEFAULT 'ca_hai' CHECK(loai IN ('thu', 'chi', 'ca_hai')),
  nhom_id TEXT NOT NULL DEFAULT '',
  tu_khoa TEXT NOT NULL DEFAULT '',
  ngoai_ln INTEGER NOT NULL DEFAULT 0,
  an INTEGER NOT NULL DEFAULT 0,
  thu_tu INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO dau_muc (id, ten, loai, nhom_id, tu_khoa, ngoai_ln, thu_tu) VALUES
  ('DM-phap',     'Vận tải Pháp',  'ca_hai', 'phap',  'phap, paris, lyon', 0, 10),
  ('DM-y',        'Vận tải Ý',     'ca_hai', 'y',     'prato, roma, italy', 0, 20),
  ('DM-tiep',     'Vận tải Tiệp',  'ca_hai', 'tiep',  'tiep, praha', 0, 30),
  ('DM-balan',    'Vận tải Balan', 'ca_hai', 'balan', 'balan, lodz', 0, 40),
  ('DM-khac',     'Vận tải khác',  'ca_hai', 'khac',  '', 0, 50),
  ('DM-vanphong', 'Văn phòng',     'ca_hai', '',      'van phong, giay in, dien nuoc', 0, 60),
  ('DM-chingoai', 'Chi ngoài',     'chi',    '',      'chi ngoai', 0, 70),
  ('DM-banhang',  'Bán hàng',      'ca_hai', '',      'ban hang', 0, 80),
  ('DM-luong',    'Lương',         'chi',    '',      'luong, ung luong', 0, 90),
  ('DM-tienhang', 'Tiền hàng',     'ca_hai', '',      'tien hang', 0, 100),
  ('DM-doitien',  'Đổi tiền',      'ca_hai', '',      'doi tien', 1, 110),
  ('DM-phikho',   'Phí lưu kho',   'thu',    '',      'luu kho', 0, 105);

INSERT OR IGNORE INTO dau_muc (id, ten, nhom_id)
  SELECT 'DM-' || id, ten, id FROM dau_muc_nhom
  WHERE id NOT IN (SELECT nhom_id FROM dau_muc WHERE nhom_id <> '');

CREATE TABLE IF NOT EXISTS user_prefs (
  user_id TEXT NOT NULL,
  khoa TEXT NOT NULL,
  gia_tri TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, khoa)
);
