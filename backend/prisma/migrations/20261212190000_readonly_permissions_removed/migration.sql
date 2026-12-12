-- Matriks hak akses: peran selain Direktur tidak lagi diberi modul yang hanya bisa dilihat tanpa aksi apa pun.
-- Menghapus baris izin (lihat) pada pasangan peran/modul berikut. Menu modul itu ikut dicabut bila ada.
UPDATE "role_permissions" p
SET "deleted_at" = NOW()
FROM "roles" r,
  (VALUES
  ('CS', 'production'),
  ('CS', 'qc'),
  ('CS', 'inventory'),
  ('LEGAL', 'production'),
  ('LEGAL', 'inventory'),
  ('LEGAL', 'qc'),
  ('LEGAL', 'invoices_payments'),
  ('LEGAL', 'delivery'),
  ('LEGAL', 'complaints'),
  ('OPS', 'termination_letters'),
  ('PIC_TEKNIS', 'clients'),
  ('PIC_TEKNIS', 'inventory'),
  ('PIC_TEKNIS', 'complaints'),
  ('FINANCE', 'clients'),
  ('FINANCE', 'projects_agreements'),
  ('FINANCE', 'purchase_orders'),
  ('FINANCE', 'inventory'),
  ('FINANCE', 'delivery')
  ) AS v("role_code", "module")
WHERE p."role_id" = r."id" AND r."code" = v."role_code" AND p."module" = v."module"
  AND p."deleted_at" IS NULL
  AND p."action" IN ('view', 'menu')
  AND NOT EXISTS (
    SELECT 1 FROM "role_permissions" q
    WHERE q."role_id" = p."role_id" AND q."module" = p."module" AND q."deleted_at" IS NULL
      AND q."action" NOT IN ('view', 'menu')
  );

-- CS ditunjuk sebagai PIC proyek: tetap bisa melihat proyek, tetapi hanya yang ditugaskan kepadanya.
UPDATE "role_permissions" p
SET "scope" = 'assigned'
FROM "roles" r
WHERE p."role_id" = r."id" AND r."code" = 'CS' AND p."module" = 'projects_agreements'
  AND p."action" = 'view' AND p."deleted_at" IS NULL;
