# Backend Technical Spec — NestJS

**Proyek:** Manufacturing Commercial & Operations Monitoring System
**Lapisan:** Backend API
**Acuan:** BRD v1.0 + v1.1, PRD v1.0, dokumen Desain Sistem (ERD, LRS, state & sequence diagram)

---

## 1. Ringkasan

Backend adalah **modular monolith** NestJS + PostgreSQL. Ada satu aplikasi API yang dipecah per domain bisnis, ditambah satu proses **worker** terpisah untuk job latar belakang: pengingat, eskalasi, kirim WhatsApp/email, dan ekspor.

Prinsip yang harus dijaga di backend, bukan hanya di UI:

1. **Aturan bisnis ada di service layer.** Semua BR-01 s.d. BR-21 di PRD divalidasi di backend. Frontend hanya menampilkan.
2. **Transisi status lewat state machine.** Tidak ada endpoint yang menerima `status` mentah dari klien.
3. **Deadline dibuat oleh event**, bukan oleh input manual, dan selalu dari tanggal peristiwa.
4. **Konfigurasi, bukan kode.** Matriks approval, SLA, checklist, jadwal pengingat, dan kalender libur disimpan di database.
5. **Append-only untuk riwayat.** `activity_logs` dan `inventory_transactions` tidak pernah di-UPDATE/DELETE.

---

## 2. Tech stack

| Kebutuhan | Pilihan | Catatan |
| --- | --- | --- |
| Runtime | Node.js LTS | Versi LTS terbaru saat proyek dimulai |
| Framework | NestJS (TypeScript strict) | Modular, DI, guard/interceptor |
| Database | PostgreSQL | CHECK constraint, JSONB, partial index |
| ORM | Prisma | Migrasi tambahan pakai SQL mentah untuk CHECK/trigger/view |
| Validasi | Zod (`nestjs-zod`) | Skema ikut terbit di OpenAPI, frontend men-generate ulang dari sana |
| Auth | Session cookie httpOnly + refresh, atau JWT di cookie httpOnly | Argon2 untuk hash password, 2FA TOTP opsional (Direktur, Finance) |
| Otorisasi | CASL (`@casl/ability`) | Izin per modul, aksi, dan cakupan dari tabel `role_permissions` |
| Queue & job | BullMQ + Redis (`@nestjs/bullmq`) | Repeatable job untuk scheduler harian |
| Event internal | `@nestjs/event-emitter` + pola transactional outbox | Event domain dipublish setelah transaksi commit |
| File | S3-compatible object storage + presigned URL | Region Indonesia disarankan (UU PDP) |
| PDF | Gotenberg (container) | Invoice, BA, surat teguran dari template HTML |
| Excel | `exceljs` | Ekspor laporan |
| Email | Nodemailer (SMTP email bisnis) atau SES/Mailgun | Template di DB (`message_templates`) |
| WhatsApp | WhatsApp Cloud API / BSP resmi via adapter | Lihat §11 |
| Tanggal | `date-fns` + `date-fns-tz` | Semua kalkulasi di `Asia/Jakarta` |
| Uang | `Prisma.Decimal` / `decimal.js`, kolom `numeric(18,2)` | Jangan pakai `number` untuk nilai rupiah |
| API docs | `@nestjs/swagger` | OpenAPI dipakai FE untuk generate client |
| Logging | `pino` (`nestjs-pino`) | JSON log dengan request id |
| Monitoring | Sentry | Error + performance |
| Testing | Jest + Testcontainers (Postgres, Redis) | Unit, integrasi, e2e API |

---

## 3. Struktur folder

Backend dan frontend adalah **dua proyek terpisah**: dua folder dalam satu repository, atau dua repository. Keduanya tidak berbagi kode. Satu-satunya kontrak di antara keduanya adalah **spesifikasi OpenAPI** yang diterbitkan backend (lihat §3.1).

```
project/
├─ backend/                      # proyek ini
└─ frontend/                     # Next.js (lihat FE spec)
```

Isi folder `backend/`:

```
backend/
├─ src/
│  ├─ main.ts                    # entry HTTP API
│  ├─ worker.ts                  # entry worker: BullMQ processors + scheduler (codebase sama)
│  ├─ app.module.ts
│  ├─ worker.module.ts
│  └─ …                          # lihat struktur src di bawah
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/                # termasuk migrasi SQL mentah (CHECK, index, REVOKE)
│  └─ seed.ts
├─ openapi/
│  └─ openapi.json               # dihasilkan saat build, dikonsumsi frontend
├─ test/                         # e2e API + Testcontainers
├─ docker-compose.yml            # postgres, redis, minio, gotenberg, mailpit (dev lokal)
├─ Dockerfile                    # satu image, dijalankan sebagai api atau worker
├─ .env.example
└─ .github/workflows/ci.yml      # bila repository terpisah
```

Satu image Docker dipakai untuk dua proses. Proses API dijalankan dengan `node dist/main.js`, dan worker dengan `node dist/worker.js`.

### 3.1 Kontrak dengan frontend

- Semua DTO request dan response didefinisikan dengan Zod (`nestjs-zod` / `createZodDto`) dan terdaftar di Swagger. Enum status, kode alasan blokir (`reasons[].code`), dan kode izin juga diekspos di skema OpenAPI.
- Script `npm run openapi:export` menulis `openapi/openapi.json` tanpa menjalankan server. Script ini dijalankan di CI pada setiap build.
- Spesifikasi juga disajikan di `/api/docs-json` pada staging, sehingga frontend bisa mengambil versi terbaru.
- **Perubahan yang merusak kontrak** (menghapus field, mengganti nama, mengubah tipe) wajib melalui versi API baru atau masa transisi. CI membandingkan spec dengan versi sebelumnya (`oasdiff`) dan gagal bila ada breaking change yang tidak disengaja.
- Dokumentasi daftar enum dan arti status ditulis di deskripsi skema OpenAPI, agar frontend bisa menampilkan label dengan benar.

### Struktur `src`

```
src/
├─ main.ts
├─ worker.ts
├─ app.module.ts
├─ worker.module.ts
├─ common/
│  ├─ enums/              # enum status, kode alasan, kode izin
│  ├─ auth/               # login, session, 2FA, guards
│  ├─ authz/              # CASL ability factory, @CheckAbility decorator
│  ├─ audit/              # ActivityLogInterceptor, Prisma extension
│  ├─ errors/             # BusinessRuleError, filter → format error standar
│  ├─ pagination/
│  ├─ state-machine/      # helper transisi + guard
│  └─ time/               # WorkingDayCalculator, clock (injectable, bisa di-mock)
├─ modules/
│  ├─ users/              # users, roles, permissions, delegasi PIC
│  ├─ config/             # SLA, checklist template, delay reasons, settings, holidays
│  ├─ clients/
│  ├─ products/           # products, sample_iterations, packaging_designs, product_boms
│  ├─ projects/
│  ├─ agreements/         # agreements, clauses, amendments
│  ├─ bpom/
│  ├─ purchase-orders/    # PO, items, production_stages
│  ├─ approvals/          # workflows, requests, records
│  ├─ production/         # production_records, readiness_checks, batches
│  ├─ qc/                 # qc_records, retained_samples
│  ├─ inventory/          # master, lots, transactions, allocations, opname, PR
│  ├─ finance/            # invoice_requests, invoices, payments, deposits, reconciliations
│  ├─ delivery/           # deliveries, items, handover
│  ├─ complaints/
│  ├─ documents/          # documents, versions, links, presigned URL
│  ├─ tasks/              # tasks, assignments, evidence check
│  ├─ deadlines/          # rules, deadlines, reminder schedules (engine)
│  ├─ notifications/      # in-app, email, wa, web push
│  ├─ communications/     # communication logs, channels, templates
│  ├─ dashboards/         # query agregasi per peran
│  └─ reports/            # laporan + ekspor
└─ events/                # definisi event domain + outbox publisher
```

Setiap modul punya `controller`, `service`, `repository` (opsional), `dto` (skema Zod di modul itu sendiri), `policies` (aturan transisi), dan `events`.

**Aturan dependensi.** Modul domain tidak saling import service secara melingkar. Komunikasi lintas domain lewat event domain atau lewat service publik yang diekspor eksplisit. Contoh: `finance` meng-emit `payment.verified`, lalu `production` mendengarkan untuk mencentang prasyarat "uang muka diterima".

---

## 4. Database

### 4.1 Konvensi

- Nama tabel dan kolom `snake_case` sesuai ERD (`@@map`/`@map` di Prisma).
- PK `bigint` identity. Ekspos ke API sebagai string untuk menghindari presisi JS.
- Kolom audit di semua tabel: `created_at`, `created_by`, `updated_at`, `updated_by`, `deleted_at`.
- Soft delete global lewat Prisma client extension (filter `deleted_at IS NULL`). Hard delete hanya lewat endpoint admin dengan approval Direktur (BR-21).
- Semua timestamp `timestamptz`. Tanggal peristiwa bisnis (`notice_date`, `received_date`, dan lain-lain) pakai tipe `date`.
- Nilai uang `numeric(18,2)`. Qty `numeric(18,3)`.
- Enum status disimpan sebagai `text` + CHECK constraint (lebih mudah dimigrasi daripada enum Postgres). Daftar nilainya didefinisikan di `src/common/enums` dan diekspos lewat OpenAPI.

### 4.2 Constraint wajib (migrasi SQL mentah)

```sql
-- BR-06: PO Parsial wajib punya PO Induk
ALTER TABLE purchase_orders
  ADD CONSTRAINT po_partial_requires_parent
  CHECK (po_type <> 'parsial' OR parent_po_id IS NOT NULL);

-- Nomor Batch unik (abaikan yang soft-deleted)
CREATE UNIQUE INDEX uq_batch_no ON production_batches (batch_no) WHERE deleted_at IS NULL;

-- BPOM selalu per produk
ALTER TABLE bpom_notifications ALTER COLUMN product_id SET NOT NULL;

-- Activity log append-only
REVOKE UPDATE, DELETE ON activity_logs FROM app_user;
REVOKE UPDATE, DELETE ON inventory_transactions FROM app_user;

-- Satu notifikasi per (deadline, offset, user) → idempotensi scheduler
CREATE UNIQUE INDEX uq_notif_once ON notifications (deadline_id, offset_days, user_id)
  WHERE deadline_id IS NOT NULL;
```

Validasi yang butuh lintas tabel ada di service, dan diuji dengan test integrasi. Contoh: induk dari PO Parsial harus ber-`po_type = 'induk'`, dan total qty Parsial ≤ komitmen.

### 4.3 Saldo stok

`inventory_batches.qty_on_hand` diperbarui **di transaksi yang sama** saat baris `inventory_transactions` dibuat, dengan `SELECT … FOR UPDATE` pada lot terkait. Job rekonsiliasi malam mencocokkan saldo dengan `SUM(qty)` transaksi dan mengirim alert ke Sentry jika berbeda.

### 4.4 Seed

- 6 role + matriks `role_permissions` default (PRD §Persona, Desain §Peran).
- 12 `deadline_rules` kontraktual (PRD DL-01 s.d. DL-12) + 12 aturan SLA dalam keadaan **nonaktif tanpa angka**.
- `reminder_schedules` default: −14, −7, −3, −1, 0, +1, +3, +7.
- 11 `delay_reasons` (BRD §23) dengan `party` (klien/perusahaan/eksternal).
- `checklist_templates` default "Produksi standar" dengan 8 prasyarat BRD §12.
- Libur nasional + cuti bersama tahun berjalan (diinput manual dari SKB).

---

## 5. Autentikasi & otorisasi

### 5.1 Auth

- `POST /auth/login` → set cookie httpOnly, `Secure`, `SameSite=Lax`.
- Idle timeout dan absolute timeout bisa dikonfigurasi di `system_settings`.
- 2FA TOTP wajib untuk role yang ditandai di settings (disarankan DIR, FINANCE).
- Rate limit login (`@nestjs/throttler`) + lockout sementara.
- CSRF: double-submit token untuk method non-GET bila memakai cookie.

### 5.2 Otorisasi (CASL)

Ability dibangun per request dari `role_permissions` (module, action, scope):

| scope | Arti | Implementasi |
| --- | --- | --- |
| `all` | Semua record modul | Tanpa filter |
| `assigned` | Record yang terkait tugas user | Filter lewat `tasks.pic_user_id` / `task_assignments` |
| `own` | Record yang dibuat user | `created_by = user.id` |

- Decorator `@CheckAbility('approve', 'Invoice')` di controller.
- **Filter level query**: repository memakai `accessibleBy(ability)` (`@casl/prisma`), sehingga daftar data otomatis terbatas. Ini wajib untuk PIC Teknis (skenario UAT 12: akses lewat URL/API langsung harus ditolak).
- `GET /me` mengembalikan user, role, dan **aturan ability yang sudah di-pack** agar FE bisa menyembunyikan tombol dengan aturan yang sama.

### 5.3 Pemisahan tugas (BR-16)

`ApprovalService.decide()` menolak bila `actor_id` = `proposer_id` atau sudah tercatat sebagai pemeriksa pada request yang sama.

---

## 6. State machine & aturan bisnis

### 6.1 Pola

Setiap entitas berstatus punya definisi transisi di `modules/<x>/<x>.state.ts`:

```ts
export const poMachine = defineMachine<PoStatus, PoContext>({
  draft:               { submit: { to: 'verifikasi' } },
  verifikasi:          { verify_ok: { to: 'menunggu_approval', guard: allVerificationsDone },
                         request_revision: { to: 'draft' } },
  menunggu_approval:   { approved: { to: 'menunggu_ttd_klien' },
                         rejected: { to: 'batal' },
                         revision: { to: 'draft' } },
  menunggu_ttd_klien:  { client_signed: { to: 'aktif', guard: hasSignedDocument } },
  aktif:               { complete: { to: 'selesai', guard: allItemsDelivered },
                         request_cancel: { to: 'dalam_pembatalan' } },
  dalam_pembatalan:    { director_decided: { to: 'batal', guard: hasDirectorApproval } },
});
```

