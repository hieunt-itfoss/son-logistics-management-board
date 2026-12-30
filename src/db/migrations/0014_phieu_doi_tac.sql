-- lo_hang is rebuilt so hang_id can be empty (money-only slips have no goods).
CREATE TABLE lo_hang_new (
  id TEXT PRIMARY KEY,
  chuyen_xe_id TEXT NOT NULL DEFAULT '',
  khach_hang_id TEXT NOT NULL REFERENCES khach_hang(id),
  hang_id TEXT NOT NULL DEFAULT '',
  so_kien INTEGER NOT NULL,
  da_tra_hang INTEGER NOT NULL DEFAULT 0,
  ly_do_thieu TEXT DEFAULT '',
  don_gia REAL NOT NULL DEFAULT 0,
  tien_te TEXT NOT NULL DEFAULT 'PLN',
  thanh_tien REAL NOT NULL DEFAULT 0,
  so_tien_hang REAL NOT NULL DEFAULT 0,
  giam_gia REAL NOT NULL DEFAULT 0,
  nguoi_tao TEXT DEFAULT '',
  nguoi_thu TEXT DEFAULT '',
  tien_te_th TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  da_tt_ngoai_so INTEGER DEFAULT 0,
  loai_phieu TEXT NOT NULL DEFAULT 'hang' CHECK(loai_phieu IN ('hang', 'tien')),
  ngay TEXT NOT NULL DEFAULT '',
  dau_muc TEXT NOT NULL DEFAULT '',
  gia_goc REAL NOT NULL DEFAULT 0,
  tien_te_goc TEXT NOT NULL DEFAULT 'PLN',
  doi_tac_vt_id TEXT NOT NULL DEFAULT ''
);

INSERT INTO lo_hang_new (id, chuyen_xe_id, khach_hang_id, hang_id, so_kien, da_tra_hang, ly_do_thieu, don_gia, tien_te, thanh_tien, so_tien_hang, giam_gia, nguoi_tao, nguoi_thu, tien_te_th, created_at, updated_at, da_tt_ngoai_so)
  SELECT id, chuyen_xe_id, khach_hang_id, hang_id, so_kien, da_tra_hang, ly_do_thieu, don_gia, tien_te, thanh_tien, so_tien_hang, giam_gia, nguoi_tao, nguoi_thu, tien_te_th, created_at, updated_at, da_tt_ngoai_so FROM lo_hang;

DROP TABLE lo_hang;
ALTER TABLE lo_hang_new RENAME TO lo_hang;

CREATE INDEX IF NOT EXISTS idx_lo_hang_chuyen_xe ON lo_hang(chuyen_xe_id);
CREATE INDEX IF NOT EXISTS idx_lo_hang_khach_hang ON lo_hang(khach_hang_id);
CREATE INDEX IF NOT EXISTS idx_lo_hang_hang ON lo_hang(hang_id);
CREATE INDEX IF NOT EXISTS idx_lo_hang_da_tra ON lo_hang(da_tra_hang);

-- Rows without parcels and without a real trip are money-only slips.
UPDATE lo_hang SET
  loai_phieu = 'tien',
  ngay = COALESCE((SELECT ngay_di FROM chuyen_xe WHERE chuyen_xe.id = lo_hang.chuyen_xe_id), date(created_at)),
  dau_muc = COALESCE((SELECT m.ten FROM chuyen_xe cx JOIN tuyen t ON t.id = cx.tuyen_id JOIN dau_muc m ON m.nhom_id = t.dau_muc_group WHERE cx.id = lo_hang.chuyen_xe_id), ''),
  chuyen_xe_id = ''
WHERE so_kien = 0 AND (chuyen_xe_id = '' OR chuyen_xe_id LIKE '%-NT');

ALTER TABLE chuyen_xe ADD COLUMN cty_vt_id TEXT NOT NULL DEFAULT '';
UPDATE chuyen_xe SET cty_vt_id = COALESCE((SELECT cty_vt_id FROM xe WHERE xe.id = chuyen_xe.xe_id), '');

ALTER TABLE khach_hang ADD COLUMN bang_gia_ds TEXT NOT NULL DEFAULT '';
