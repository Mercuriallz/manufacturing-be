-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "frozen" BOOLEAN NOT NULL DEFAULT false;

-- BRD §34 / BE spec §6.1: PO Aktif → Dalam Pembatalan → Batal (flag `frozen` memblokir pembuatan PO Parsial/tahap baru, BR-14).
ALTER TABLE "purchase_orders" DROP CONSTRAINT "ck_purchase_orders_status";
ALTER TABLE "purchase_orders" ADD CONSTRAINT "ck_purchase_orders_status" CHECK ("status" IS NULL OR "status" IN ('draft', 'verifikasi', 'menunggu_approval', 'menunggu_ttd_klien', 'aktif', 'dalam_pembatalan', 'selesai', 'batal'));

-- BRD §15 & §34: Deposit tidak pernah langsung jadi hak Perusahaan; harus lewat pemeriksaan Legal + persetujuan Direktur.
ALTER TABLE "deposits" DROP CONSTRAINT "ck_deposits_status";
ALTER TABLE "deposits" ADD CONSTRAINT "ck_deposits_status" CHECK ("status" IS NULL OR "status" IN ('ditagih', 'diterima', 'ditahan', 'dalam_pemeriksaan', 'siap_kembali', 'dikembalikan', 'hak_perusahaan', 'penyelesaian_lain'));