- Endpoint transisi: `POST /purchase-orders/:id/transitions` dengan body `{ action: 'submit', note? }`.
- Guard mengembalikan **daftar alasan** bila gagal. API membalas `422` dengan format §6.3.
- `GET /<resource>/:id/available-transitions` mengembalikan aksi yang boleh dijalankan user saat ini beserta alasan blokir. FE memakai ini untuk tombol aksi.

Entitas dengan state machine: `projects`, `sample_iterations`, `packaging_designs`, `bpom_notifications`, `purchase_orders`, `purchase_order_items`, `production_records`, `production_batches`, `qc_records`, `invoices`, `payments`, `deposits`, `reconciliations`, `approval_requests`, `deliveries`, `complaints`, `tasks`, `purchase_requests`, `stock_opname`.

### 6.2 Pemetaan aturan → guard

| Aturan | Guard / lokasi |
| --- | --- |
| BR-01 bukti wajib | `TaskService.complete()` cek `evidence_required` vs `document_links` |
| BR-02 Terlambat otomatis | Kolom turunan `is_overdue` diisi worker. Tidak ada di DTO input |
| BR-03 BPOM butuh sampel disetujui | `bpomMachine.mark_ready.guard` |
| BR-04 kemasan khusus | `readiness` item "kemasan tersedia" hanya `true` bila desain + biaya disetujui |
| BR-05 deadline 6 bulan | `DeadlineEngine.onBpomIssued()` keluar tanpa membuat deadline jika `notice_date` null |
| BR-06 Parsial → Induk | CHECK SQL + validasi service |
| BR-07 Siap Produksi | `productionMachine.mark_ready.guard` = semua `readiness_checks.is_met` |
| BR-08 kelebihan produksi | `DeliveryService` membatasi qty ≤ qty_ordered kecuali `excess_client_approved` |
| BR-09/10 penyerahan | `deliveryMachine.ready.guard` cek QC, pelunasan terverifikasi, qty aktual, dokumen |
| BR-11/12/13 Deposit | `depositMachine`. Tidak ada transisi `ditahan → hak_perusahaan` |
| BR-14 pembatalan Parsial | Flag `frozen` di PO Induk memblokir pembuatan PO Parsial baru |
| BR-15 SLA ≠ kontraktual | `deadline_rules.kind` dipisah. Update SLA tidak menyentuh deadline `kontraktual` |
| BR-17 stok via transaksi | Tidak ada endpoint PATCH qty. Hanya `POST /inventory/transactions` |
| BR-19 status invoice | Dihitung ulang dari `payments` terverifikasi setiap `payment.verified` |
| BR-20 CS tidak ubah verifikasi | Ability CS tidak punya `verify` pada `PurchaseOrder`/`Agreement` |

### 6.3 Format error standar

```json
{
  "error": "BUSINESS_RULE_VIOLATION",
  "code": "PRODUCTION_NOT_READY",
  "message": "Produksi belum bisa ditandai Siap Produksi.",
  "reasons": [
    { "code": "DOWN_PAYMENT_NOT_VERIFIED", "message": "Uang muka belum diverifikasi Finance", "ref": { "type": "invoice", "id": "812" } },
    { "code": "PACKAGING_INSUFFICIENT", "message": "Label kurang 1.000 pcs", "ref": { "type": "packaging_item", "id": "33" } }
  ],
  "requestId": "f3c1…"
}
```

HTTP: `400` validasi input, `401` belum login, `403` tidak berizin, `404`, `409` konflik versi (optimistic lock via kolom `version`), `422` pelanggaran aturan bisnis.

---

## 7. Deadline Engine

Ini komponen paling kritis. Diuji dengan test terluas.

### 7.1 Komponen

| Komponen | Tanggung jawab |
| --- | --- |
| `WorkingDayCalculator` | `addWorkingDays(date, n)`, `addCalendarDays`, `addMonths` (clamp ke akhir bulan), `isWorkingDay`. Membaca `holidays` (cache Redis, invalidasi saat libur diubah) |
| `DeadlineRuleResolver` | Ambil `deadline_rules` + override dari `agreement_clauses` yang berlaku untuk entity |
| `DeadlineEngine` | Listener event domain. Membuat, menghitung ulang, menutup `deadlines`, dan membuat/menautkan `tasks` |
| `ReminderJob` (worker) | Repeatable job harian 07:00 WIB. Mengirim pengingat dan eskalasi sesuai `reminder_schedules` |
| `OverdueJob` (worker) | Set `tasks.is_overdue` dan `deadlines.status = terlewat` |

### 7.2 Event pemicu

| Event | Rule | Tanggal peristiwa |
| --- | --- | --- |
| `bpom.issued` | DL-01 produksi pertama (6 bulan) | `bpom_notifications.notice_date` |
| `production.ready` | DL-02/DL-03 (30 HK) | `production_records.ready_at` = `max(readiness_checks.met_at)` |
| `deposit.conditions_met` | DL-04 (7 HK) | tanggal komitmen selesai **dan** invoice terakhir lunas, ambil yang lebih akhir |
| `handover.recorded` | DL-05 klaim (7 hari kalender) | `handover_records.received_date` |
| `termination.inventory_done` | DL-06 (30 hari kalender) | tanggal inventarisasi |
| `termination.noticed` | DL-07 | dihitung mundur dari tanggal efektif |
| `force_majeure.occurred` | DL-08, DL-09 | tanggal kejadian |
| `warning_letter.received` | DL-10 | tanggal teguran diterima |
| `dispute.started` | DL-11 | tanggal musyawarah dimulai |
| `invoice.issued` | jatuh tempo invoice | `invoices.due_date` (langsung) |
| SLA events | 12 SLA (bila aktif) | tanggal peristiwa per SLA |

Penutup otomatis: `production.started` (pertama kali untuk produk) menutup DL-01, `deposit.refunded` menutup DL-04, dan seterusnya.

### 7.3 Aturan hitung

- **Hari Kerja:** Senin–Jumat, kecuali tanggal di `holidays`. Hari ke-1 = hari kerja **setelah** tanggal peristiwa. Konfirmasi konvensi ini dengan Legal (pertanyaan terbuka PRD).
- **Bulan:** tanggal yang sama N bulan kemudian. Bila tidak ada, pakai hari terakhir bulan itu (31 Agu + 6 bulan → 28/29 Feb).
- **Koreksi tanggal peristiwa:** deadline dihitung ulang, notifikasi yang belum terkirim dijadwal ulang, dan nilai lama dicatat di `activity_logs`.
- **Tanpa tanggal peristiwa → tanpa deadline.** Tidak ada estimasi.

### 7.4 Idempotensi pengingat

`ReminderJob` untuk setiap deadline `berjalan`:

1. Hitung `offset = today - due_date` dalam hari kalender (WIB).
2. Ambil `reminder_schedules` rule tersebut dengan `offset_days = offset`.
3. Tentukan penerima: `pic` dan `atasan` (`users.supervisor_id`), plus `direktur` bila level eskalasi atau rule berisiko tinggi.
4. Insert ke `notifications` dengan unique index `(deadline_id, offset_days, user_id)`. Bila konflik, lewati. Job aman dijalankan ulang.
5. Enqueue pengiriman per kanal (`in_app` langsung, `email`/`wa`/`push` lewat queue dengan retry backoff).

### 7.5 Test wajib

- Tabel kasus `addWorkingDays` melewati akhir pekan, libur nasional, cuti bersama, dan pergantian tahun.
- `addMonths` untuk 29–31 di bulan pendek.
- Skenario UAT 4: `notice_date = 10 Jan` → `due_date = 10 Jul`, plus notifikasi H-14 … H+7 dengan clock yang di-mock.
- Job dijalankan dua kali di hari yang sama tidak menghasilkan notifikasi ganda.

---

## 8. Approval Workflow

- `approval_workflows` dicocokkan dengan `transaction_type` + `min_value ≤ amount ≤ max_value` + `is_active`.
- `mode`: `salah_satu` (keputusan approver pertama berlaku) atau `semua_berurutan`.
- Langkah `periksa` harus selesai sebelum langkah `setujui` dibuka.
- Snapshot workflow disimpan di `approval_requests` saat pengajuan. Perubahan matriks tidak memengaruhi request yang sedang berjalan.
- Entitas sumber (PO, rekonsiliasi, refund, Deposit, teguran, penyesuaian opname, PR) mendengarkan `approval.decided` untuk melanjutkan state machine-nya.
- Approval yang menunggu lebih dari N hari (konfigurasi) ikut dieskalasi oleh `ReminderJob`.

Jenis transaksi awal: `po_production`, `po_partial`, `po_master`, `extra_cost`, `overproduction_billing`, `reconciliation`, `refund`, `deposit_refund`, `deposit_forfeit`, `warning_letter`, `termination`, `stock_adjustment`, `purchase_request`, `hard_delete`.

---

## 9. Keuangan

- Invoice dibuat **hanya** dari `invoice_requests` yang disetujui Finance (`issued_by` wajib role FINANCE).
- Nomor invoice: sequence per tahun dari `system_settings` (format bisa dikonfigurasi), dibuat dalam transaksi dengan advisory lock.
- `payments.status = terverifikasi` memicu `InvoiceService.recalculate()` untuk `paid_amount`, `outstanding`, dan `status`.
- Event yang dipancarkan: `payment.verified` (dengan `invoice_type`), lalu didengar oleh `production` (prasyarat uang muka), `delivery` (pelunasan), dan `deposits`.
- `deposits` tidak pernah dibuat sebagai `payments` untuk tahap produksi (BR-11).
- `DepositService.evaluate(masterPoId)`: komitmen selesai (Σ qty delivered item Parsial ≥ qty Induk, atau tahap ditutup dengan keputusan) **dan** tidak ada invoice berstatus selain `lunas`/`batal`. Jika terpenuhi, emit `deposit.conditions_met`.

---

## 10. Inventory

- Satu endpoint penulisan: `POST /inventory/transactions` (bulk), dengan `txn_type` dari 10 jenis BRD.
- `stock_allocations` mengurangi `available = on_hand − allocated`, bukan `on_hand`.
- Endpoint `GET /purchase-order-items/:id/material-check` mengembalikan kebutuhan (qty × BOM) vs stok tersedia per bahan/kemasan, dengan status `tersedia | tidak_cukup | perlu_pembelian | menunggu_penerimaan | siap_digunakan`.
- Lot `karantina`/`ditolak`/`kedaluwarsa` dikecualikan dari alokasi.
- Job harian: peringatan minimum stok, mendekati kedaluwarsa (H-30 bisa dikonfigurasi), dan kemasan khusus belum terpakai.
- Stock opname: `draft → dihitung → disetujui`. Saat disetujui, sistem membuat transaksi `opname` untuk setiap selisih.

---

## 11. Integrasi komunikasi

### 11.1 Pola adapter

```ts
interface MessagingProvider {
  sendTemplate(to: string, template: string, params: Record<string, string>, attachments?: FileRef[]): Promise<SendResult>;
  parseWebhook(req: RawRequest): InboundMessage[] | StatusUpdate[];
}
```

- `WhatsAppCloudApiProvider` / `BspProvider` dipilih lewat env. Email: `SmtpProvider`.
- Semua pengiriman lewat queue `outbound-messages` dengan retry eksponensial. Bila gagal permanen, `communication_logs.delivery_status = gagal` dan CS diberi notifikasi (PRD: integrasi gagal tidak menghentikan alur).
- Webhook `POST /webhooks/whatsapp` dan `POST /webhooks/email-inbound` diverifikasi signature-nya, disimpan dulu ke tabel inbox mentah, lalu diproses async.
- Pencocokan pesan masuk ke klien memakai nomor/alamat di `client_contacts`.

### 11.2 Notifikasi internal

- In-app: tabel `notifications` + endpoint `GET /notifications?unread=1`. Realtime opsional via SSE (`GET /notifications/stream`). SSE lebih sederhana daripada websocket untuk satu arah.
- Web push (PWA): simpan `push_subscriptions` per user/device, kirim via `web-push` (VAPID).

---

## 12. Dokumen

- Upload dua langkah:
  1. `POST /documents/upload-url` → presigned PUT URL (validasi MIME + ukuran ≤ 25 MB).
  2. `POST /documents` atau `POST /documents/:id/versions` → simpan metadata + `document_links`.
- Unduh: `GET /documents/:id/versions/:v/download` → cek ability, lalu redirect ke presigned GET (kedaluwarsa ≤ 15 menit). Setiap unduhan tercatat.
- `documents.access_level` dipetakan ke ability (contoh: `legal_confidential` hanya untuk DIR dan LEGAL).
- Pencarian: Postgres full-text (`tsvector` pada nama, nomor, jenis) + filter 8 kriteria BRD §29. Meilisearch hanya bila volume membesar.
- Antivirus scan opsional (ClamAV) di worker sebelum status dokumen `aktif`.

---

## 13. Activity Log

- `ActivityLogInterceptor` mencatat setiap request tulis: user, entity, action, `before_data`/`after_data` (diff), dan request id.
- Prisma client extension menangkap perubahan pada model yang ditandai `@audited` bila terjadi di luar request, misalnya dari worker.
- Transisi state dan keputusan approval dicatat dengan `action` semantik (`po.approved`, `deposit.forfeited`), bukan hanya `update`.
- Koreksi data membuat entri baru dengan `corrects_log_id`.

---

## 14. Konvensi API

- REST, prefix `/api/v1`, JSON `camelCase` di API (mapping dari kolom `snake_case`).
- Daftar: `?page=1&pageSize=25&sort=-createdAt&filter[status]=aktif&q=…`, respon `{ data, meta: { page, pageSize, total } }`.
- Sub-resource untuk hubungan kuat: `/purchase-orders/:id/items`, `/purchase-orders/:id/stages`, `/production-batches/:id/qc`.
- Aksi status: `POST /<resource>/:id/transitions`.
- Optimistic locking: kolom `version`. Klien mengirim `If-Match`, dan bila tidak cocok API membalas `409`.
- Idempotency-Key header untuk aksi keuangan (`POST /payments`, `POST /deposits/:id/refund`).
- OpenAPI UI di `/api/docs` dan JSON di `/api/docs-json` (non-production), plus file `openapi/openapi.json` hasil build. Frontend men-generate client dari spec ini (lihat §3.1).

