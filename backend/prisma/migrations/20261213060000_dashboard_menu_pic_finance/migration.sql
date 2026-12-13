-- Dashboard untuk PIC Teknis dan Finance (menu pertama di setiap peran). Hak lihat dashboard sudah ada; yang ditambah hanya menu.
INSERT INTO "role_permissions" ("role_id", "module", "action", "scope")
SELECT r."id", 'dashboard', 'menu', 'all'
FROM "roles" r
WHERE r."code" IN ('PIC_TEKNIS', 'FINANCE')
  AND NOT EXISTS (
    SELECT 1 FROM "role_permissions" x
    WHERE x."role_id" = r."id" AND x."module" = 'dashboard' AND x."action" = 'menu'
  );
