-- Communication Log manual (FR-CM-01, FR-CM-07): kanal telepon/tatap muka, topik untuk visibilitas per peran.
ALTER TABLE "communication_channels" DROP CONSTRAINT IF EXISTS "ck_communication_channels_kind";
ALTER TABLE "communication_channels" ADD CONSTRAINT "ck_communication_channels_kind" CHECK ("kind" IS NULL OR "kind" IN ('whatsapp', 'email', 'telepon', 'tatap_muka', 'manual'));

ALTER TABLE "communication_logs" ADD COLUMN "topic" TEXT NOT NULL DEFAULT 'umum';
ALTER TABLE "communication_logs" ADD CONSTRAINT "ck_communication_logs_topic" CHECK ("topic" IS NULL OR "topic" IN ('umum', 'legal', 'operasional', 'keuangan'));
CREATE INDEX "communication_logs_topic_idx" ON "communication_logs"("topic");
CREATE INDEX "communication_logs_occurred_at_idx" ON "communication_logs"("occurred_at");

-- Satu kanal per jenis (idempoten).
INSERT INTO "communication_channels" ("kind")
SELECT k FROM (VALUES ('whatsapp'), ('email'), ('telepon'), ('tatap_muka'), ('manual')) AS v(k)
WHERE NOT EXISTS (SELECT 1 FROM "communication_channels" c WHERE c."kind" = v.k);