### Endpoint utama (ringkas)

| Domain | Endpoint |
| --- | --- |
| Auth | `POST /auth/login`, `POST /auth/logout`, `POST /auth/2fa/verify`, `GET /me` |
| Dashboard | `GET /dashboards/director`, `/cs`, `/legal`, `/operations`, `/my-tasks`, `/finance` |
| Klien | `GET/POST /clients`, `GET/PATCH /clients/:id`, `/clients/:id/contacts`, `/clients/:id/timeline` |
| Produk | `/products`, `/products/:id/samples`, `/products/:id/packaging-designs`, `/products/:id/bom` |
| Proyek & kontrak | `/projects`, `/agreements`, `/agreements/:id/clauses`, `/agreements/:id/amendments` |
| BPOM | `/bpom-notifications`, `/bpom-notifications/:id/transitions` |
| PO | `/purchase-orders`, `/purchase-orders/:id/items`, `/purchase-orders/:id/stages`, `/purchase-orders/:id/commitment` |
| Approval | `/approval-requests?inbox=me`, `/approval-requests/:id/decisions`, `/config/approval-workflows` |
| Produksi | `/production-records/:id/readiness`, `/production-batches`, `/production-batches/:id/qc`, `/retained-samples` |
| Inventory | `/raw-materials`, `/packaging-items`, `/inventory/lots`, `/inventory/transactions`, `/inventory/allocations`, `/stock-opnames`, `/purchase-requests` |
| Keuangan | `/invoice-requests`, `/invoices`, `/payments`, `/payments/:id/verify`, `/deposits`, `/reconciliations` |
| Penyerahan | `/deliveries`, `/deliveries/:id/handover`, `/complaints` |
| Inti | `/tasks?assignee=me`, `/tasks/:id/complete`, `/deadlines`, `/documents`, `/activity-logs`, `/notifications` |
| Komunikasi | `/communications`, `/communications/send`, `/message-templates`, `/webhooks/*` |
| Konfigurasi | `/config/sla`, `/config/holidays`, `/config/checklists`, `/config/delay-reasons`, `/config/settings`, `/users`, `/roles` |
| Laporan | `GET /reports/:code?…`, `POST /reports/:code/export` (job async → link unduhan) |

---

## 15. Worker & job

| Queue / job | Jadwal | Fungsi |
| --- | --- | --- |
| `deadline-reminders` | Harian 07:00 WIB | Pengingat + eskalasi (§7.4) |
| `overdue-sweep` | Harian 00:05 WIB | Tandai `is_overdue`, `deadlines.terlewat`, invoice terlambat |
| `inventory-alerts` | Harian 06:00 WIB | Minimum stok, kedaluwarsa, kemasan khusus belum terpakai |
| `stock-reconcile` | Harian 02:00 WIB | Cocokkan saldo lot vs Σ transaksi |
| `outbound-messages` | Event | Kirim WA / email / push dengan retry |
| `inbound-messages` | Event | Proses webhook masuk |
| `outbox-dispatcher` | Tiap beberapa detik | Publish event domain dari tabel outbox |
| `report-export` | Event | Bangun file Excel/PDF, simpan ke S3, notifikasi user |
| `pdf-render` | Event | Render invoice / BA / surat via Gotenberg |

Worker berjalan sebagai proses terpisah (`src/worker.ts`) dengan codebase modul yang sama. Repeatable job memakai `jobId` tetap agar tidak terduplikasi saat ada beberapa instance.

---

## 16. Testing

| Level | Cakupan | Alat |
| --- | --- | --- |
| Unit | `WorkingDayCalculator`, state machine guard, kalkulasi Deposit/rekonsiliasi, resolver approval | Jest |
| Integrasi | Service + Postgres asli (constraint, transaksi, ability filter) | Jest + Testcontainers |
| API e2e | 12 skenario UAT PRD, termasuk **uji negatif** (aksi yang harus ditolak) | Jest + Supertest |
| Kontrak | OpenAPI tidak berubah tanpa disengaja | Snapshot spec di CI |

Target: setiap BR-xx punya minimal satu test negatif. Setiap DL-xx punya test hitung tanggal.

---

## 17. Environment & deployment

```
DATABASE_URL=postgres://…
REDIS_URL=redis://…
S3_ENDPOINT= S3_BUCKET= S3_ACCESS_KEY= S3_SECRET_KEY= S3_REGION=
SESSION_SECRET= TOTP_ISSUER=
APP_TIMEZONE=Asia/Jakarta
SMTP_HOST= SMTP_USER= SMTP_PASS= MAIL_FROM=
WA_PROVIDER=cloud_api|bsp  WA_TOKEN= WA_PHONE_ID= WA_WEBHOOK_SECRET=
VAPID_PUBLIC_KEY= VAPID_PRIVATE_KEY=
GOTENBERG_URL=
SENTRY_DSN=
```

- Satu Docker image dari folder `backend/`, dijalankan sebagai dua service: `api` (`dist/main.js`) dan `worker` (`dist/worker.js`). Gotenberg sebagai container pendamping.
- Lingkungan: `local` (docker-compose: postgres, redis, minio, gotenberg, mailpit), `staging`, `production`.
- CI backend (GitHub Actions, dipicu oleh perubahan di `backend/`): lint → typecheck → unit → integrasi (Testcontainers) → `openapi:export` + cek breaking change (`oasdiff`) → build image → migrasi staging → e2e API. Artefak `openapi.json` diunggah agar bisa diambil pipeline frontend.
- Migrasi production dijalankan sebagai job terpisah sebelum rollout. Tidak ada migrasi destruktif tanpa langkah expand/contract.
- Backup: snapshot DB harian (retensi 30 hari) + versioning bucket S3. Uji restore per kuartal.
- Hosting di region Indonesia disarankan (UU PDP).

---

## 18. Urutan pengerjaan per fase (selaras PRD)

| Fase | Fokus backend |
| --- | --- |
| Gerbang 0 | Skema Prisma seluruh ERD + constraint, seed, auth, CASL, audit, Document service, state-machine helper, pipeline `openapi:export` agar frontend bisa mulai generate client |
| F1 | users/roles, clients, products, samples, projects, agreements, documents, tasks (bukti wajib), activity log |
| F2 | purchase-orders (3 jenis + stages + commitment), approvals, invoice requests, invoices, payments, deposits, reconciliations, communication log manual |
| F3 | WorkingDayCalculator, deadline rules/engine, reminder & overdue jobs, notifications (in-app, email, push), BPOM, SLA config, WhatsApp/email keluar |
| F4 | production records + readiness, batches, QC, retained samples, inventory (lot, transaksi, alokasi, opname, PR), deliveries, handover, complaints |
| F5 | dashboard endpoints (agregasi + cache singkat), reports + ekspor, inbound WA/email |

---

## 19. Keputusan yang masih menunggu (memengaruhi backend)

- Batas nilai di matriks approval → isi `approval_workflows` (struktur sudah siap).
- Konvensi hitung Hari Kerja (hari ke-1, cuti bersama, Sabtu) → parameter di `system_settings`.
- Perlakuan selisih produksi > 10% dan dasar pelunasan (qty PO vs aktual) → memengaruhi `ReconciliationService`.
- Penyedia WhatsApp → menentukan implementasi `MessagingProvider`.
- Cakupan pengadaan → apakah perlu modul supplier PO + goods receipt.

---

## 20. Langkah implementasi & status

Perbarui checklist ini setiap kali satu langkah selesai. Langkah dikerjakan berurutan, karena setiap langkah menjadi dasar langkah berikutnya.

- [ ] **L1 — Lingkungan lokal.** `docker-compose.yml` berisi postgres, redis, minio, gotenberg, mailpit. Selesai bila `docker compose up -d` sehat. *(Periksa apakah sudah ada.)*
- [x] **L2 — Kerangka NestJS.** Proyek dibuat di `backend/`.
  - [ ] Paket inti terpasang (§2). Sudah: Nest, Prisma, Zod, CASL, BullMQ, pino, S3 SDK, argon2, date-fns, throttler. Belum (dipasang saat modulnya dikerjakan): `exceljs`, `nodemailer`, Sentry, web-push, `decimal.js`.
  - [x] `ConfigModule` + validasi env dengan Zod.
  - [x] `nestjs-pino`, prefix `/api/v1`, `TZ=Asia/Jakarta`.
  - [x] Entry `main.ts` dan `worker.ts`.
  - [x] `GET /api/v1/health` dan `/api/docs` jalan.
  - Catatan: `@nestjs/config` v12 dan `@nestjs/event-emitter`/`@nestjs/bullmq` ESM-only, sedangkan Jest 30 butuh Node ≥24.9 untuk `require(esm)`. Untuk sementara `test/jest-e2e.json` mentranspilasi paket itu lewat `transformIgnorePatterns`. Health check baru liveness; cek DB/Redis ditambah setelah PrismaService (L4). Worker exit sendiri sampai BullMQ terpasang.
- [x] **L3 — Skema database.**
  - [x] `prisma/schema.prisma` mencakup **kelima ERD** di `docs/Desain-Sistem-UserFlow-ERD-LRS.md`.
  - [x] Migrasi `init`.
  - [x] Migrasi SQL mentah (§4.2).
  - [x] `seed.ts` (§4.4).
  - [x] `prisma migrate reset` berjalan bersih.
  - Catatan: Prisma 7 tidak menjalankan seed otomatis saat `migrate reset`; jalankan `npx prisma db seed` sesudahnya. Kolom `notifications.offset_days` ditambahkan karena dibutuhkan `uq_notif_once` (§4.2) tapi tidak ada di ERD 5.
- [x] **L4 — Infrastruktur bersama `src/common`.** Kerjakan sesuai urutan:
  - [x] Prisma service + soft delete. (`prisma.client` = ber-extension, `prisma.raw` = tanpa extension. Extension juga mengisi `created_by`/`updated_by` dari user sesi dan menolak UPDATE/DELETE pada model append-only. Filter soft delete tidak menjangkau relasi bersarang di `include`.)
  - [x] Auth + `GET /me`. (Sesi cookie httpOnly, CSRF double-submit, lockout, idle/absolute timeout dari `system_settings`. **2FA TOTP belum ada**: akun dengan `totp_enabled` ditolak login (501) sampai TOTP dibuat.)
  - [x] CASL + `accessibleBy`. (`accessibleWhere()`; scope `assigned` dihitung dari `tasks.entity_type` = nama tabel. Subject `ActivityLog` dipetakan ke modul `activity_logs`; hanya Direktur yang `view` (BRD §4A). Migrasi `brd_alignment`: `purchase_orders.frozen`, status PO `dalam_pembatalan`, status Deposit `dalam_pemeriksaan` (BRD §15/§34). Matriks Persediaan: Legal = Lihat (BRD §5). Konformitas diuji di `test/brd-conformance.int-spec.ts`.)
  - [x] Error filter standar (§6.3). (Optimistic locking `409` via kolom `version` **belum**: tabel belum punya kolom `version`; tambahkan bersama entitas pertama yang memakainya.)
  - [x] ActivityLogInterceptor. (Kolom `activity_logs.request_id` ditambahkan lewat migrasi `activity_log_request_id`. Prisma extension `@audited` untuk perubahan di luar request/worker belum ada.)
  - [x] Helper state machine + endpoint transitions / available-transitions. (`StateMachineController`; belum dipakai entitas nyata, diuji dengan entitas uji.)
  - [x] DocumentsModule (presigned upload, versi, links). (Port `ObjectStorage` punya dua implementasi: **S3/MinIO** bila `S3_BUCKET` diisi, selain itu **disk lokal** (`LocalObjectStorage`, folder `STORAGE_LOCAL_DIR`, default `backend/storage`, di-ignore git). Mode lokal memakai URL bertanda tangan HMAC ke `PUT|GET /api/v1/files/local/:token` (tipe, ukuran, dan masa berlaku ditegakkan, tanpa cookie sesi, tidak masuk OpenAPI); diuji unggah-unduh sungguhan di `test/local-storage.e2e-spec.ts`. Hanya untuk satu server API. S3/MinIO belum diuji ke layanan sungguhan. ClamAV dan full-text search belum.)
  - [x] `WorkingDayCalculator` + unit test (§7.3, §7.5). (Cache holidays masih di memori, belum Redis. Setting `calendar.count_starts_next_day` ada di seed tetapi belum dibaca: hari ke-1 selalu hari setelah peristiwa.)
  - [x] Script `openapi:export`. (`openapi/openapi.json` di-commit.)
  - Catatan: `src/generated/prisma` (client Prisma) di-ignore git; jalankan `npx prisma generate` setelah clone. Model `ProductionBatch` dan `InventoryBatch` sebelumnya salah nama (`…Batche`) dan sudah dibetulkan. Test: `npm test` (unit), `npm run test:int` dan `npm run test:e2e` (Testcontainers, butuh Docker).
- [ ] **L5 — CI & staging.** Pipeline §17 jalan, staging ter-deploy.
- [x] **L6 — Alur end-to-end pertama.** Klien → Produk → Proyek → upload dokumen → task dengan bukti wajib (ditolak tanpa bukti, sukses dengan bukti) → Activity Log. Lengkap dengan test e2e API.
  - Catatan: modul `clients` (+kontak), `products`, `projects` (+produk, 3 PIC berperan sesuai), `tasks` (PIC wajib, delegasi, bukti wajib = dokumen aktif tertaut `document_links.entity_type='tasks'`), `activity-logs` (log global hanya Direktur; riwayat per entitas untuk yang boleh membaca entitasnya). `TransitionService` kini memeriksa scope own/assigned pada record (`load()` mengembalikan `record`; tak boleh dibaca → 404, tak boleh diubah → 403). Diff activity log tidak lagi memuat `updatedAt/updatedBy`. Test: `test/l6-flow.e2e-spec.ts`.
  - Batasan yang disengaja: (1) status sampel `disetujui` belum ada transisinya, menunggu `sample_iterations` + BA (FR-PR-02, L7); (2) `projects.status` (aktif → produksi → selesai) menunggu modul PO, baru `intake_status` yang punya mesin; (3) task hanya boleh menempel pada `clients|products|projects`, daftar bertambah per modul; (4) belum ada Deadline Engine, jadi `deadline_id`/`is_overdue` belum terisi dan `deadline.fulfilled` belum dipublish saat task selesai; (5) alasan keterlambatan (FR-TK-03) di F3; (6) penautan bukti belum memeriksa bahwa pengunggah berhak atas task tujuan.
