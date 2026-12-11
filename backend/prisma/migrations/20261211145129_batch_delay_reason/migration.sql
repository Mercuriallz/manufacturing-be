-- AlterTable
ALTER TABLE "production_batches" ADD COLUMN     "delay_note" TEXT,
ADD COLUMN     "delay_reason_id" BIGINT;

-- CreateIndex
CREATE INDEX "production_batches_delay_reason_id_idx" ON "production_batches"("delay_reason_id");

-- AddForeignKey
ALTER TABLE "production_batches" ADD CONSTRAINT "production_batches_delay_reason_id_fkey" FOREIGN KEY ("delay_reason_id") REFERENCES "delay_reasons"("id") ON DELETE SET NULL ON UPDATE CASCADE;
