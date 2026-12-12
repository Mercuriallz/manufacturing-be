-- Surat/peristiwa hukum pada perjanjian (BRD §27, §35): teguran (DL-10), Force Majeure (DL-08), pengakhiran (DL-06/07).
CREATE TABLE "legal_notices" (
    "id" BIGSERIAL NOT NULL,
    "agreement_id" BIGINT NOT NULL,
    "notice_type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "description" TEXT NOT NULL,
    "event_date" DATE,
    "effective_date" DATE,
    "inventory_date" DATE,
    "resolution" TEXT,
    "resolved_date" DATE,
    "pic_user_id" BIGINT NOT NULL,
    "approval_request_id" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" BIGINT,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" BIGINT,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "legal_notices_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "legal_notices_agreement_id_idx" ON "legal_notices"("agreement_id");
CREATE INDEX "legal_notices_pic_user_id_idx" ON "legal_notices"("pic_user_id");
CREATE INDEX "legal_notices_approval_request_id_idx" ON "legal_notices"("approval_request_id");

ALTER TABLE "legal_notices" ADD CONSTRAINT "legal_notices_agreement_id_fkey" FOREIGN KEY ("agreement_id") REFERENCES "agreements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "legal_notices" ADD CONSTRAINT "legal_notices_pic_user_id_fkey" FOREIGN KEY ("pic_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "legal_notices" ADD CONSTRAINT "legal_notices_approval_request_id_fkey" FOREIGN KEY ("approval_request_id") REFERENCES "approval_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "legal_notices" ADD CONSTRAINT "ck_legal_notices_notice_type" CHECK ("notice_type" IS NULL OR "notice_type" IN ('teguran','force_majeure','pengakhiran'));
ALTER TABLE "legal_notices" ADD CONSTRAINT "ck_legal_notices_status" CHECK ("status" IS NULL OR "status" IN ('draft','menunggu_approval','disetujui','berjalan','inventarisasi','selesai','batal'));
-- Tanggal efektif tidak boleh sebelum tanggal peristiwa; inventarisasi tidak boleh sebelum pemberitahuan.
ALTER TABLE "legal_notices" ADD CONSTRAINT "ck_legal_notices_effective_after_event" CHECK ("effective_date" IS NULL OR "event_date" IS NULL OR "effective_date" >= "event_date");
ALTER TABLE "legal_notices" ADD CONSTRAINT "ck_legal_notices_inventory_after_event" CHECK ("inventory_date" IS NULL OR "event_date" IS NULL OR "inventory_date" >= "event_date");