- [x] **L7 — Sisa Fase 1** (§18), lalu Skenario Uji 1.
  - Selesai: iterasi sampel (`POST /products/:id/samples/response`, status `disetujui` wajib BA tertaut ke produk, revisi membuka iterasi + task baru), perjanjian (+klausul, addendum berurutan, mesin TTD draft→review→menunggu_ttd→ditandatangani, perjanjian bertanda tangan hanya lewat addendum), intake "Siap Dilanjutkan" membuat task lanjutan dari `system_settings.project.intake_followup_tasks`, peringatan klien mirip (NIB/nama), pengguna & peran & izin (`/users`, `/roles`; Ops hanya mengelola PIC Teknis; sesi dicabut saat peran/izin/aktif berubah; pengaman Direktur terakhir), kalender libur (`/holidays`, cache kalkulator dibuang saat berubah), pencarian dokumen 8 kriteria BRD §29, `test/skenario-1.e2e-spec.ts`.
  - Keputusan yang mengikuti dokumen dengan tafsiran: (1) di matriks hak akses, **Setujui/Verifikasi mencakup Lihat** dan **Usulkan mencakup Lihat milik sendiri** (penyetuju harus bisa melihat recordnya); (2) isi default daftar task intake adalah asumsi perusahaan, dapat diubah di `system_settings`; (3) pemeriksaan scope pada transisi memakai izin yang dideklarasikan transisi itu (mis. `approve` untuk Direktur), bukan selalu `update`.
  - Catatan teknis: relasi nested Prisma (`include`/`some`) **tidak** tersaring soft delete otomatis, jadi `deletedAt: null` wajib eksplisit; `user_roles` bersifat soft delete dengan PK (user, role), sehingga peran yang pernah dicabut dihidupkan kembali, bukan dibuat ulang.
  - Belum: sinkron BA dengan perjanjian lewat `approval_requests` (F2); 2FA TOTP, optimistic lock. (BR-16 untuk perjanjian sudah ditegakkan lewat modul Approval, lihat langkah F2-a di bawah.)
  - Menyusul setelah L7 (di luar kotak centang): (1) **Dashboard Direktur** `GET /dashboard/director` (modul `dashboard`): angka klien/produk/proyek/tugas/perjanjian + daftar *Critical Attention*; hanya untuk yang `update Dashboard` tanpa batasan scope (Direktur), peran lain 403. Memuat hanya modul yang sudah ada; `overdueTasks` memakai `tasks.is_overdue` sehingga 0 sampai Deadline Engine (F3) mengisinya. Dashboard CS/Legal/Ops (BRD §26–28) menyusul di F5-a di bawah. (2) **Scope `assigned` tidak memberi `create`** pada data induk (`NO_CREATE_WHEN_ASSIGNED` di `common/authz/modules.ts`: klien, kontak, produk, proyek, perjanjian dan turunannya), karena aturan bersyarat `id in [...]` lolos pemeriksaan tipe tanpa record. Dokumen dan Task sengaja tidak termasuk (PIC mengunggah bukti). (3) **Data demo** `npm run db:seed:demo` (`prisma/seed-demo.ts`): satu akun per peran `<peran>@demo.local` + contoh data lewat API; butuh API berjalan, idempoten, menolak production. (4) Skema response dashboard masuk kontrak (`contracts/responses.ts`) dan `contract.e2e-spec`.
  - Selisih matriks BRD §5 yang belum diputuskan (audit izin vs BRD): CS hanya `view:own` + `submit` pada invoice (v1.1 menyebut CS melihat status dan menyampaikan invoice); Finance `manage:all` pada dokumen dan banyak `view` (v1.1: "terbatas pada modul keuangan"); belum ada pembatasan dokumen per kategori (Legal: dokumen legal, Ops: dokumen operasional); BPOM CS `manage`/Legal `verify` lebih longgar dari "koordinasi"/"pantau"; Ops hanya `view` pada surat teguran dan pengakhiran (BRD: memberi informasi); Ops `manage` komplain tidak disebut BRD; "kelola administratif/teknis" belum dibedakan per field.
- [x] **F2-a — Approval Workflow (sebagian F2).** Modul `approvals` + integrasi perjanjian.
  - Selesai: `ApprovalsService.submit/decide` dipanggil di dalam transaksi transisi entitas sumber, sehingga keputusan dan status entitas atomik. Perjanjian: `submit_review` membuka `approval_requests` (alur dari `approval_workflows`, seed: satu langkah `setujui` oleh DIR), `approve` / `request_revision` mencatat `approval_records`. **BR-16 ditegakkan**: pengusul atau pemeriksa tidak boleh memutuskan permintaan yang sama (`SELF_APPROVAL_FORBIDDEN`, `CHECKER_CANNOT_APPROVE`), peran harus cocok dengan langkah aktif (`APPROVAL_ROLE_MISMATCH`), tanpa permintaan terbuka → `APPROVAL_REQUEST_MISSING`. Pengajuan ulang membatalkan permintaan terbuka sebelumnya. `GET /approvals` (inbox: `scope=actionable|open|decided|all`, filter entitas) dan `GET /approvals/:id` (riwayat keputusan), difilter `accessibleBy`. Tab Riwayat (`/activity-logs/entity/agreements/:id`) kini mendukung perjanjian. Test: `test/approvals.e2e-spec.ts`.
  - Keputusan desain: endpoint inbox **baca-saja**; keputusan dibuat lewat transisi entitas (`POST /agreements/:id/transitions`), bukan `POST /approvals/:id/decide` + event `approval.decided` seperti §8, karena event dipublish setelah commit dan akan memisahkan keputusan dari perubahan status. Ubah bila PO/Deposit nanti butuh keputusan lintas modul.
  - Belum: alur multi-langkah (periksa → setujui) untuk perjanjian (transisi menolak `APPROVAL_STEP_PENDING`; service sudah mendukung langkah periksa), snapshot workflow per request (kini request menunjuk workflow aktif), eskalasi request tertunda (`ReminderJob`, F3), UI/endpoint kelola matriks approval, jenis transaksi selain `agreement` (menunggu modul PO, rekonsiliasi, refund, Deposit, dst.).
- [x] **F5-a — Dashboard CS, Legal, Ops (BRD v1.0 §26–28).** `GET /dashboard/cs|legal|ops`: hanya pemilik perannya atau Direktur (selain itu 403); semua query lewat `accessibleWhere`, jadi angka mengikuti hak akses. Hanya angka dari modul yang ada (klien/produk/proyek/tugas/perjanjian/approval); bagian BRD yang menunggu modulnya dikirim di `waitingModules` supaya UI tidak menampilkan nol palsu. Test: `test/role-dashboards.e2e-spec.ts`; kontrak di `contract.e2e-spec`.
- [x] **Uji e2e lintas peran.** `test/roles-journey.e2e-spec.ts`: satu perjalanan berurutan melibatkan DIR, CS, LEGAL, OPS, PIC_TEKNIS, FINANCE (klien → proyek → perjanjian → approval → TTD → penugasan → bukti → selesai) lengkap dengan penolakan per peran.
- [x] **F3-a — Deadline Engine inti (BE spec §7).** Modul `deadlines`: `computeDueDate` (murni, unit test: bulan di-clamp, Hari Kerja, mundur untuk `sebelum`, angka kosong → tanpa deadline), `DeadlineEngine` (`open` idempoten per rule+entitas, `reschedule` dengan nilai lama di `activity_logs`, `fulfil`, `fulfilIfOpen`, `fulfilByEntity`, `cancel`; tanpa tanggal peristiwa atau rule nonaktif/tanpa angka → tidak ada deadline, BR-05), `DeadlineSchedulerService` (`markOverdue`: deadline → `terlewat`, `tasks.is_overdue` dihitung sistem, dilepas bila jatuh tempo digeser; `sendReminders`: `reminder_schedules` per rule, jatuh ke jadwal default bila rule tak punya, penerima `pic`/`atasan` (`users.supervisor_id`)/`direktur`, unik `(deadline_id, offset_days, user_id)` sehingga job aman diulang). API: `GET /deadlines`, `GET /deadlines/:id`, `POST /deadlines` (hanya peristiwa yang dicatat orang: DL-06/07/08/10/11/12; peristiwa BPOM/produksi/Deposit/serah terima hanya lewat modulnya), `POST /deadlines/:id/reschedule|fulfill|cancel` (alasan wajib), `GET|PATCH /deadline-rules` (baca semua peran; ubah hanya Direktur; rule aktif wajib berangka; SLA tetap nonaktif sampai diisi), `GET /notifications`, `/unread-count`, `POST /notifications/:id/read|read-all` (milik sendiri). Task selesai (guard bukti lolos) otomatis memenuhi deadline-nya. Worker: `npm run start:worker` memasang job harian BullMQ (jam dari `system_settings.scheduler.daily_run_at`, Asia/Jakarta; diverifikasi terdaftar di Redis). Visibilitas: Direktur/OPS melihat semua; peran lain hanya deadline tugasnya atau rule yang menjadi tanggung jawab perannya. Test: `test/deadlines.e2e-spec.ts` (8), kontrak di `contract.e2e-spec`.
  - Tambahan: `GET /deadlines` menerima `dueAfter` (inklusif) bersama `dueBefore` untuk tampilan kalender FE.
  - Belum di F3: pemicu peristiwa dari modul domain (`bpom.issued`, `production.ready`, `deposit.conditions_met`, `handover.recorded`, dst. menunggu modulnya; engine siap dipanggil dari transaksi mereka), penautan/pembuatan otomatis `tasks` oleh engine, override rule dari `agreement_clauses`, alasan keterlambatan (FR-TK-03 / §23), pengiriman email/WA/push (baru in-app), UI FE (lonceng notifikasi, daftar deadline, layar aturan), modul BPOM (FR-BP-01..04). Deadline lama tidak otomatis dihitung ulang saat rule diubah (disengaja).
- [x] **F3-b — Notifikasi BPOM (FR-BP-01..04, BR-03, BR-05).** Modul `bpom` (`/bpom-notifications`: daftar, detail, buat, `PATCH` data/tanggal, `available-transitions`, `transitions`). State machine sesuai diagram: `persiapan → siap → diajukan → perbaikan|menunggu_dok|khusus → diajukan → terbit`, `tidak_lanjut` dari persiapan/siap/diajukan. Guard (422 + `reasons[]`): `mark_ready` butuh sampel produk `disetujui` (BR-03; dapat dimatikan lewat `system_settings.bpom.require_sample_approval`, default wajib) dan PIC; `submit` butuh `submitted_date`; `issue` butuh nomor, `notice_date`, dan `issued_date` (tiga tanggal terpisah, FR-BP-02). `issue` menandai pengajuan aktif produk (`products.active_bpom_id`) dan memanggil `DeadlineEngine.open('DL-01', products, notice_date)`: deadline produksi pertama = tanggal PEMBERITAHUAN + 6 bulan, bukan tanggal terbit atau input (BR-05). Koreksi `notice_date` pada notifikasi terbit menghitung ulang deadline yang sama (nilai lama di activity log). Permintaan perbaikan/dokumen tambahan membuat task tindak lanjut yang tertaut ke pengajuan (`tasks.entity_type = 'bpom_notifications'`, FR-BP-04). Pengajuan baru otomatis membuat task untuk PIC (sekaligus memberi akses scope `assigned`); mengganti PIC memindahkan task terbuka ke PIC baru. Satu produk boleh punya banyak pengajuan, tetapi tidak dua yang berjalan bersamaan (`BPOM_OPEN_EXISTS`; asumsi, perlu konfirmasi). Hak akses: CS dan Ops mengelola, PIC Teknis hanya yang ditugaskan (tidak bisa membuat), Direktur dan Legal hanya memantau, Finance tanpa akses. Dashboard: CS `productsInBpom` + daftar; Legal `openDeadlines`, `overdueDeadlines`, `firstProductionNear` (jendela dari `dashboard.deadline_warning_days`, default 60) + daftar deadline. Test: `test/bpom.e2e-spec.ts` (11), kontrak di `contract.e2e-spec`.
  - Selisih dokumen yang diputuskan: PRD FR-BP-02 menyebut terbit ditolak bila nomor atau tanggal pemberitahuan kosong, state diagram menambah `issued_date`; yang dipakai adalah diagram (lebih ketat, mencakup keduanya). Belum: penutupan DL-01 saat produksi pertama dimulai (`production.started`, menunggu modul produksi), `bpom_po_id` baru divalidasi tetapi PO jenis `bpom` belum bisa dibuat (menunggu modul PO), unggah dokumen hasil BPOM ke pengajuan memakai tautan dokumen umum (belum ada layar), UI FE.
