-- Persediaan (F4-c): saldo tidak boleh negatif, teralokasi tidak boleh melebihi fisik (BR-17),
-- kemasan khusus wajib punya klien + produk (FR-IN-01), dan satu nomor lot supplier per item.
ALTER TABLE "inventory_batches" ADD CONSTRAINT "ck_inventory_batches_qty" CHECK ("qty_on_hand" >= 0 AND "qty_allocated" >= 0 AND "qty_allocated" <= "qty_on_hand");
ALTER TABLE "packaging_items" ADD CONSTRAINT "ck_packaging_items_client_specific" CHECK ("is_client_specific" = false OR ("client_id" IS NOT NULL AND "product_id" IS NOT NULL));
CREATE UNIQUE INDEX "uq_inventory_batches_supplier_lot" ON "inventory_batches" ("item_type", "item_id", "supplier_lot_no") WHERE "supplier_lot_no" IS NOT NULL AND "deleted_at" IS NULL;
