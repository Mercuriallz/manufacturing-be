-- Constraint wajib BE spec §4.2 + CHECK untuk kolom status/enum (spec §4.1).

-- BR-06: PO Parsial wajib punya PO Induk
ALTER TABLE "purchase_orders"
  ADD CONSTRAINT "po_partial_requires_parent"
  CHECK ("po_type" <> 'parsial' OR "parent_po_id" IS NOT NULL);

-- Nomor Batch unik (abaikan yang soft-deleted)
CREATE UNIQUE INDEX "uq_batch_no" ON "production_batches" ("batch_no") WHERE "deleted_at" IS NULL;

-- BPOM selalu per produk (juga NOT NULL di schema.prisma; dijaga ulang di sini sesuai spec)
ALTER TABLE "bpom_notifications" ALTER COLUMN "product_id" SET NOT NULL;

-- Satu notifikasi per (deadline, offset, user) → idempotensi scheduler
CREATE UNIQUE INDEX "uq_notif_once" ON "notifications" ("deadline_id", "offset_days", "user_id")
  WHERE "deadline_id" IS NOT NULL;

-- Activity log & inventory transactions append-only (BR-17, BR-18).
-- Role aplikasi dibuat bila belum ada. Catatan: REVOKE hanya efektif bila API tidak
-- terkoneksi sebagai owner tabel / superuser; pakai app_user di staging & produksi.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user NOLOGIN;
  END IF;
END
$$;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
REVOKE UPDATE, DELETE ON "activity_logs" FROM app_user;
REVOKE UPDATE, DELETE ON "inventory_transactions" FROM app_user;

-- CHECK constraint untuk kolom status/enum (disimpan sebagai text, lihat BE spec §4.1).