- [x] **F2-b — Purchase Order (FR-PO-01..06, BR-06, BR-14; sebagian F2).** Modul `purchase-orders` (`/purchase-orders`: buat, daftar, detail, `PATCH`, `GET :id/commitment`, item `POST|PATCH|DELETE :id/items`, `POST :id/stages`, `available-transitions`, `transitions`). Migrasi `po_verification`: kolom `legal_verified_by/at` dan `ops_verified_by/at`, status `dalam_pembatalan` masuk CHECK, CHECK persen 0–100, `total_value >= 0`, `qty_ordered > 0`, `tolerance_pct` 0–100, dan unique parsial `uq_production_stage_no` (satu nomor tahap per PO Induk).
  - State machine (`purchase-orders.state.ts`, sesuai diagram): `draft → verifikasi → menunggu_approval → menunggu_ttd_klien → aktif → selesai`, plus `aktif → dalam_pembatalan → batal` dan `batal` dari draft. Guard (422 + `reasons[]`): `submit` butuh item/harga/total, dan PO Parsial butuh Induk yang dapat dipakai (`PARENT_PO_REQUIRED`, `PARENT_PO_NOT_USABLE`); `verify_ok` butuh verifikasi Legal dan Ops sesuai `system_settings.po.required_verifications` (FR-PO-05); `client_signed` butuh tanggal TTD klien dan dokumen PO bertanda tangan (FR-PO-06); `complete` untuk Induk butuh sisa komitmen 0 dan semua Parsial selesai. Revisi mengembalikan PO ke draft dan menggugurkan verifikasi lama. Persetujuan lewat Approval Workflow (BR-16), keputusan batal hanya Direktur dengan alasan.
  - Komitmen: `GET :id/commitment` menghitung total qty Induk, rencana tahap, dan sisa komitmen yang berkurang per PO Parsial; PO Parsial tidak boleh melebihi sisa (BR-06, FR-PO-03/04). Pembatalan Induk membekukan tahap dan menolak PO Parsial baru (`frozen`, BR-14). Total PO dihitung sistem sebagai desimal; default `deposit_pct` 30, `dp_pct` 50, `tolerance_pct` 10 diambil dari `system_settings` (`po.default_*`), bukan konstanta. PO `bpom`/`desain` hanya berisi nilai total.
  - Hak akses: CS membuat dan mengubah, Legal/Ops memverifikasi, Direktur menyetujui dan memutuskan pembatalan, Finance hanya melihat, PIC Teknis tanpa akses. Test: `test/purchase-orders.e2e-spec.ts` (8 skenario, termasuk penolakan per aturan dan per peran).
  - Data demo: `npm run db:seed:demo` kini juga membuat 3 PO contoh (draft, menunggu verifikasi, PO Induk 4 tahap × 5.000 pcs) bila klien demo belum punya PO.
  - Catatan verifikasi: `npm run typecheck` lulus; e2e PO belum dijalankan ulang di sesi ini (Docker/Testcontainers tidak tersedia), jalankan `npm run test:e2e` sebelum merge. `openapi/openapi.json` sudah diekspor ulang.
  - Belum: `PO Tambahan` sebagai jenis tersendiri belum dibedakan dari alur umum, pemicu deadline dari PO (mis. DL pelunasan dan Deposit), Deposit/invoice dari PO Induk (menunggu modul keuangan), `production`/pengiriman yang menandai item diserahkan (guard `ITEMS_NOT_DELIVERED` siap), penautan `bpom_po_id` BPOM ke PO jenis `bpom` (belum diuji), UI FE.
- [x] **F3-c — Penyebab keterlambatan (FR-TK-03, BRD §23) dan PO di dashboard.** Tugas: `GET /delay-reasons` (11 kategori seed + pihak penyebab klien/perusahaan/eksternal, "Lainnya" wajib catatan) dan `PUT /tasks/:id/delay-reason` (`delayReasonId: null` menghapus). Transisi `wait_client`, `wait_internal`, `request_revision` ditolak 422 `DELAY_REASON_REQUIRED` / `DELAY_NOTE_REQUIRED` bila penyebab belum ada; `resume` (kembali ke `proses`) melepas penyebab, riwayatnya tetap di `activity_logs`. Task final (`selesai`/`batal`) menolak perubahan penyebab. Filter `GET /tasks?needsDelayReason=true` menampilkan task terlambat atau menunggu yang belum punya penyebab. Dashboard Direktur: `counts.activePurchaseOrders`, `delayByParty` (klien/perusahaan/eksternal/tanpaPenyebab) dan *Critical Attention* jenis `po_decision` (PO menunggu approval atau keputusan pembatalan). Dashboard CS: `posAwaitingClient` + daftar `awaitingPo` (PO menunggu TTD klien). Dashboard Legal: `posToVerify` + daftar (PO di `verifikasi` yang belum diverifikasi Legal). Item terkait dihapus dari `waitingModules`. Test: `test/delay-reasons.e2e-spec.ts` (3), `test/dashboards-po-delay.e2e-spec.ts` (2).
- [x] **Direktori PIC.** `GET /users/directory?role=` (izin `read Task`, yang dimiliki semua peran) mengembalikan `id`, `name`, `roles` akun aktif tanpa email/telepon, supaya Legal/CS bisa memilih PIC proyek tanpa izin `read User`. Hanya memberi pilihan di UI; siapa boleh menunjuk siapa tetap diperiksa endpoint yang menerima PIC. Test: `test/users-directory.e2e-spec.ts`.
- [x] **Laporan dan ekspor Excel (BRD §36 no. 12; RP-01..04, RP-10).** `GET /reports` (katalog menurut peran + daftar laporan yang menunggu modulnya), `GET /reports/:code` (pratinjau berhalaman), `GET /reports/:code/export` (berkas `.xlsx` lewat `exceljs`: sheet data dengan judul beku + filter, sheet `Info` berisi asal, waktu, pembuat, filter). Sinkron, bukan job async (data masih kecil; batas 50.000 baris, lebih dari itu 400). Hak per laporan di `reports.catalog.ts` mengikuti kolom Pengguna PRD: RP-01 semua peran kecuali PIC Teknis (selain Direktur/Ops hanya tugas miliknya, difilter di query), RP-02 dan RP-10 Direktur, RP-03 Direktur dan CS, RP-04 Direktur dan Legal. RP-10 hanya tabel yang di-whitelist; id keluar sebagai string, Decimal sebagai string. Setiap ekspor dicatat di `activity_logs` (`report.exported`). **Belum:** RP-05..09 (butuh modul invoice, Deposit, produksi, persediaan, komplain), ekspor PDF, ekspor async lewat worker. Test: `test/reports.e2e-spec.ts` (5).
- [x] **Matriks approval sebagai konfigurasi (`/approval-workflows`).** `GET` (alur + langkah + jumlah permintaan berjalan + daftar peran), `POST`, `PUT /:id` (ganti langkah). Hanya Direktur yang menulis. Aturan: minimal satu langkah `setujui`, nilai maksimum tidak boleh di bawah minimum, rentang nilai alur aktif untuk jenis transaksi yang sama tidak boleh bertumpuk (`WORKFLOW_RANGE_OVERLAP`), langkah alur yang dipakai permintaan berjalan terkunci (`WORKFLOW_IN_USE`; mode, rentang, dan status aktif tetap boleh diubah), perubahan tercatat before/after di `activity_logs`. Jenis transaksi saat ini `agreement` dan `po`; jenis baru ditambah bersama modulnya. Tidak ada hapus, nonaktifkan saja. Aturan deadline/SLA memakai endpoint yang sudah ada (`PATCH /deadline-rules/:id`). Test: `test/approval-workflows.e2e-spec.ts` (5).
  - Belum: penyebab wajib otomatis untuk task yang terlambat (hanya disarankan di UI dan dihitung di `tanpaPenyebab`, karena status "Terlambat" dihitung sistem dan tidak ada transisi yang bisa diblokir), penyebab untuk `production_records` (menunggu modul produksi), laporan RP-01 per penyebab.
- [x] **F2-c — Permintaan invoice, invoice, pembayaran (FR-FN-01..03, BR-11, BR-19; sebagian F2).** Modul `finance` (`/invoice-requests`, `/invoices`, `/payments`, masing-masing dengan `available-transitions` dan `transitions`). Tidak ada migrasi: tabel dan CHECK dari L3 sudah cukup.
  - Alur: CS (`submit InvoiceRequest`) membuat permintaan (PO, jenis dari 8 jenis BRD, nilai, dasar tagihan) → Finance (`update InvoiceRequest`) `start_review` atau `return` (alasan wajib; pengusul diberi notifikasi) → `POST /invoices` menerbitkan invoice dari permintaan (`create Invoice`, penerbit wajib peran FINANCE, nomor dari `system_settings.invoice.number_format` per tahun dengan advisory lock, nilai diambil dari permintaan bukan dari input) → `send` (mencatat `sent_to_client_date`) → pembayaran: Finance menginput (`create Payment`, bukti boleh menyusul lewat `PATCH`), lalu `verify` atau `reject` (alasan wajib). Pembatalan invoice: `cancel` butuh `approve Invoice` (hanya Direktur), beralasan, dan ditolak bila sudah ada pembayaran yang belum ditolak.
  - Aturan (422 + `reasons[]`): PO harus `aktif` dan tidak dibekukan (`INVOICE_PO_NOT_ACTIVE`); Deposit hanya untuk PO Induk, nilainya persis `deposit_pct` PO (`DEPOSIT_ONLY_MASTER_PO`, `DEPOSIT_AMOUNT_MISMATCH`) dan hanya satu (`DEPOSIT_ALREADY_REQUESTED`); uang muka dan pelunasan tidak untuk PO Induk (`STAGE_INVOICE_NOT_ON_MASTER_PO`, BR-11) dan totalnya, termasuk permintaan terbuka, tidak melebihi nilai PO (`INVOICE_EXCEEDS_PO`); terbit butuh dasar tagihan (`BILLING_BASIS_REQUIRED`); pembayaran tidak melebihi sisa tagihan termasuk yang menunggu verifikasi (`PAYMENT_EXCEEDS_OUTSTANDING`); verifikasi butuh bukti (`PAYMENT_PROOF_REQUIRED`) dan tidak boleh melewati nilai invoice (`PAYMENT_EXCEEDS_INVOICE`).
  - Status dihitung sistem: verifikasi pembayaran menghitung ulang `paid_amount`, `outstanding`, dan status invoice (`sebagian`/`lunas`) dalam transaksi yang sama, dengan `SELECT … FOR UPDATE` pada invoice. Tidak ada transisi manual ke `sebagian`/`lunas` (`invoiceStatusAfterPayments` di `finance.state.ts`, diuji unit). `isOverdue` pada respons invoice dihitung dari `due_date` dan filter `?overdue=true`; nilai `terlambat` di CHECK tidak dipakai sebagai status tersimpan.
  - Deposit (BR-11): invoice jenis `deposit` yang terbit membuat baris `deposits` berstatus `ditagih`; saat invoice lunas menjadi `diterima` (`received_date` = tanggal pembayaran). Deposit tidak pernah menjadi pembayaran tahap.
  - Keputusan yang mengikuti tafsiran: (1) **Finance memverifikasi dengan izin `update Payment`**; sel `V` Ops pada matriks Invoice/Pembayaran tidak dipakai di sini karena FR-FN-03 menyebut Finance; (2) `draft` pada diagram invoice dilebur ke tahap permintaan (`diajukan`/`diperiksa`), invoice langsung lahir `terbit`; (3) CS hanya `view:own` sehingga tidak membaca invoice, tetapi permintaannya membawa `invoice { id, invoiceNo, status }`; kirim ke klien dan input pembayaran dilakukan Finance; (4) pembatalan invoice memakai izin `approve` Direktur, bukan alur `approval_requests`; (5) tidak ada pemisahan penginput dan pemverifikasi pembayaran (BR-16 hanya untuk approval).
  - Test: `src/modules/finance/finance.state.spec.ts` (11), `test/finance.e2e-spec.ts` (8, termasuk kecocokan respons dengan kontrak). Riwayat per record (`/activity-logs/entity/invoice_requests|invoices|payments/:id`) tersedia.
- [x] **F2-d — Deposit (FR-FN-04/06/07, BR-11/12/13, DL-04).** Modul `deposits`: `GET /deposits` (filter `status`, `masterPoId`, `clientId`, `refundOverdue`), `GET /deposits/:id` (termasuk `settlement`: komitmen, invoice belum lunas, permintaan terbuka), `GET :id/available-transitions`, `POST :id/transitions`, `POST :id/commitment` (hanya Mgr Ops, tanggal peristiwa), `POST :id/transfers` (bukti transfer pengembalian → `finance_transactions`). Baris Deposit tetap dibuat oleh invoice Deposit (F2-c).
  - State machine (`deposits.state.ts`): `diterima` —`hold`→ `ditahan` (PO Induk aktif dan ada PO Parsial berjalan) —`mark_ready`→ `siap_kembali` (BR-12: komitmen dicatat, semua invoice PO Induk + Parsial lunas/batal, tak ada permintaan invoice terbuka; membuka DL-04 dari tanggal peristiwa terakhir antara komitmen dan pembayaran terverifikasi, mengisi `refund_due_date`, mengajukan approval `deposit_refund`). `siap_kembali`: `approve_refund` (Direktur) / `reject_refund` (kembali `ditahan`, DL-04 dibatalkan) / `refund` (butuh persetujuan **dan** bukti transfer; menutup DL-04). `ditahan` —`start_review`→ `dalam_pemeriksaan` hanya bila PO Induk `dalam_pembatalan`/`batal`; di sana `legal_check` (Legal) lalu Direktur `decide_forfeit` (`hak_perusahaan`), `decide_other` (`penyelesaian_lain`), `decide_refund`, atau `reject_check`/`reject_decision` (kembali `ditahan`). **Tidak ada jalan `ditahan → hak_perusahaan`** (BR-13); keputusan wajib beralasan.
  - Approval: dua alur baru di `approval_workflows` (seed, konfigurasi): `deposit_refund` (1 langkah Direktur) dan `deposit_decision` (periksa Legal → setujui Direktur, berurutan). BR-16 ditegakkan `ApprovalsService` (pengusul tidak boleh memutuskan; peran harus cocok langkah).
  - Interpretasi: (1) `decide_refund` menuju `siap_kembali`, bukan langsung `dikembalikan` seperti diagram, karena pengembalian butuh bukti transfer (dicatat lewat `/transfers` lalu `refund`); (2) `refund` hanya sebesar nilai Deposit penuh, selisih/potongan lewat `penyelesaian_lain`; (3) pemicu "produksi tahap berjalan" didekati dengan ada PO Parsial `aktif`/`selesai` karena modul produksi belum ada; (4) peran Ops memegang izin `approve Deposit` di matriks, tetapi keputusan ditolak `APPROVAL_ROLE_MISMATCH` (langkah milik Direktur), jadi FE perlu menyembunyikan tombolnya untuk Ops; (5) event `deposit.conditions_met` dicatat sebagai activity log, belum event bus.
  - Test: `test/deposits.e2e-spec.ts` (6, termasuk negatif BR-12/13, peran, dan riwayat) dan `deposits.state.spec.ts` (5). `activity-logs` mendukung `deposits`.
  - Belum (sisa F2-d): event `payment.verified` untuk produksi/serah terima (prasyarat uang muka dan pelunasan), deadline jatuh tempo invoice, notifikasi email, invoice PDF (Gotenberg), laporan RP-05..07, UI FE.
