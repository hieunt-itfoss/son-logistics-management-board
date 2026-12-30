-- phieu_thu is rebuilt so khach_hang_id can be empty (recovering an expense has no customer).
CREATE TABLE phieu_thu_new (
  id TEXT PRIMARY KEY,
  ngay TEXT NOT NULL,
  khach_hang_id TEXT NOT NULL DEFAULT '',
  dau_muc TEXT DEFAULT '',
  kieu_qt TEXT NOT NULL DEFAULT 'trahet' CHECK(kieu_qt IN ('trahet', 'ung')),
  loai_tien TEXT NOT NULL DEFAULT 'vantai',
  lo_ids TEXT DEFAULT '[]',
  so_tien REAL NOT NULL DEFAULT 0,
  tien_te TEXT NOT NULL DEFAULT 'PLN',
  hinh_thuc TEXT NOT NULL DEFAULT 'TM' CHECK(hinh_thuc IN ('TM', 'CK')),
  ghi_chu TEXT DEFAULT '',
  nguoi_nhap TEXT DEFAULT '',
  gio TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  giam_tru REAL NOT NULL DEFAULT 0,
  phieu_chi_id TEXT NOT NULL DEFAULT ''
);

INSERT INTO phieu_thu_new (id, ngay, khach_hang_id, dau_muc, kieu_qt, loai_tien, lo_ids, so_tien, tien_te, hinh_thuc, ghi_chu, nguoi_nhap, gio, created_at)
  SELECT id, ngay, khach_hang_id, dau_muc, kieu_qt, loai_tien, lo_ids, so_tien, tien_te, hinh_thuc, ghi_chu, nguoi_nhap, gio, created_at FROM phieu_thu;

DROP TABLE phieu_thu;
ALTER TABLE phieu_thu_new RENAME TO phieu_thu;

CREATE INDEX IF NOT EXISTS idx_phieu_thu_ngay ON phieu_thu(ngay);
CREATE INDEX IF NOT EXISTS idx_phieu_thu_khach_hang ON phieu_thu(khach_hang_id);
CREATE INDEX IF NOT EXISTS idx_phieu_thu_phieu_chi ON phieu_thu(phieu_chi_id);

ALTER TABLE phieu_chi ADD COLUMN nhan_vien_id TEXT NOT NULL DEFAULT '';
ALTER TABLE phieu_chi ADD COLUMN cty_vt_id TEXT NOT NULL DEFAULT '';
