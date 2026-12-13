# CLAUDE.md — Manufacturing Commercial & Operations Monitoring System

Aplikasi web internal untuk perusahaan maklon kosmetik. Aplikasi ini memantau klien, produk, Notifikasi BPOM, PO, produksi per Batch, QC, persediaan, invoice/Deposit, dan kewajiban kontraktual. Setiap pekerjaan wajib punya PIC, deadline, status, bukti, dan riwayat.

## Struktur repository

```
/
├─ CLAUDE.md            # file ini: konteks lintas proyek
├─ docs/                # sumber kebenaran kebutuhan & desain (baca sebelum mengerjakan fitur)
├─ backend/             # NestJS + Prisma + PostgreSQL + BullMQ  → baca backend/CLAUDE.md
└─ frontend/            # Next.js App Router + shadcn/ui + Orval → baca frontend/CLAUDE.md
```

Backend dan frontend adalah dua proyek terpisah tanpa kode bersama. Satu-satunya kontraknya adalah **OpenAPI**: backend menulis `backend/openapi/openapi.json`, lalu frontend men-generate client dengan Orval.

## Dokumen di `docs/` — kapan dibaca

| File | Isi | Baca saat |
| --- | --- | --- |
| `docs/PRD.md` | Kebutuhan fungsional (FR-xx), aturan bisnis (BR-xx), deadline (DL-xx), NFR, fase rilis, skenario UAT | Memulai fitur apa pun. Cari ID FR/BR terkait |
| `docs/Desain-Sistem-UserFlow-ERD-LRS.md` | Matriks hak akses 6 peran, user flow per peran, **ERD 5 domain (Mermaid)**, LRS, **state diagram**, sequence diagram | Membuat tabel/relasi, status & transisi, hak akses, layar |
| `docs/BE-NestJS-Technical-Spec.md` | Arsitektur backend, konvensi API, Deadline Engine, approval, inventory, worker, **checklist status §20** | Pekerjaan backend |
| `docs/FE-NextJS-Technical-Spec.md` | Arsitektur frontend, komponen bisnis, layar per peran, PWA, **checklist status §18** | Pekerjaan frontend |
| `docs/Hak-Akses-Per-Peran.md` | Matriks hak akses 6 peran (dari seed), pemisahan tugas, matriks approval default, akses laporan, panduan kerja per peran dan panduan administrator | Menjelaskan siapa boleh apa, menambah modul/izin, onboarding pengguna |
| `docs/Panduan-Alur-Aplikasi.md` | Panduan alur end-to-end per tahap, kasus dokumen/data tidak cocok, dan progres pembangunan | Menjelaskan aplikasi ke pengguna, menyiapkan UAT, atau menilai posisi proyek |
| `docs/Usulan-Skema-Barcode-Stok.md` | Usulan skema barcode/QR untuk stok (belum dikerjakan, menunggu jawaban gudang) | Membahas atau mengerjakan barcode stok |
| `docs/BRD.md` | Dokumen kebutuhan asli dari perusahaan (v1.0 + v1.1) | Bila PRD kurang jelas. BRD adalah sumber awal |

Bila kode dan dokumen berbeda, **jangan diam-diam mengikuti salah satu**. Sebutkan perbedaannya, usulkan mana yang benar, dan perbarui dokumen bila keputusannya berubah.

## Status saat ini