- [x] **F2-d — Rekonsiliasi (FR-FN-05, BR-16).** Modul `reconciliations`: `GET /reconciliations` (filter `status`, `reconType`, `poId`, `depositId`), `GET /:id`, `POST` (draft), `PATCH /:id` (hanya draft), `POST /:id/settlement` (tanggal selesai + bukti), `GET :id/available-transitions`, `POST :id/transitions`. Status `draft → menunggu_approval → disetujui → selesai` (aksi `submit`, `approve`/`reject`, `settle`); penolakan kembali ke draft dan wajib bercatatan. `qtyDiff` dihitung sistem (aktual − awal); klien tidak bisa mengirim `status`, `qtyDiff`, `settledDate`, atau approval. Pengajuan butuh dasar hitung, nilai penyesuaian > 0, arah selisih sesuai jenis (`kurang`/`lebih`), dan Deposit untuk jenis `deposit`. Approval memakai workflow `reconciliation` (seed: satu langkah Direktur; konfigurasi). Jenis `refund`/`rebate`/`biaya_tambahan` membuat `finance_transactions` berbukti saat penyelesaian; `kurang`/`lebih`/`deposit` hanya penyesuaian tanpa transaksi uang. Deposit harus milik PO Induk dari PO itu, Batch harus berasal dari PO itu.
  - Asumsi: matriks "Deposit & Reconciliation" memberi Ops `V+S` tanpa `K`, jadi Ops tidak bisa membuat rekonsiliasi (UAT-11 menyebut Ops mengusulkan); pengusul adalah CS/Finance, langkah setujui milik Direktur, dan BR-16 tetap ditegakkan `ApprovalsService`. Toleransi ±10% per item PO belum dihitung otomatis; penyebab (jenis) dipilih pengusul.
  - Belum: pembuatan otomatis dari produksi/serah terima (menunggu modul Produksi). UI FE sudah ada (FE spec §18).
- [x] **Tanda tangan elektronik internal + QR (tambahan F2).** Modul `documents`: `GET/PUT /signatures/me` (gambar tanda tangan PNG tersimpan per pengguna, maks 200 KB), `GET /documents/:id/signatures`, `POST /documents/:id/signatures` (`imagePng?`, `reason?`), dan publik `GET /verify/signatures/:token` (throttle 60/menit). Menandatangani membuat **versi dokumen baru**: `pdf-lib` menambahkan/melanjutkan halaman "Lembar Tanda Tangan Elektronik" (8 kotak per lembar: gambar, nama, peran, waktu WIB, alasan, QR, awalan token), versi asli tetap utuh. Tabel `user_signatures`, `document_signatures` (hash sumber dan hasil, `verify_token` unik). Aturan: hanya peran di `system_settings` `signature.allowed_roles` (default DIR, LEGAL, OPS), hanya PDF (`SIGN_ONLY_PDF`), satu kali per pengguna per versi terbaru (`ALREADY_SIGNED`), dokumen harus terlihat oleh penandatangan. Verifikasi menghitung ulang SHA-256 versi tersimpan (`sesuai`/`berubah`/`tidak_dapat_diperiksa`). QR menunjuk `${APP_PUBLIC_URL}/verifikasi/:token` (env baru `APP_PUBLIC_URL`).
  - Asumsi: ini tanda tangan internal **tidak tersertifikasi**; klien tetap menandatangani di luar aplikasi lalu berkasnya diunggah; belum ada tautan tanda tangan untuk klien.
- [x] **F4-a — Kesiapan produksi (FR-OP-01/02, BR-04, BR-07, DL-02/DL-03).** Modul `production`: `GET /production-records` (filter `status`, `poId`, `productId`, `clientId`), `GET /:id` (checklist, ringkasan, deadline), `POST` (`poItemId` atau `poId` untuk semua item), `POST :id/refresh`, `PUT :id/readiness/:checkId`, `GET :id/available-transitions`, `POST :id/transitions`. Satu catatan per item PO (unique parsial `uq_production_records_po_item`); hanya PO `aktif` dan bukan PO Induk (produksi lewat PO Sekaligus/Parsial). Checklist disalin dari template aktif `work_type='produksi'` (default `PRODUKSI_STANDAR`, 8 prasyarat BRD §12).
  - Prasyarat otomatis dihitung sistem dari modul lain (idempoten, saat dibuka/refresh/transisi): `po.activated` (PO aktif/selesai), `bpom.issued` (BPOM `terbit`, tanggal = `issued_date`), `sample.approved` (sampel disetujui, tanggal = respons klien), `payment.verified` (semua invoice `uang_muka` PO lunas; PO tanpa DP dianggap terpenuhi). Tidak bisa dicentang manual (`READINESS_AUTO_ONLY`).
  - Prasyarat manual (dokumen produksi, jadwal) oleh Mgr Ops/PIC: tanggal peristiwa wajib dan tidak di masa depan, bukti wajib bila template mewajibkan. `inventory.*` (bahan awal, kemasan): lihat F4-c bagian 2 di bawah; dihitung otomatis bila produk punya BOM untuk jenis itu, selain itu manual.
  - State machine `menunggu → siap` (`mark_ready`, guard BR-07: tiap prasyarat wajib yang kurang menjadi satu alasan; PO harus aktif; kemasan khusus butuh desain `disetujui` + biaya disetujui, BR-04) dan `siap → menunggu` (`revert`, catatan wajib, membatalkan deadline). `mark_ready` mengisi `ready_at` = tanggal prasyarat terakhir terpenuhi, membuka DL-02 (PO Sekaligus) atau DL-03 (PO Parsial) 30 Hari Kerja dari tanggal itu, dan menandai item PO `siap`. Checklist terkunci selama `siap`.
  - Hak akses: matriks `production` (Ops `K`, PIC `K*`, lainnya lihat, Finance tidak). Test: `production.state.spec.ts` (5) dan `test/production.e2e-spec.ts` (4).
  - Belum (F4 berikutnya): persediaan/alokasi, UI FE untuk Batch/QC. (Batch, QC, retained sample, penutupan DL-01, dan rekonsiliasi otomatis sudah ada di F4-b.)
- [x] **F4-b — Batch, QC, retained sample (FR-OP-03/04, FR-QC-01/02, BR-08, BR-09).** Modul `production` (lanjutan). **Batch** `production-batches`: `GET` (filter `status`, `productionRecordId`, `poId`, `productId`, `clientId`, `q` nomor Batch), `GET :id`, `POST` (`productionRecordId`, `batchNo` unik, `qtyPlanned`, `productionDate?`; hanya bila item PO `siap`/`produksi`, BR-07), `PATCH` (rencana hanya saat `menunggu`; `qtyActual`/`deviationNotes` hanya saat `produksi`/`tertunda`), `PUT :id/delay-reason` (penyebab dari `delay_reasons`, "Lainnya" wajib catatan), `POST :id/excess-approval` (bukti persetujuan klien atas kelebihan qty, BR-08; hanya bila memang ada kelebihan), `GET :id/available-transitions`, `POST :id/transitions`. State machine Batch: `menunggu → produksi` (`start`; guard item siap, PO aktif, tanggal produksi diisi), `produksi ↔ tertunda` (`delay` butuh penyebab, `resume` menghapusnya), `produksi → selesai` (`finish`; qty aktual wajib), `selesai → menunggu_qc` (`submit_qc`; membuat QC percobaan 1). `start` pertama memindahkan item produksi `siap → produksi`, status item PO `produksi`, dan menutup **DL-01** produk (peristiwa produksi pertama). **QC** `qc-records`: `GET`, `GET :id`, `PATCH` (tanggal, hasil, `resultDocId`; hanya `menunggu`/`pemeriksaan`) + transisi `start`, `pass` (tanggal + hasil + dokumen wajib), `fail` (tanggal + hasil), `recheck` (catatan wajib; membuat percobaan N+1, Batch kembali `menunggu_qc`, riwayat utuh). `pass` → Batch `lulus`; `fail` → Batch `gagal`. Bila semua Batch `lulus` dan produksi sudah `selesai`, item produksi menjadi `lulus` dan item PO `siap_serah` (BR-09; Batch tanpa lulus QC tidak membuat item siap). **Retained sample** `retained-samples`: `GET`, `GET :id`, `POST` (`batchId`, `qty`, `retainUntil` setelah hari ini, `locationId?`; Batch harus sudah selesai diproduksi), `PATCH`. **Produksi selesai** (`production-records/:id/transitions` `finish_production`, `produksi → selesai`; guard: minimal satu Batch dan tidak ada Batch `menunggu`/`produksi`/`tertunda`): mengisi `actual_finish`, menutup DL-02/DL-03, status item PO `qc`, dan bila qty aktual (Batch `selesai`/`menunggu_qc`/`lulus`) < qty PO membuat **draft rekonsiliasi jenis `kurang`** (idempoten) dan memberi notifikasi CS + Finance (FR-OP-04). `GET /production-records/:id` kini memuat `batches` dan `quantities` (`ordered`, `planned`, `actual`, `shortage`, `excess`, `tolerancePct`, `outsideTolerance`, `excessApproved`). Skema: `production_batches.delay_reason_id`, `delay_note`. Hak akses: matriks `production` dan `qc` (Ops `K`, PIC `K*`, lainnya lihat, Finance tidak). Test: `batches.state.spec.ts` (4), `test/batches.e2e-spec.ts` (3).
  - Asumsi: persetujuan kelebihan qty dicatat Mgr Ops (CS hanya baca di modul produksi); `actual_finish` memakai tanggal hari ini saat transisi (belum ada input tanggal); kelebihan qty tidak otomatis memblokir QC.
  - Belum: pengingat berakhirnya masa simpan retained sample (FR-QC-02, P1), lokasi retained sample dari modul persediaan (kolom `location_id` sudah ada, belum ada modul lokasi), UI FE Batch/QC.
- [x] **F4-c (bagian 1) — Persediaan: master, lot, transaksi, alokasi (FR-IN-01..04, BR-17).** Modul `inventory`. **Master:** `/suppliers`, `/inventory/locations`, `/raw-materials`, `/packaging-items` (`GET` daftar/detail, `POST`, `PATCH`; kode unik; kemasan khusus klien wajib `clientId` + `productId` milik klien itu, CHECK di database). Daftar/detail item memuat `stock` = `physical` (semua lot), `allocated`, `available` (hanya lot lulus mutu dan belum kedaluwarsa, setelah dikurangi alokasi). **Lot** `/inventory/lots`: `GET` (filter `itemType`, `itemId`, `qualityStatus`, `locationId`, `expiringInDays`, `q` nomor lot), `GET :id` (memuat `qtyAvailable` = fisik − teralokasi, `isExpired`), `POST` = **penerimaan** (membuat lot berstatus `karantina` + transaksi `masuk`; nomor lot supplier unik per item, tanggal terima tidak di masa depan, kedaluwarsa setelah tanggal terima), `GET :id/available-transitions`, `POST :id/transitions`. State machine mutu: `karantina → lulus` (`release`; ditolak bila sudah kedaluwarsa), `karantina|lulus → ditolak` (`reject`, catatan wajib, alokasi harus dilepas dulu), `karantina|lulus → kedaluwarsa` (`mark_expired`; hanya bila tanggal kedaluwarsa sudah tercapai dan tanpa alokasi aktif). **Transaksi** `/inventory/transactions`: `GET` (filter lot, jenis, PO, Batch produksi) dan `POST` (satu-satunya jalur mengubah stok; mengembalikan lot dengan saldo baru). Jenis: `masuk`/`retur` (+), `keluar`/`pakai`/`rusak`/`kedaluwarsa` (−), `penyesuaian` (bertanda; alasan + dokumen bukti wajib), `pindah` (lokasi tujuan wajib; saldo tidak berubah). `keluar`/`pakai` hanya dari lot `lulus` yang belum kedaluwarsa; `pakai` wajib mencatat Batch produksi atau PO (PO diturunkan dari Batch) dan **menghabiskan alokasi PO itu lebih dulu**; `kedaluwarsa` hanya setelah lot ditandai kedaluwarsa. Saldo diperbarui di transaksi database yang sama dengan `SELECT … FOR UPDATE` pada lot; saldo tidak boleh negatif dan fisik tidak boleh turun di bawah teralokasi (CHECK `ck_inventory_batches_qty` + guard `STOCK_INSUFFICIENT`/`STOCK_ALLOCATED`). `qty_on_hand`/`qty_allocated` tidak diterima dari klien (DTO `strict`). **Alokasi** `/inventory/allocations`: `GET`, `GET :id`, `POST` (hanya lot lulus, belum kedaluwarsa, PO aktif, qty ≤ tersedia), `POST :id/release` (melepas alokasi aktif). Alokasi mengurangi *tersedia*, bukan *fisik*. Hak akses: matriks `inventory` (Ops `K`, PIC `L*`, lainnya lihat). Test: `lot.state.spec.ts` (3), `test/inventory.e2e-spec.ts` (4).
  - Selisih kode vs dokumen: spec §10 menyebut 10 jenis transaksi, ERD dan CHECK database hanya 9 (`masuk, keluar, pakai, retur, penyesuaian, rusak, kedaluwarsa, pindah, opname`); yang dipakai adalah 9 itu. `opname` hanya akan dibuat dari persetujuan stock opname (bagian 2) dan ditolak di `POST /inventory/transactions`. Arti `retur` di sini: pengembalian ke stok (+); retur ke supplier dicatat sebagai `keluar`.
  - Asumsi: penyesuaian manual belum lewat approval (matriks approval persediaan belum diputuskan, BRD XV.1); wajib alasan + bukti.
