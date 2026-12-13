-- AlterTable
ALTER TABLE "packaging_items" ADD COLUMN     "image_doc_id" BIGINT;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "packaging_item_id" BIGINT;

-- CreateIndex
CREATE INDEX "packaging_items_image_doc_id_idx" ON "packaging_items"("image_doc_id");

-- CreateIndex
CREATE INDEX "products_packaging_item_id_idx" ON "products"("packaging_item_id");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_packaging_item_id_fkey" FOREIGN KEY ("packaging_item_id") REFERENCES "packaging_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packaging_items" ADD CONSTRAINT "packaging_items_image_doc_id_fkey" FOREIGN KEY ("image_doc_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Kesiapan Kemasan: prasyarat otomatis "kemasan produk sudah dipilih dan gambarnya tersedia".
-- Berlaku untuk catatan kesiapan yang dibuat setelah migrasi ini (catatan lama tidak berubah).
INSERT INTO "checklist_template_items" ("template_id", "sort_no", "code", "label", "auto_event", "evidence_required", "is_required")
SELECT t."id",
       COALESCE((SELECT MAX(i."sort_no") FROM "checklist_template_items" i WHERE i."template_id" = t."id"), 0) + 1,
       'packaging_selected',
       'Kemasan produk telah dipilih dan gambarnya tersedia',
       'product.packaging_selected',
       false,
       true
FROM "checklist_templates" t
WHERE t."code" = 'PRODUKSI_STANDAR'
  AND NOT EXISTS (
    SELECT 1 FROM "checklist_template_items" x WHERE x."template_id" = t."id" AND x."code" = 'packaging_selected'
  );