- **Backend** (NestJS) dan **frontend** (Next.js) sudah berjalan untuk **Fase 1 (BRD v1.0)**: klien, produk + iterasi sampel, proyek (intake), perjanjian, tugas (bukti wajib, PIC), dokumen, riwayat aktivitas, pengguna/peran, kalender libur, **Approval** (perjanjian, BR-16), dan dashboard Direktur/CS/Legal/Ops, **Deadline Engine inti + notifikasi in-app + worker harian (F3-a)**, **Notifikasi BPOM (F3-b)**. **Purchase Order (F2-b)**: jenis PO, item, PO Induk + rencana tahap + sisa komitmen, PO Parsial, verifikasi Legal/Ops, approval, TTD klien, pembatalan, lengkap dengan UI FE. **Penyebab keterlambatan (F3-c)** dan PO di dashboard Direktur/CS/Legal. **Laporan dan ekspor Excel** RP-01..10 (RP-05 tagihan + aging, RP-06 Deposit, RP-07 produksi per Batch, RP-08 persediaan, RP-09 komplain). **Permintaan invoice, invoice, dan pembayaran (F2-c)**, lengkap dengan UI FE (`/keuangan/*`, tab Tagihan di PO): permintaan CS → terbit Finance → pembayaran terverifikasi → status invoice dihitung sistem, Deposit tercatat terpisah. **Deposit (F2-d, backend)**: ditahan, siap dikembalikan (BR-12), pemeriksaan Legal + keputusan Direktur (BR-13), bukti transfer, deadline DL-04, lengkap dengan UI FE (`/keuangan/deposit`, kartu Deposit di tab Tagihan PO Induk). **Kesiapan produksi (F4-a)**: checklist per item PO (otomatis + manual berbukti), Siap Produksi menolak bila ada prasyarat kurang (BR-07), membuka deadline 30 HK (DL-02/03), lengkap dengan UI FE (`/produksi`). **Rekonsiliasi (F2-d)**: draft → approval Direktur → penyelesaian berbukti, selisih qty dihitung sistem, lengkap dengan UI FE (`/keuangan/rekonsiliasi`). **Tanda tangan elektronik internal + QR** pada dokumen PDF (versi baru dengan lembar tanda tangan, halaman verifikasi publik `/verifikasi/[token]`; klien tetap menandatangani di luar aplikasi).
- **Batch, QC, retained sample (F4-b, backend)**: Batch per item PO (nomor unik, kendala + penyebab, qty aktual), QC per percobaan (lulus butuh tanggal, hasil, dokumen; ulang = percobaan baru), produksi selesai menutup DL-02/03 dan membuat draft rekonsiliasi bila qty kurang; lengkap dengan UI FE (tab Batch di `/produksi/[id]`, `/produksi/batch/[id]`).
- **Persediaan (F4-c bagian 1–2, backend)**: master bahan baku/kemasan/pemasok/lokasi, lot dengan status mutu (karantina → lulus), transaksi stok (satu-satunya jalur ubah saldo), alokasi ke PO, BOM per produk, material-check per item PO, Purchase Request + approval, stock opname + approval (selisih menjadi transaksi `opname` hanya setelah disetujui), peringatan stok (`/inventory/alerts`). UI FE persediaan sudah ada (`/persediaan`, lot, Purchase Request, Stock Opname, tab BOM produk, panel kesiapan bahan di tab Item PO). Checklist kesiapan `inventory.*` otomatis dari BOM + alokasi (tanpa BOM tetap manual); Siap Produksi serta mulai/lanjut Batch ditolak selama ada bahan BOM yang belum teralokasi penuh. Job harian peringatan stok (notifikasi in-app ke Ops). Dashboard Ops memuat kartu peringatan stok (hitungan kritis/peringatan + daftar teratas). **Penyerahan + BA Serah Terima (F4-d, backend)**: penyerahan per Batch (diambil klien/dikirim) ditolak bila QC belum lulus, qty aktual kosong, atau pelunasan belum lunas (BR-09/10); BA (tanggal terima, penerima, dokumen) menutup penyerahan, mengubah item PO menjadi `diserahkan`, dan membuka DL-05 (klaim 7 Hari Kalender) dari tanggal terima. UI FE sudah ada (`/penyerahan`). **Surat hukum (F3-d)**: teguran (DL-10), Force Majeure (DL-08/09), pengakhiran kerja sama (DL-07 masa pemberitahuan, DL-06 sisa kemasan) dengan approval Direktur, UI `/hukum`, dan kartu dashboard Legal. **RBAC menu + Hak Akses Modul**: sidebar per peran dari `role_permissions` aksi `menu` (`menuModules` di `/me`), layar Direktur `/pengaturan/hak-akses` untuk mengatur tingkat akses, cakupan, hak khusus, dan menu per modul. **Communication Log manual (FR-CM-01)**: catatan komunikasi per klien (kanal telepon/tatap muka/WA/email, arah, topik umum/legal/operasional/keuangan, ringkasan, lampiran, tautan PO/proyek/komplain/penyerahan), visibilitas per topik untuk Legal/Ops, aksi satu klik menjadi tugas tindak lanjut (deadline SLA-11 hanya bila diaktifkan); UI `/komunikasi` dan tab Komunikasi di detail klien; email/WA otomatis belum ada. **Komplain (F4-e)**: tiket `KMP-YYYY-NNNNN` terhubung ke klien/PO/Batch/penyerahan; jenis terlihat butuh penyerahan yang sudah diterima dan ditandai di luar batas bila dilaporkan setelah DL-05; cacat tersembunyi butuh bukti; selesai butuh resolusi; tampil di riwayat Batch; UI di `/komplain`.
- **Kemasan produk (notes meeting 12 Des 2026)**: Ops mengunggah gambar di master kemasan, CS memilihnya di form produk (gambar tampil), dan checklist kesiapan punya prasyarat otomatis "kemasan dipilih + bergambar" (tanpa tanggal, tidak menggeser DL-02), dikelompokkan di UI menjadi kesiapan produksi/kemasan/bahan baku. Dashboard kini ada untuk semua peran (PIC Teknis dan Finance ditambah) dan menjadi menu pertama; layar Hak Akses Modul punya tooltip penjelas. Usulan barcode stok ada di `docs/Usulan-Skema-Barcode-Stok.md` (belum dikerjakan).
- **Belum ada** (lihat checklist BE §20 dan FE §18): ekspor PDF laporan,  pemicu deadline dari modul domain, notifikasi email/WA/push, unggah file ke MinIO/S3 sungguhan (unggah ke disk lokal sudah jalan), 2FA, optimistic lock.
- Langkah berikutnya mengikuti checklist **§20 di BE spec** dan **§18 di FE spec**.
- Selalu periksa kondisi nyata repository (package.json, file yang ada) sebelum mengasumsikan sebuah langkah sudah atau belum dikerjakan. Setelah satu langkah selesai, centang checklist di spec terkait.

