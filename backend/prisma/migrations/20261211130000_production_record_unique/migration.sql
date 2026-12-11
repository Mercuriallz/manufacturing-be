-- Satu catatan produksi per item PO (FR-OP-01): checklist kesiapan melekat pada item, bukan PO.
CREATE UNIQUE INDEX "uq_production_records_po_item" ON "production_records" ("po_item_id") WHERE "deleted_at" IS NULL;