- [x] **F4-c (bagian 2) — BOM, material-check, Purchase Request, stock opname, peringatan (FR-IN-05..07).** Di modul `inventory`.
  - **BOM** `GET/PUT /products/:id/bom` (`PUT` mengganti seluruh daftar; item harus ada, tidak ganda, satuan = satuan master, kemasan `pcs`; scope produk dicek di query).
  - **Material-check** `GET /purchase-order-items/:id/material-check`: per baris BOM dihitung kebutuhan (qty BOM × qty PO − alokasi yang sudah terpakai), fisik, teralokasi ke item ini, bebas (lot lulus, belum kedaluwarsa), karantina, dipesan (PR disetujui/dipesan), diusulkan (PR draft/diajukan), kekurangan. Status baris: `siap_digunakan`, `tersedia`, `menunggu_penerimaan`, `tidak_cukup`, `perlu_pembelian`; status PO item = yang terburuk; `bom_belum_ada` bila produk tanpa BOM. `suggestedPurchaseRequest` siap dikirim ke `POST /purchase-requests` untuk baris yang belum punya PR. **Asumsi arti status** (spec hanya menyebut nama): `tidak_cukup` = kurang dan sudah ada usulan PR yang belum final; `perlu_pembelian` = kurang dan belum ada PR sama sekali.
  - **Purchase Request** `/purchase-requests` (`GET`, `GET :id`, `POST`, `PATCH` hanya draft, transisi): `draft → diajukan → disetujui → dipesan → diterima`, `reject → draft`, `cancel → batal` dari status mana pun sebelum diterima (alasan wajib). Nomor `PR-YYYY-NNNNN` (advisory lock). Persetujuan lewat Approval Workflow `purchase_request` (BR-16 ditegakkan `ApprovalsService`). `receive` butuh catatan (mis. nomor surat jalan); stok tetap dicatat lewat penerimaan lot, belum ada tautan PR ke lot.
  - **Stock opname** `/stock-opnames` (`GET`, `GET :id`, `POST`, `PUT :id/counts`, transisi): `POST` mengambil snapshot semua lot bersaldo (per lokasi atau semua; lot yang ikut opname lain yang belum selesai ditolak). Selisih = hasil hitung − saldo sistem, dihitung sistem. `complete_count` (draft → dihitung, semua baris harus dihitung) mengajukan approval `stock_opname`; `approve` menerapkan setiap selisih sebagai transaksi `opname` pada `StockService` (satu-satunya pembuat jenis ini); `reject` kembali ke draft dan menyegarkan saldo sistem. Guard `approve`: saldo lot berubah sejak snapshot (`OPNAME_STALE`) dan hasil hitung di bawah qty teralokasi (`OPNAME_BELOW_ALLOCATED`). Migrasi menambah `stock_opname.approval_request_id` dan unique `(stock_opname_id, inventory_batch_id)`.
  - **Peringatan** `GET /inventory/alerts[?type=]` dihitung saat diminta: `below_min` (tersedia < `min_stock`), `insufficient_for_plan` (PO aktif, item `menunggu`, rencana produksi dalam `inventory.plan_horizon_days`, material-check `perlu_pembelian`/`tidak_cukup`), `expiring_soon` (`inventory.expiry_warning_days`), `expired_with_stock`, `unused_special_packaging` (kemasan khusus bersaldo tanpa PO aktif untuk produknya). Dua angka itu ada di `system_settings` (asumsi 30 hari, perlu konfirmasi Ops).
  - **Hak akses (asumsi, BRD XV.1 belum memutuskan matriks approval persediaan):** Direktur diberi `approve` di modul `inventory` (matriks seed `L+S`) untuk PR dan opname; Ops mengusulkan. Ini mengubah baris Persediaan BRD §5 (Direktur "Lihat") dan `test/brd-conformance.int-spec.ts` disesuaikan. Alur approval `purchase_request` dan `stock_opname` di-seed satu langkah Direktur, dapat diubah lewat konfigurasi. Database dev perlu `prisma migrate deploy` + `prisma db seed` agar izin dan alur baru berlaku.
  - Test: `purchase-request.state.spec.ts` (3), `stock-opname.state.spec.ts` (3), `test/inventory-planning.e2e-spec.ts` (6, termasuk kasus yang ditolak).
  - **Checklist kesiapan `inventory.*` otomatis** (`ProductionService`): `inventory.raw_material_allocated` dan `inventory.packaging_allocated` dihitung sistem bila produk punya BOM untuk jenis item itu. Terpenuhi bila untuk setiap baris BOM jenis tersebut alokasi **aktif** ke item PO sudah menutup kebutuhan (qty BOM × qty PO − yang sudah terpakai); tanggal terpenuhi = alokasi terakhir dibuat. Stok yang hanya "tersedia" tetapi belum dialokasikan, atau lot karantina, belum cukup. Prasyarat otomatis ditolak bila dicentang manual (`READINESS_AUTO_ONLY`, `canSetManually=false`). **Tanpa BOM** jenis itu kebutuhan tidak bisa dihitung, sehingga prasyarat tetap manual (asumsi). Dihitung ulang saat detail dibuka atau `refresh`, selama status masih `menunggu`; setelah Siap Produksi tidak berubah (sama seperti prasyarat otomatis lain). Test: kasus ketujuh di `test/inventory-planning.e2e-spec.ts`.
  - **Blokir proses lanjut saat bahan BOM kurang** (`materialShortages` di `production.util.ts`): selama alokasi aktif ke item PO belum menutup kebutuhan sebuah bahan/kemasan BOM, `mark_ready` (Siap Produksi), `start` Batch, dan `resume` Batch ditolak dengan `MATERIAL_SHORTAGE`, satu alasan per bahan ("Bahan RM-1 Gliserin kurang 5 kg; tunggu stok diisi ulang, luluskan mutunya, lalu alokasikan ke PO ini"). Tombol di UI otomatis nonaktif dengan alasan itu (dari `available-transitions`). Terbuka lagi setelah stok diterima, diluluskan, dan dialokasikan. Produk tanpa BOM tidak diblokir (kebutuhan tidak dapat dihitung). Test: `batches.state.spec.ts`, `production.state.spec.ts`, e2e `batches` dan `inventory-planning`.
  - **Job harian peringatan stok** (`InventoryAlertsService`, dipanggil `SchedulerProcessor` setelah job deadline; kegagalannya tidak menggagalkan job deadline): menghitung `alerts()` tanpa pembatasan scope, lalu membuat notifikasi in-app untuk semua Manager Operasional aktif dengan pesan `<jenis peringatan>: <detail>`. `entity_type` notifikasi: `inventory_batches` (lot), `raw_materials`/`packaging_items` (item), `purchase_order_items` (rencana produksi). Idempoten: peringatan yang sama (jenis + objek) tidak dikirim ulang ke orang yang sama dalam `inventory.alert_renotify_days` (default 7 hari, asumsi); yang masih berlaku diingatkan lagi setelah jeda, yang sudah tidak berlaku tidak dikirim. Notifikasi hanya untuk Ops (FR-IN-07 menyebut dashboard Mgr Ops); Direktur/CS tidak menerimanya. Test: kasus kedelapan `test/inventory-planning.e2e-spec.ts`; DI worker diperiksa dengan membuat application context `WorkerModule`.
  - Dashboard Ops (`GET /dashboard/ops`) memuat `stockAlerts` (`critical`, `warning`, `items` maks. 8, kritis dulu) dari `PlanningService.alerts` sesuai hak akses pemakai (FR-IN-07).
  - **Belum setelah bagian 2:** lokasi untuk retained sample, laporan RP-08. (UI FE persediaan sudah ada, lihat FE spec §18.)
- [x] **F4-d — Penyerahan dan BA Serah Terima (FR-DL-01/02, BR-08/09/10, DL-05).** Modul `delivery`. `deliveries`: `GET` (filter `status`, `method`, `poId`, `clientId`), `GET :id` (memuat item per Batch, `handover`, dan `claimDeadline`), `POST` (`poId`, `method` `diambil_klien`/`dikirim`, `plannedDate?`, `location?`, `items[]` = `batchId` + `qty`; item PO diturunkan dari Batch), `PATCH` (hanya saat `disiapkan`; `items` mengganti seluruh baris), `POST :id/handover` (BA Serah Terima: `receivedDate` tidak di masa depan, `receiverName`, `baDocId` wajib; penyerahan `dikirim` baru boleh dicatat setelah berstatus `dikirim`), `GET :id/available-transitions`, `POST :id/transitions`. State machine: `disiapkan → dikirim` (`ship`, hanya metode `dikirim`) dan `disiapkan|dikirim → diterima` (`receive`; penyerahan `dikirim` wajib lewat `dikirim`).
  - **Kesiapan (BR-09/BR-10), dicek saat `POST`/`PATCH` item dan dicek ulang di setiap transisi** (satu daftar alasan, `DELIVERY_NOT_READY` di `POST`): PO `aktif` (`PO_NOT_ACTIVE`), Batch `lulus` QC (`BATCH_QC_NOT_PASSED`), qty aktual Batch tercatat (`BATCH_ACTUAL_QTY_MISSING`), pelunasan terverifikasi (`PAYMENT_NOT_VERIFIED`: ada invoice `pelunasan` PO itu yang tidak `batal` dan semuanya `lunas`). `receive` tambahan: BA tercatat lengkap (`HANDOVER_NOT_RECORDED`).
  - **Qty (BR-08):** total serah per Batch ≤ qty aktual Batch (`DELIVERY_EXCEEDS_BATCH_QTY`, dihitung dari semua penyerahan lain, baris Batch dikunci `FOR UPDATE`); total per item PO ≤ qty PO kecuali ada Batch item itu yang `excess_client_approved` (`DELIVERY_EXCEEDS_ORDER_QTY`); satu Batch sekali per penyerahan; Batch harus dari PO yang sama.
  - **Efek `receive`** (satu transaksi): `purchase_order_items.qty_delivered` dihitung ulang dari penyerahan `diterima` (turunan); item menjadi `diserahkan` bila sudah `siap_serah` dan qty diterima ≥ jumlah qty aktual Batch lulus (penyerahan sebagian didukung, item tetap `siap_serah` sampai lengkap); membuka **DL-05** dengan tanggal peristiwa = `received_date` BA (BR-05, bukan tanggal input); notifikasi in-app ke CS dengan batas klaim. Guard `ITEMS_NOT_DELIVERED` PO kini bisa terpenuhi.
  - **Hak akses** (matriks seed `delivery`): Ops dan CS `K`; Direktur, Legal, Finance `L`; PIC Teknis tanpa akses. Test: `delivery.state.spec.ts` (6), `test/delivery.e2e-spec.ts` (8, termasuk QC belum lulus, qty aktual kosong, pelunasan belum lunas/berubah, qty melebihi Batch/PO, `status` mentah, hak akses).
  - **Asumsi:** pelunasan terverifikasi = invoice `pelunasan` PO itu semuanya `lunas` (PO tanpa invoice pelunasan tidak bisa diserahkan); satu Batch boleh dikirim bertahap. **Belum:** pembatalan penyerahan (tidak ada status `batal` di CHECK), dokumen BAST otomatis dari template (BA diunggah manual), hitung `within_claim_window` komplain, pemicu `payment.verified` → penyerahan lewat event (sekarang dicek langsung dari data), UI FE penyerahan.
- [x] **F4-e — Komplain (FR-CP-01, FR-DL-02, BRD §16, DL-05).** Modul `complaints`. `GET /complaints` (filter `status`, `type`, `clientId`, `poId`, `batchId`, `deliveryId`, `open`, `outsideWindow`, `q` nomor tiket/uraian), `GET :id` (memuat klien, PO, Batch, penyerahan, `claimDueDate`, `isOpen`), `POST` (`type`, `reportedDate`, `description`, `clientId?`, `poId?`, `batchId?`, `deliveryId?`), `PATCH` (hanya `description`/`resolution` selama belum final), `GET :id/available-transitions`, `POST :id/transitions`. Nomor tiket `KMP-YYYY-NNNNN` (advisory lock). Migrasi `20261212120000_complaint_description`: kolom `description` (wajib) dan `resolved_date`; ERD 2 diperbarui.
  - **Tautan:** klien dan PO diturunkan dari PO/penyerahan/Batch; PO, penyerahan, dan Batch harus saling berkaitan (`COMPLAINT_LINK_MISMATCH`), Batch harus termasuk dalam penyerahan (`COMPLAINT_BATCH_NOT_IN_DELIVERY`). Tanpa PO hanya jenis `lainnya` dan wajib `clientId` (`COMPLAINT_PO_REQUIRED`, `COMPLAINT_CLIENT_REQUIRED`). `reportedDate` = tanggal peristiwa, tidak di masa depan.
  - **Batas klaim (DL-05):** jenis terlihat (`kurang_qty`, `kemasan_rusak`, `cacat_terlihat`) wajib menunjuk penyerahan yang sudah `diterima` (`COMPLAINT_DELIVERY_REQUIRED`, `COMPLAINT_DELIVERY_NOT_RECEIVED`) dan tidak boleh dilaporkan sebelum tanggal terima (`COMPLAINT_BEFORE_RECEIVED`). `within_claim_window` dihitung sistem: `reportedDate ≤ dueDate` deadline DL-05 penyerahan itu. Di luar batas **ditandai, tidak ditolak** (filter `outsideWindow=1`). Cacat tersembunyi dan `lainnya` tidak tunduk pada batas (selalu `true`).
  - **State machine:** `baru → investigasi` (`start`; cacat tersembunyi butuh minimal satu dokumen bukti tertaut ke tiket, `COMPLAINT_EVIDENCE_REQUIRED`), `investigasi ⇄ menunggu_klien` (`ask_client`, `client_replied`), `investigasi → selesai` (`resolve`; resolusi wajib, `COMPLAINT_RESOLUTION_REQUIRED`), `reject` → `ditolak` dari status mana pun yang belum final (alasan wajib, disimpan sebagai `resolution`). `resolved_date` = hari ini saat selesai/ditolak. Final: tidak bisa diubah (`COMPLAINT_FINAL`).
  - **Efek:** notifikasi in-app ke Ops saat tiket baru (menyebut bila di luar batas) dan ke pembuat tiket saat selesai/ditolak. `GET /production-batches/:id` memuat `complaints` (tampil di riwayat Batch).
  - **Hak akses** (matriks seed `complaints`): CS dan Ops `K`; Direktur dan Legal `L`; PIC Teknis `L*` (hanya yang tertaut tugasnya); Finance tanpa akses. Test: `complaints.state.spec.ts` (5), `test/complaints.e2e-spec.ts` (7, termasuk jenis terlihat tanpa penyerahan diterima, tautan tidak berkaitan, tanggal masa depan/sebelum terima, status mentah, bukti tersembunyi, hak akses).
  - **Asumsi (BRD belum merinci alur dan SLA komplain, PRD pertanyaan terbuka):** tidak ada SLA penanganan dan tidak ada deadline per tiket; tanpa deadline DL-05 (rule nonaktif) tiket dianggap dalam batas. **Belum:** RP-09, kartu komplain di dashboard, UI FE, penautan komplain ke rekonsiliasi.
