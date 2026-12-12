-- Komplain (FR-CP-01): uraian keluhan wajib dan tanggal penyelesaian (RP-09 butuh waktu penyelesaian).
-- Tabel belum berisi data pada saat migrasi ini dibuat (modul komplain baru).
ALTER TABLE "complaints" ADD COLUMN "description" TEXT NOT NULL;
ALTER TABLE "complaints" ADD COLUMN "resolved_date" DATE;