## Aturan emas (berlaku di BE dan FE)

1. **Aturan bisnis ditegakkan di backend.** Frontend hanya menampilkan hasil (`available-transitions`, `reasons[]`). Jangan menduplikasi logika kelayakan di UI.
2. **Status hanya berubah lewat transisi state machine** (`POST /:resource/:id/transitions`). Tidak ada DTO yang menerima field `status` mentah.
3. **"Selesai" butuh bukti** bila aktivitas mewajibkannya (BR-01).
4. **"Terlambat" dihitung sistem**, tidak pernah dipilih manual (BR-02).
5. **Deadline dibuat dari tanggal peristiwa** (misalnya `notice_date` BPOM), tidak dari `now()` atau tanggal input. Tanpa tanggal peristiwa, deadline tidak dibuat (BR-05).
6. **PO Parsial selalu punya PO Induk.** Deposit tidak pernah dihitung sebagai pembayaran tahap. Deposit tidak pernah otomatis menjadi hak perusahaan (BR-06, BR-11, BR-13).
7. **Stok hanya berubah lewat `inventory_transactions`.** Activity log bersifat append-only (BR-17, BR-18).
8. **Nilai yang belum diputuskan perusahaan menjadi konfigurasi di database**, bukan konstanta di kode. Contoh: matriks approval, angka SLA, checklist kesiapan, jadwal pengingat, kalender libur, konvensi Hari Kerja.
9. **Uang** memakai desimal (`numeric(18,2)`, string di API), tidak pernah `number` float. **Waktu** selalu `Asia/Jakarta`.
10. **Hak akses diperiksa di API**, termasuk filter level query. Menyembunyikan tombol di UI tidak cukup.

