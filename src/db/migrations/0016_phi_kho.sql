-- A storage charge is a money-only slip that remembers which goods slip it bills and up to which day.
ALTER TABLE lo_hang ADD COLUMN phi_kho_lo_id TEXT NOT NULL DEFAULT '';
ALTER TABLE lo_hang ADD COLUMN phi_kho_den TEXT NOT NULL DEFAULT '';
