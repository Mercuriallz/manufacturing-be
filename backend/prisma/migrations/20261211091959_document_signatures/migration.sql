-- CreateTable
CREATE TABLE "user_signatures" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "image_png" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" BIGINT,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" BIGINT,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "user_signatures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_signatures" (
    "id" BIGSERIAL NOT NULL,
    "document_id" BIGINT NOT NULL,
    "source_version_no" INTEGER NOT NULL,
    "signed_version_no" INTEGER NOT NULL,
    "signer_id" BIGINT NOT NULL,
    "signer_name" TEXT NOT NULL,
    "signer_role" TEXT NOT NULL,
    "reason" TEXT,
    "source_sha256" TEXT NOT NULL,
    "signed_sha256" TEXT NOT NULL,
    "verify_token" TEXT NOT NULL,
    "signed_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" BIGINT,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" BIGINT,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "document_signatures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_signatures_user_id_key" ON "user_signatures"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "document_signatures_verify_token_key" ON "document_signatures"("verify_token");

-- CreateIndex
CREATE INDEX "document_signatures_document_id_idx" ON "document_signatures"("document_id");

-- CreateIndex
CREATE INDEX "document_signatures_signer_id_idx" ON "document_signatures"("signer_id");

-- AddForeignKey
ALTER TABLE "user_signatures" ADD CONSTRAINT "user_signatures_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_signatures" ADD CONSTRAINT "document_signatures_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_signatures" ADD CONSTRAINT "document_signatures_signer_id_fkey" FOREIGN KEY ("signer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