## Bahasa & penamaan

- **Kode** (identifier, nama tabel/kolom, nama file, commit message) dalam bahasa Inggris, `snake_case` di database, `camelCase` di API/TS.
- **Teks UI dan pesan error untuk pengguna** dalam bahasa Indonesia.
- **Nilai enum status** mengikuti ERD (bahasa Indonesia, snake_case), misalnya `menunggu_ttd_klien`, `lulus`, `hak_perusahaan`.

### Glosarium domain

| Istilah bisnis | Entitas / tabel |
| --- | --- |
| Klien, kontak klien | `clients`, `client_contacts` |
| Produk, iterasi sampel, desain kemasan, BOM | `products`, `sample_iterations`, `packaging_designs`, `product_boms` |
| Proyek / kerja sama | `projects`, `project_products` |
| Perjanjian, klausul/pasal, addendum | `agreements`, `agreement_clauses`, `agreement_amendments` |
| Notifikasi BPOM (tanggal pemberitahuan ≠ tanggal terbit) | `bpom_notifications.notice_date` / `issued_date` |
| PO Produksi Sekaligus / PO Induk / PO Produksi Parsial | `purchase_orders.po_type = sekaligus / induk / parsial`, `parent_po_id` |
| Rincian produk dalam PO | `purchase_order_items` |
| Tahap produksi (rencana di PO Induk) | `production_stages` |
| Kesiapan produksi / checklist prasyarat | `production_records`, `readiness_checks`, `checklist_templates` |
| Batch, QC, retained sample | `production_batches`, `qc_records`, `retained_samples` |
| Penyerahan, Berita Acara Serah Terima | `deliveries`, `delivery_items`, `handover_records` |
| Permintaan invoice (CS→Finance), invoice, pembayaran | `invoice_requests`, `invoices`, `payments` |
| Deposit (30% PO Induk), rekonsiliasi | `deposits`, `reconciliations`, `finance_transactions` |
| Bahan baku, kemasan, lot, transaksi stok, alokasi, stock opname, PR | `raw_materials`, `packaging_items`, `inventory_batches`, `inventory_transactions`, `stock_allocations`, `stock_opname`, `purchase_requests` |
| Tugas / aktivitas, PIC, penyebab keterlambatan | `tasks`, `task_assignments`, `delay_reasons` |
| Deadline kontraktual / SLA internal, pengingat | `deadline_rules (kind)`, `deadlines`, `reminder_schedules` |
| Persetujuan | `approval_workflows`, `approval_requests`, `approval_records` |
| Hari Kerja (HK) / Hari Kalender | `holidays` + `WorkingDayCalculator` |

### Peran (kode)

`DIR` Direktur · `CS` Customer Service · `LEGAL` · `OPS` Manager Operasional · `PIC_TEKNIS` (akun pelaksana) · `FINANCE` (akun pelaksana)

## Cara kerja yang diharapkan

- **Mulai dari dokumen.** Sebelum menulis fitur, sebutkan FR/BR/DL terkait dari PRD, dan state diagram atau ERD terkait dari dokumen desain.
- **Kerjakan vertikal.** Satu fitur dikerjakan dari migrasi, service + guard, endpoint, test, lalu (bila diminta) layar FE.
- **Uji negatif wajib.** Setiap aturan bisnis punya test yang membuktikan aksi terlarang **ditolak**.
- **Perubahan kecil dan bisa di-review.** Jalankan lint, typecheck, dan test sebelum menyatakan selesai.
- **Pertanyaan terbuka** ada di PRD (bagian Risiko, dependensi, dan pertanyaan terbuka). Bila sebuah fitur bergantung padanya, implementasikan sebagai konfigurasi dengan nilai default yang jelas, lalu catat asumsinya.
- Jangan commit secret. `.env` tidak masuk git, dan `.env.example` selalu diperbarui.
