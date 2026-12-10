# CLAUDE.md — backend (NestJS)

Baca juga `../CLAUDE.md` (aturan emas & glosarium) dan `../docs/BE-NestJS-Technical-Spec.md` (spesifikasi lengkap, checklist status di §20).

## Stack

NestJS (TypeScript strict) · PostgreSQL · Prisma · Zod (`nestjs-zod`) · CASL (`@casl/ability`, `@casl/prisma`) · BullMQ + Redis · `@nestjs/event-emitter` · S3/MinIO · Gotenberg · `nestjs-pino` · `date-fns` + `date-fns-tz` · Jest + Testcontainers.

## Perintah

Cek `package.json` terlebih dahulu. Bila sebuah script belum ada, buat dengan nama di bawah ini.

```bash
docker compose up -d                 # postgres, redis, minio, gotenberg, mailpit
npm run start:dev                    # API  (src/main.ts)
npm run start:worker                 # worker BullMQ + scheduler (src/worker.ts)
npx prisma migrate dev --name <nama> # buat migrasi
npx prisma migrate reset             # reset DB + seed
npm run lint && npm run typecheck
npm test                             # unit
npm run test:int                     # integrasi (Testcontainers)
npm run test:e2e                     # e2e API
npm run openapi:export               # tulis openapi/openapi.json (wajib setelah ubah DTO/endpoint)
```

## Struktur

```
src/
├─ main.ts / worker.ts / app.module.ts / worker.module.ts
├─ common/   auth · authz (CASL) · audit · errors · enums · pagination · state-machine · time (WorkingDayCalculator)
├─ modules/  satu folder per domain: controller, service, dto (Zod), <x>.state.ts, policies, events
└─ events/   event domain + outbox
prisma/      schema.prisma · migrations/ (termasuk SQL mentah) · seed.ts
openapi/     openapi.json (hasil export, di-commit)
```

Peta modul → tabel ada di spec §3. Skema tabel lengkap ada di `../docs/Desain-Sistem-UserFlow-ERD-LRS.md` (ERD 1–5).

## Aturan wajib backend

- **Skema mengikuti ERD.** Nama tabel/kolom `snake_case` lewat `@@map`/`@map`, dan model Prisma `PascalCase`. Setiap tabel punya `created_at`, `created_by`, `updated_at`, `updated_by`, `deleted_at`. Uang `Decimal @db.Decimal(18,2)`, qty `@db.Decimal(18,3)`, tanggal peristiwa `@db.Date`, timestamp `@db.Timestamptz`.
- **Status disimpan sebagai `String` + CHECK constraint** (migrasi SQL mentah). Daftar nilainya ada di `src/common/enums` dan diekspos ke OpenAPI.
- **Constraint di spec §4.2 wajib ada** dalam migrasi SQL: PO Parsial → Induk, unique `batch_no`, REVOKE pada `activity_logs` dan `inventory_transactions`, unique notifikasi.
- **Transisi status hanya lewat state machine** (`modules/<x>/<x>.state.ts` + `POST /:id/transitions`). Guard mengembalikan `reasons[]`. Sediakan `GET /:id/available-transitions`.
- **Error mengikuti format standar** (spec §6.3). Pelanggaran aturan bisnis → `422 BUSINESS_RULE_VIOLATION` + `reasons[]` berisi `code`, `message` (bahasa Indonesia), dan `ref`.
- **Otorisasi dua lapis:** `@CheckAbility(action, subject)` di controller **dan** `accessibleBy(ability)` di query daftar/detail. Scope `assigned` untuk PIC Teknis wajib terfilter di query.
- **Pemisahan tugas:** pengusul atau pemeriksa tidak boleh menjadi approver pada permintaan yang sama (BR-16).
- **Lintas domain lewat event**, bukan import service melingkar. Contoh: `payment.verified` didengar production, delivery, dan deposits. Event dipublish setelah transaksi commit (outbox).
- **Deadline Engine** (spec §7):
  - Hari Kerja dihitung dengan `WorkingDayCalculator` + tabel `holidays`.
  - Hitungan bulan di-clamp ke akhir bulan.
  - Tanpa tanggal peristiwa → tidak ada deadline.
  - Pengingat idempoten berdasarkan `(deadline_id, offset_days, user_id)`.
- **Waktu:** jangan memanggil `new Date()` langsung di logika bisnis. Pakai `ClockService` yang bisa di-mock di test. Semua perhitungan tanggal di `Asia/Jakarta`.
- **Uang:** pakai `Prisma.Decimal` / `decimal.js`. Jangan pernah aritmetika `number`. Di API, uang dikirim sebagai string.
- **Stok:** hanya `POST /inventory/transactions`. `qty_on_hand` diperbarui dalam transaksi yang sama dengan `SELECT … FOR UPDATE`.
- **Konfigurasi, bukan konstanta:** matriks approval, SLA, checklist, jadwal pengingat, konvensi Hari Kerja → tabel konfigurasi / `system_settings`.
- **Kontrak API:** setiap perubahan DTO/endpoint → jalankan `npm run openapi:export` dan commit `openapi/openapi.json`. Breaking change harus disengaja dan disebutkan.

## Pola menambah modul / fitur

1. Cari FR/BR/DL di `../docs/PRD.md` serta ERD dan state diagram di `../docs/Desain-Sistem-UserFlow-ERD-LRS.md`.
2. Bila tabel belum ada atau berbeda, ubah `schema.prisma` + migrasi (SQL mentah untuk CHECK/index).
3. Buat skema Zod untuk DTO → `createZodDto` → controller dengan `@CheckAbility` + Swagger decorator.
4. Service: validasi, transaksi Prisma, emit event. Status lewat `<x>.state.ts`.
5. Test:
   - unit untuk guard dan kalkulasi
   - integrasi untuk constraint dan ability filter
   - e2e untuk alur, **termasuk kasus yang harus ditolak**
6. `npm run openapi:export`.
7. Centang checklist §20 di spec bila menyelesaikan langkah.

## Jangan

- Menerima `status`, `is_overdue`, `paid_amount`, `outstanding`, `qty_on_hand`, atau field turunan lain dari input klien.
- Menghapus permanen data penting (hanya lewat alur hard-delete dengan approval Direktur).
- Meng-UPDATE/DELETE `activity_logs` atau `inventory_transactions`.
- Menghitung deadline dari `created_at`/`now()`.
- Menaruh angka bisnis (30 HK, 7 HK, 6 bulan, 30%, 50%, ±10%) sebagai konstanta tersebar. Ambil dari `deadline_rules` / konfigurasi / field PO (`deposit_pct`, `dp_pct`, `tolerance_pct`).
