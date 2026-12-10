# Backend — Manufacturing Commercial & Operations Monitoring System

NestJS + Prisma 7 + PostgreSQL. Konteks lengkap untuk pengembangan ada di [`CLAUDE.md`](./CLAUDE.md), [`../CLAUDE.md`](../CLAUDE.md), dan [`../docs/BE-NestJS-Technical-Spec.md`](../docs/BE-NestJS-Technical-Spec.md) (checklist status di §20).

## Menjalankan lokal

```bash
cp .env.example .env              # sesuaikan bila perlu
docker compose up -d              # postgres, redis, minio, gotenberg, mailpit
npm install
npx prisma migrate dev            # terapkan migrasi (init + constraints)
npx prisma db seed                # seed: role, permission, deadline rules, checklist, dll.
npm run start:dev
```

Reset database lokal: `npx prisma migrate reset`, lalu `npx prisma db seed` (Prisma 7 tidak menjalankan seed otomatis).

Opsional: isi `SEED_ADMIN_EMAIL` dan `SEED_ADMIN_PASSWORD` di `.env` agar seed membuat akun Direktur awal.

## Database

- Skema: `prisma/schema.prisma` (72 model, mengikuti ERD 1–5 di `../docs/Desain-Sistem-UserFlow-ERD-LRS.md`).
- Status disimpan sebagai `String`; CHECK constraint dan constraint spec §4.2 ada di migrasi SQL mentah `prisma/migrations/*_constraints`.
- `REVOKE UPDATE, DELETE` pada `activity_logs` dan `inventory_transactions` hanya efektif bila aplikasi konek sebagai `app_user`, bukan owner/superuser.

## Status

Lihat checklist §20 di BE spec. Selesai: L3 (skema, migrasi, seed). Berikutnya: sisa L2, lalu L4 (`src/common`).