- [x] **Laporan RP-05/06/07.** RP-05 tagihan/invoice + aging (DIR, FINANCE, CS; CS hanya invoice miliknya; draft/batal dikecualikan), RP-06 Deposit (DIR, FINANCE, LEGAL), RP-07 produksi per Batch + sisa komitmen PO Induk (DIR, OPS). Kolom bertipe `money`/`qty` (string desimal di API, angka berformat di Excel). Batas aging dari setting `reports.aging_days` (default `[30,60,90]`). **Asumsi:** batas aging 30/60/90 hari perlu dikonfirmasi Finance. Tersisa pending: RP-08, RP-09. Test: `test/reports-finance-production.e2e-spec.ts`.
- [x] **Dashboard sesuai BRD §25–28 (sebagian besar).** Direktur: produksi berjalan, BPOM mendekati tenggat (DL-01 dalam `dashboard.deadline_warning_days`), invoice belum lunas, total Deposit dikuasai (`depositHeldTotal`, string desimal), komplain terbuka. CS: komplain belum selesai + daftar, penyerahan terjadwal (`disiapkan`/`dikirim`) + daftar. Ops: produksi berjalan, jadwal produksi hari ini, produksi terlambat (deadline DL-02/03 `terlewat`), Batch menunggu QC, Batch tidak lulus QC, produk siap diserahkan (Batch `lulus` belum masuk penyerahan) + daftar; semua query lewat `accessibleWhere`. **Masih di `waitingModules`:** Legal (pemberitahuan, teguran, kewajiban, pengakhiran/wanprestasi, Deposit pascapengakhiran), CS (jadwal produksi yang perlu diinformasikan), Ops (persediaan produk jadi).
- [x] **Laporan RP-08 dan RP-09.** RP-08 Persediaan (DIR, OPS): filter `view=lot` (saldo, teralokasi, tersedia, status mutu, kedaluwarsa, kemasan khusus klien) atau `view=opname` (qty sistem, hitung, selisih), `itemType`, `status`. RP-09 Komplain (DIR, CS, OPS): per tiket dengan waktu penyelesaian dan umur tiket terbuka, dihitung sistem. Semua laporan RP-01..RP-10 kini ada; `PENDING_REPORTS` kosong. Test: `reports-inventory.e2e-spec.ts`, `reports-complaints.e2e-spec.ts`.
- [x] **Communication Log manual (FR-CM-01, FR-CM-07, P0 F2).** Modul `communications`. `GET /communications` (filter `clientId`, `contactId`, `channel`, `direction`, `topic`, `entityType`/`entityId`, `hasFollowUp`, `from`/`to`, `q`), `GET :id`, `POST` (`clientId`, `contactId?` harus kontak klien itu, `channel` whatsapp|email|telepon|tatap_muka|manual, `direction`, `topic`, `occurredAt` tidak di masa depan, `subject?`, `summary`, tautan `entityType`/`entityId` ke proyek/PO/komplain/penyerahan milik klien yang sama, `documentIds[]` dari Document Center), `PATCH` (ringkasan, subjek, topik, kontak, lampiran; klien/kanal/arah/waktu tetap), `POST :id/follow-up` (satu aksi: tugas untuk PIC wajib; deadline dari **SLA-11** dengan tanggal peristiwa = tanggal komunikasi Asia/Jakarta, hanya bila aturan SLA-11 diaktifkan dan diberi angka, bila tidak tugas dibuat tanpa deadline sesuai BR-05; satu catatan satu tindak lanjut). Visibilitas topik (FR-CM-07): peran tanpa batasan (Direktur, CS) melihat semua topik; Legal melihat `umum`+`legal`, Ops `umum`+`operasional`, di atas scope `assigned` dari matriks. PIC Teknis dan Finance tidak punya akses. Migrasi `20261212170000_communications`: CHECK `kind` ditambah `telepon`/`tatap_muka`, kolom `topic` (+ CHECK, index), index `occurred_at`, seed satu kanal per jenis. Kolom kanal otomatis (`provider_msg_id`, `delivery_status`) belum diekspos. Test: `communications.e2e-spec.ts` (8, termasuk negatif: masa depan, kontak/tautan klien lain, dokumen fiktif, field terlarang, PIC/Finance 403, Legal/Ops/Direktur tidak boleh membuat, topik tak terlihat). **Belum:** email/WA otomatis (FR-CM-02..06), template pesan, webhook.
- [x] **Penyesuaian matriks hak akses (tanpa modul hanya-lihat).** Seed `MATRIX` + migrasi `20261212190000_readonly_permissions_removed`: CS, Legal, Ops, PIC Teknis, dan Finance tidak lagi punya Lihat pada produksi, QC, persediaan, penyerahan, komplain, surat hukum, PO (Finance), dan klien/proyek di luar rujukan (lihat Hak-Akses-Per-Peran §2). Pengecualian rujukan: Legal klien+produk, Ops klien+proyek, CS proyek `L*` (Project `assigned` kini juga memuat proyek yang `pic_cs_id`/`pic_legal_id`/`pic_ops_id`-nya user). **Perbaikan keamanan:** `accessibleWhere` kini gagal tertutup (403) bila peran tak punya izin atas subject itu; sebelumnya @casl/prisma mengembalikan `{ OR: [] }` yang oleh Prisma dalam `AND` tidak memfilter apa pun (riwayat entitas klien bisa dibaca peran tanpa izin). Riwayat entitas kini 404 tanpa izin baca; kartu dashboard untuk modul tanpa akses bernilai nol. Test: `accessible.spec.ts`, `brd-conformance.int-spec.ts` (tidak ada modul hanya-lihat selain pengecualian; tidak ada menu tanpa izin data).
- [x] **RBAC menu.** `role_permissions.action = 'menu'` (scope `all`) menandai modul yang tampil di sidebar peran; `ACTION_MAP.menu = []` sehingga tidak memberi aksi CASL. `GET /me` memuat `menuModules`. Bawaan: `MENU` di seed + migrasi `20261212180000_menu_permissions`. Test: `menu-rbac.e2e-spec.ts` (menu bawaan per peran, Direktur mengubah menu tanpa mengubah izin data, menu tidak membuka data, hanya Direktur boleh, modul tak dikenal 400), `modules.spec.ts`.
- [x] **Kontrak `GET /roles` dan `PUT /roles/:id/permissions` (FR-UA-03).** Respons kini bertipe di OpenAPI (`RoleWithPermissionsDto`, `SetPermissionsResultDto`) dan dijaga `contract.e2e-spec.ts`, untuk layar Hak Akses Modul di FE. Perilaku backend tidak berubah: hanya izin Kelola `all` pada RolePermission yang boleh mengubah, pengaman `DIRECTOR_LOCKOUT`, sesi peran dicabut, perubahan dicatat.
- [x] **Surat hukum: teguran, Force Majeure, pengakhiran (BRD §27, §35; DL-06/07/08/09/10).** Tabel baru `legal_notices` (ERD 1) dan modul `legal-notices` (`/legal-notices`, subject `LegalNotice` menggantikan subject virtual `TerminationLetter`; matriks hak tidak berubah: Legal kelola, Direktur setujui, CS usul, Ops lihat). Alur: `draft → menunggu_approval (Direktur, transaksi warning_letter/force_majeure/termination) → disetujui → berjalan → [inventarisasi] → selesai | batal`. Surat wajib terlampir sebelum diajukan. Tanggal peristiwa diisi setelah surat disetujui dan baru saat dicatat (`record`) deadline dibuka (BR-05): teguran → DL-10, Force Majeure → DL-08. Pengakhiran: tanggal efektif dihitung `pemberitahuan + angka DL-07` (konfigurasi, 180 Hari Kalender) atau diisi Legal asal tidak kurang dari itu (`NOTICE_PERIOD_SHORT`); mengisi `agreements.termination_notice_date/effective_date`; inventarisasi (`record_inventory`) membuka DL-06; selesai butuh inventarisasi. Detail pengakhiran memuat PO berjalan dan invoice belum lunas. Force Majeure berjalan melebihi angka DL-09 menandai `terminationRightTriggered` (pemicu, bukan deadline). Dashboard Legal: surat perlu dikirim, teguran berjalan, pengakhiran berjalan, risiko wanprestasi, Deposit pascapengakhiran. Seed: workflow approval `warning_letter`, `force_majeure`, `termination` (satu langkah Direktur). **Asumsi (perlu konfirmasi Legal):** teguran/FM berlaku dua arah, jadi `event_date` adalah tanggal diterima pihak yang wajib memperbaiki; "kewajiban belum dipenuhi" dibaca sebagai deadline kontraktual terbuka (sudah ada) ditambah PO/invoice pada pengakhiran; penutupan proyek akibat pengakhiran belum otomatis. Test: `test/legal-notices.e2e-spec.ts`, `legal-notices.state.spec.ts`.
- [x] **Pilihan kemasan produk + Kesiapan Kemasan (notes meeting 12 Des 2026, poin 6).** Ops mengunggah gambar kemasan di master kemasan (`PATCH /packaging-items/:id` dengan `imageDocId`: dokumen aktif berupa gambar, selain itu `422 IMAGE_DOC_NOT_FOUND`/`IMAGE_DOC_NOT_IMAGE`; `null` menghapus). CS memilih kemasan saat membuat/mengubah produk (`packagingItemId` di `POST/PATCH /products`; kemasan khusus klien lain ditolak `PACKAGING_OTHER_CLIENT`; kemasan yang tidak ada `PACKAGING_NOT_FOUND`). Daftar pilihan dan gambarnya dibaca lewat izin **Produk** (bukan Persediaan): `GET /products/packaging-options?clientId=` (kemasan umum + khusus klien itu, `hasImage`) dan `GET /products/packaging-options/:itemId/image` (URL tampil sementara; 404 bila tanpa gambar atau milik klien lain). Ops memratinjau lewat `GET /packaging-items/:id/image` (izin baca kemasan). `DELETE /packaging-items/:id` (izin ubah kemasan, 204) mengarsipkan kemasan (`deleted_at`, riwayat tetap); ditolak `422 PACKAGING_IN_USE` selama masih ada lot, baris BOM, Purchase Request, atau produk yang memilihnya. Migrasi `20261213051001_packaging_catalog`: `packaging_items.image_doc_id`, `products.packaging_item_id`, dan item checklist baru `packaging_selected` (peristiwa otomatis `product.packaging_selected`) pada template `PRODUKSI_STANDAR`. Prasyarat ini wajib dan dihitung sistem (terpenuhi bila kemasan dipilih dan bergambar); **tanpa tanggal** agar tidak menggeser awal DL-02 (BR-05). Berlaku untuk catatan kesiapan yang dibuat setelah migrasi; catatan lama tidak berubah. Menyimpang dari BRD §12 (8 prasyarat): prasyarat kesembilan atas keputusan meeting. Tabel `packaging_designs` (versi desain per produk, FR-PR-03/BR-04) tidak berubah dan tetap menjadi dasar `PACKAGING_NOT_APPROVED`. Test: `packaging-catalog.e2e-spec.ts` (4, termasuk negatif), `production.e2e-spec.ts` diperbarui (9 prasyarat). **Belum:** Kesiapan Bahan Baku sebagai bagian terpisah (menunggu konfirmasi klien), barcode stok (lihat `Usulan-Skema-Barcode-Stok.md`).
- [x] **Dashboard PIC Teknis dan Finance (Dashboard jadi menu pertama di setiap peran).** `GET /dashboard/pic` (tugas terbuka/terlambat milik sendiri, menunggu keputusan; daftar tugas terlambat dan berikutnya) dan `GET /dashboard/finance` (permintaan invoice menunggu, invoice belum lunas/terlambat, pembayaran menunggu verifikasi, tugas, keputusan; tiga daftar). Hanya untuk perannya atau Direktur (`assert`), angka lewat `accessibleWhere`. Migrasi `20261213060000_dashboard_menu_pic_finance` menambah menu `dashboard` untuk PIC Teknis dan Finance (hak lihat dashboard sudah ada); seed `MENU` diperbarui. Test: `role-dashboards.e2e-spec.ts` (matriks peran × dashboard diperluas + isi PIC/Finance), `menu-rbac.e2e-spec.ts`.
- **Status modul vs fase (hasil pemeriksaan kode):** sudah ada `clients`, `products` (+sampel), `projects`, `agreements`, `tasks`, `documents`, `activity-logs`, `users`, `holidays`, `dashboard`, `approvals`, `deadlines`, `bpom`, `purchase-orders`. **Belum ada sama sekali:** `invoices`/`payments`/`deposits`/`reconciliations`, `production`/batch/QC/retained sample, `inventory`, `deliveries`/handover, `complaints`, `communications`, serta pemicu deadline dari modul domain dan pengiriman email/WA/push. Deadline Engine inti, notifikasi in-app, worker harian, dan `bpom` sudah ada (F3-a/b).
