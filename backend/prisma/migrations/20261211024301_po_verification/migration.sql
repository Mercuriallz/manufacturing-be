-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "legal_verified_at" TIMESTAMPTZ,
ADD COLUMN     "legal_verified_by" BIGINT,
ADD COLUMN     "ops_verified_at" TIMESTAMPTZ,
ADD COLUMN     "ops_verified_by" BIGINT;

-- CreateIndex
CREATE INDEX "purchase_orders_legal_verified_by_idx" ON "purchase_orders"("legal_verified_by");

-- CreateIndex
CREATE INDEX "purchase_orders_ops_verified_by_idx" ON "purchase_orders"("ops_verified_by");

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_legal_verified_by_fkey" FOREIGN KEY ("legal_verified_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_ops_verified_by_fkey" FOREIGN KEY ("ops_verified_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- State diagram PO (Desain §Purchase Order) memuat "Dalam Pembatalan"; CHECK awal belum mencakupnya.
ALTER TABLE "purchase_orders" DROP CONSTRAINT "ck_purchase_orders_status";
ALTER TABLE "purchase_orders" ADD CONSTRAINT "ck_purchase_orders_status"
  CHECK ("status" IN ('draft', 'verifikasi', 'menunggu_approval', 'menunggu_ttd_klien', 'aktif', 'dalam_pembatalan', 'selesai', 'batal'));

-- Angka PO yang masuk akal dijaga di DB juga (nilai default-nya konfigurasi, lihat system_settings po.*)
ALTER TABLE "purchase_orders" ADD CONSTRAINT "ck_purchase_orders_pct"
  CHECK (("deposit_pct" IS NULL OR ("deposit_pct" >= 0 AND "deposit_pct" <= 100))
     AND ("dp_pct" IS NULL OR ("dp_pct" >= 0 AND "dp_pct" <= 100)));
ALTER TABLE "purchase_orders" ADD CONSTRAINT "ck_purchase_orders_total" CHECK ("total_value" >= 0);
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "ck_po_items_qty" CHECK ("qty_ordered" > 0);
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "ck_po_items_tolerance" CHECK ("tolerance_pct" >= 0 AND "tolerance_pct" <= 100);
-- Satu tahap per nomor pada satu PO Induk
CREATE UNIQUE INDEX "uq_production_stage_no" ON "production_stages" ("master_po_id", "stage_no") WHERE "deleted_at" IS NULL;