ALTER TABLE "clients" ADD CONSTRAINT "ck_clients_entity_type" CHECK ("entity_type" IS NULL OR "entity_type" IN ('badan_usaha', 'perorangan'));
ALTER TABLE "clients" ADD CONSTRAINT "ck_clients_relationship_status" CHECK ("relationship_status" IS NULL OR "relationship_status" IN ('lead', 'aktif', 'nonaktif', 'diakhiri'));
ALTER TABLE "products" ADD CONSTRAINT "ck_products_sample_status" CHECK ("sample_status" IS NULL OR "sample_status" IN ('belum', 'pengembangan', 'siap', 'menunggu', 'revisi', 'disetujui', 'batal'));
ALTER TABLE "sample_iterations" ADD CONSTRAINT "ck_sample_iterations_result" CHECK ("result" IS NULL OR "result" IN ('menunggu', 'revisi', 'disetujui', 'ditolak'));
ALTER TABLE "packaging_designs" ADD CONSTRAINT "ck_packaging_designs_status" CHECK ("status" IS NULL OR "status" IN ('draft', 'dikirim', 'revisi', 'disetujui'));
ALTER TABLE "bpom_notifications" ADD CONSTRAINT "ck_bpom_notifications_status" CHECK ("status" IS NULL OR "status" IN ('persiapan', 'siap', 'diajukan', 'perbaikan', 'menunggu_dok', 'terbit', 'tidak_lanjut', 'khusus'));
ALTER TABLE "projects" ADD CONSTRAINT "ck_projects_intake_status" CHECK ("intake_status" IS NULL OR "intake_status" IN ('lead_baru', 'pemeriksaan', 'menunggu_dok', 'siap', 'tidak_lanjut'));
ALTER TABLE "projects" ADD CONSTRAINT "ck_projects_status" CHECK ("status" IS NULL OR "status" IN ('aktif', 'produksi', 'menunggu_selesai', 'selesai', 'monitoring', 'khusus', 'diakhiri'));
ALTER TABLE "agreements" ADD CONSTRAINT "ck_agreements_sign_status" CHECK ("sign_status" IS NULL OR "sign_status" IN ('draft', 'review', 'menunggu_ttd', 'ditandatangani'));
ALTER TABLE "agreement_clauses" ADD CONSTRAINT "ck_agreement_clauses_unit_override" CHECK ("unit_override" IS NULL OR "unit_override" IN ('HK', 'HKal', 'bulan'));
ALTER TABLE "product_boms" ADD CONSTRAINT "ck_product_boms_item_type" CHECK ("item_type" IS NULL OR "item_type" IN ('raw_material', 'packaging'));
ALTER TABLE "purchase_orders" ADD CONSTRAINT "ck_purchase_orders_po_type" CHECK ("po_type" IS NULL OR "po_type" IN ('sekaligus', 'induk', 'parsial', 'bpom', 'desain', 'tambahan'));
ALTER TABLE "purchase_orders" ADD CONSTRAINT "ck_purchase_orders_status" CHECK ("status" IS NULL OR "status" IN ('draft', 'verifikasi', 'menunggu_approval', 'menunggu_ttd_klien', 'aktif', 'selesai', 'batal'));
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "ck_purchase_order_items_status" CHECK ("status" IS NULL OR "status" IN ('menunggu', 'siap', 'produksi', 'qc', 'siap_serah', 'diserahkan'));
ALTER TABLE "production_stages" ADD CONSTRAINT "ck_production_stages_status" CHECK ("status" IS NULL OR "status" IN ('rencana', 'po_dibuat', 'selesai', 'dibekukan', 'batal'));
ALTER TABLE "production_records" ADD CONSTRAINT "ck_production_records_readiness" CHECK ("readiness" IS NULL OR "readiness" IN ('belum_siap', 'siap'));
ALTER TABLE "production_records" ADD CONSTRAINT "ck_production_records_status" CHECK ("status" IS NULL OR "status" IN ('menunggu', 'siap', 'produksi', 'tertunda', 'selesai', 'menunggu_qc', 'lulus', 'gagal'));
ALTER TABLE "readiness_checks" ADD CONSTRAINT "ck_readiness_checks_source" CHECK ("source" IS NULL OR "source" IN ('otomatis', 'manual'));
ALTER TABLE "production_batches" ADD CONSTRAINT "ck_production_batches_status" CHECK ("status" IS NULL OR "status" IN ('menunggu', 'produksi', 'tertunda', 'selesai', 'menunggu_qc', 'lulus', 'gagal'));
ALTER TABLE "qc_records" ADD CONSTRAINT "ck_qc_records_status" CHECK ("status" IS NULL OR "status" IN ('menunggu', 'pemeriksaan', 'lulus', 'tidak_lulus', 'ulang'));
ALTER TABLE "deliveries" ADD CONSTRAINT "ck_deliveries_method" CHECK ("method" IS NULL OR "method" IN ('diambil_klien', 'dikirim'));
ALTER TABLE "deliveries" ADD CONSTRAINT "ck_deliveries_status" CHECK ("status" IS NULL OR "status" IN ('disiapkan', 'dikirim', 'diterima'));
ALTER TABLE "complaints" ADD CONSTRAINT "ck_complaints_type" CHECK ("type" IS NULL OR "type" IN ('kurang_qty', 'kemasan_rusak', 'cacat_terlihat', 'cacat_tersembunyi', 'lainnya'));
ALTER TABLE "complaints" ADD CONSTRAINT "ck_complaints_status" CHECK ("status" IS NULL OR "status" IN ('baru', 'investigasi', 'menunggu_klien', 'selesai', 'ditolak'));
ALTER TABLE "inventory_batches" ADD CONSTRAINT "ck_inventory_batches_item_type" CHECK ("item_type" IS NULL OR "item_type" IN ('raw_material', 'packaging'));
ALTER TABLE "inventory_batches" ADD CONSTRAINT "ck_inventory_batches_quality_status" CHECK ("quality_status" IS NULL OR "quality_status" IN ('karantina', 'lulus', 'ditolak', 'kedaluwarsa'));
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "ck_inventory_transactions_txn_type" CHECK ("txn_type" IS NULL OR "txn_type" IN ('masuk', 'keluar', 'pakai', 'retur', 'penyesuaian', 'rusak', 'kedaluwarsa', 'pindah', 'opname'));
ALTER TABLE "stock_allocations" ADD CONSTRAINT "ck_stock_allocations_status" CHECK ("status" IS NULL OR "status" IN ('aktif', 'dipakai', 'dilepas'));
ALTER TABLE "stock_opname" ADD CONSTRAINT "ck_stock_opname_status" CHECK ("status" IS NULL OR "status" IN ('draft', 'dihitung', 'disetujui'));
ALTER TABLE "purchase_requests" ADD CONSTRAINT "ck_purchase_requests_status" CHECK ("status" IS NULL OR "status" IN ('draft', 'diajukan', 'disetujui', 'dipesan', 'diterima', 'batal'));
ALTER TABLE "purchase_request_items" ADD CONSTRAINT "ck_purchase_request_items_item_type" CHECK ("item_type" IS NULL OR "item_type" IN ('raw_material', 'packaging'));
ALTER TABLE "invoice_requests" ADD CONSTRAINT "ck_invoice_requests_invoice_type" CHECK ("invoice_type" IS NULL OR "invoice_type" IN ('deposit', 'uang_muka', 'pelunasan', 'bpom', 'stabilitas', 'desain', 'kirim', 'reimburse'));
ALTER TABLE "invoice_requests" ADD CONSTRAINT "ck_invoice_requests_status" CHECK ("status" IS NULL OR "status" IN ('diajukan', 'diperiksa', 'dikembalikan', 'diterbitkan'));
ALTER TABLE "invoices" ADD CONSTRAINT "ck_invoices_invoice_type" CHECK ("invoice_type" IS NULL OR "invoice_type" IN ('deposit', 'uang_muka', 'pelunasan', 'bpom', 'stabilitas', 'desain', 'kirim', 'reimburse'));
ALTER TABLE "invoices" ADD CONSTRAINT "ck_invoices_status" CHECK ("status" IS NULL OR "status" IN ('draft', 'terbit', 'menunggu', 'sebagian', 'lunas', 'terlambat', 'batal'));
ALTER TABLE "payments" ADD CONSTRAINT "ck_payments_status" CHECK ("status" IS NULL OR "status" IN ('menunggu_verifikasi', 'terverifikasi', 'ditolak'));
ALTER TABLE "deposits" ADD CONSTRAINT "ck_deposits_status" CHECK ("status" IS NULL OR "status" IN ('ditagih', 'diterima', 'ditahan', 'siap_kembali', 'dikembalikan', 'hak_perusahaan', 'penyelesaian_lain'));
ALTER TABLE "reconciliations" ADD CONSTRAINT "ck_reconciliations_recon_type" CHECK ("recon_type" IS NULL OR "recon_type" IN ('kurang', 'lebih', 'biaya_tambahan', 'refund', 'rebate', 'deposit'));
ALTER TABLE "reconciliations" ADD CONSTRAINT "ck_reconciliations_status" CHECK ("status" IS NULL OR "status" IN ('draft', 'menunggu_approval', 'disetujui', 'selesai'));
ALTER TABLE "finance_transactions" ADD CONSTRAINT "ck_finance_transactions_txn_type" CHECK ("txn_type" IS NULL OR "txn_type" IN ('refund', 'pengembalian_deposit', 'rebate', 'biaya_tambahan'));
ALTER TABLE "users" ADD CONSTRAINT "ck_users_user_kind" CHECK ("user_kind" IS NULL OR "user_kind" IN ('pengawasan', 'pelaksana'));
ALTER TABLE "tasks" ADD CONSTRAINT "ck_tasks_status" CHECK ("status" IS NULL OR "status" IN ('belum', 'proses', 'menunggu_klien', 'menunggu_internal', 'revisi', 'selesai', 'batal'));
ALTER TABLE "deadline_rules" ADD CONSTRAINT "ck_deadline_rules_kind" CHECK ("kind" IS NULL OR "kind" IN ('kontraktual', 'sla'));
ALTER TABLE "deadline_rules" ADD CONSTRAINT "ck_deadline_rules_direction" CHECK ("direction" IS NULL OR "direction" IN ('setelah', 'sebelum'));
ALTER TABLE "deadline_rules" ADD CONSTRAINT "ck_deadline_rules_unit" CHECK ("unit" IS NULL OR "unit" IN ('hari_kerja', 'hari_kalender', 'bulan'));
ALTER TABLE "deadlines" ADD CONSTRAINT "ck_deadlines_status" CHECK ("status" IS NULL OR "status" IN ('berjalan', 'terpenuhi', 'terlewat', 'dibatalkan'));
ALTER TABLE "reminder_schedules" ADD CONSTRAINT "ck_reminder_schedules_level" CHECK ("level" IS NULL OR "level" IN ('pengingat', 'peringatan', 'terlambat', 'eskalasi'));
ALTER TABLE "notifications" ADD CONSTRAINT "ck_notifications_channel" CHECK ("channel" IS NULL OR "channel" IN ('in_app', 'email', 'wa'));
ALTER TABLE "holidays" ADD CONSTRAINT "ck_holidays_type" CHECK ("type" IS NULL OR "type" IN ('libur_nasional', 'cuti_bersama', 'libur_perusahaan'));
ALTER TABLE "delay_reasons" ADD CONSTRAINT "ck_delay_reasons_party" CHECK ("party" IS NULL OR "party" IN ('klien', 'perusahaan', 'eksternal'));
ALTER TABLE "approval_workflows" ADD CONSTRAINT "ck_approval_workflows_mode" CHECK ("mode" IS NULL OR "mode" IN ('salah_satu', 'semua_berurutan'));
ALTER TABLE "approval_workflow_steps" ADD CONSTRAINT "ck_approval_workflow_steps_step_kind" CHECK ("step_kind" IS NULL OR "step_kind" IN ('periksa', 'setujui'));
ALTER TABLE "approval_requests" ADD CONSTRAINT "ck_approval_requests_status" CHECK ("status" IS NULL OR "status" IN ('draft', 'diajukan', 'menunggu_periksa', 'menunggu_setuju', 'disetujui', 'ditolak', 'revisi', 'batal'));
ALTER TABLE "approval_records" ADD CONSTRAINT "ck_approval_records_decision" CHECK ("decision" IS NULL OR "decision" IN ('periksa_ok', 'setuju', 'tolak', 'revisi'));
ALTER TABLE "documents" ADD CONSTRAINT "ck_documents_status" CHECK ("status" IS NULL OR "status" IN ('draft', 'aktif', 'diganti', 'kedaluwarsa'));
ALTER TABLE "communication_channels" ADD CONSTRAINT "ck_communication_channels_kind" CHECK ("kind" IS NULL OR "kind" IN ('whatsapp', 'email', 'manual'));
ALTER TABLE "communication_logs" ADD CONSTRAINT "ck_communication_logs_direction" CHECK ("direction" IS NULL OR "direction" IN ('keluar', 'masuk'));
ALTER TABLE "message_templates" ADD CONSTRAINT "ck_message_templates_channel" CHECK ("channel" IS NULL OR "channel" IN ('in_app', 'email', 'wa'));
