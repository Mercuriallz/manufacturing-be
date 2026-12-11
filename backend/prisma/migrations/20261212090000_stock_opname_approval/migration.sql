-- Stock opname (FR-IN-06): penyesuaian selisih butuh persetujuan; tautan ke approval_requests.
ALTER TABLE "stock_opname" ADD COLUMN "approval_request_id" BIGINT;
ALTER TABLE "stock_opname" ADD CONSTRAINT "stock_opname_approval_request_id_fkey" FOREIGN KEY ("approval_request_id") REFERENCES "approval_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "stock_opname_approval_request_id_idx" ON "stock_opname"("approval_request_id");
-- Satu lot hanya sekali per opname; satu opname draft/dihitung per lokasi dicek di service.
CREATE UNIQUE INDEX "uq_stock_opname_lines_lot" ON "stock_opname_lines" ("stock_opname_id", "inventory_batch_id") WHERE "deleted_at" IS NULL;
