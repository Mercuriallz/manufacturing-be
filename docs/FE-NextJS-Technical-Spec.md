# Frontend Technical Spec — Next.js + shadcn/ui

**Proyek:** Manufacturing Commercial & Operations Monitoring System
**Lapisan:** Web app (desktop + mobile, PWA)
**Acuan:** BRD v1.0 + v1.1, PRD v1.0, dokumen Desain Sistem (user flow per peran), Backend Technical Spec (NestJS)

---

## 1. Ringkasan

Frontend adalah aplikasi Next.js (App Router, TypeScript) yang mengonsumsi API NestJS. UI memakai **shadcn/ui** di atas **Tailwind CSS**. Aplikasi bisa di-install sebagai **PWA** di ponsel, sehingga tidak perlu aplikasi mobile native.

Prinsip yang dipegang frontend:

1. **Backend adalah sumber kebenaran aturan.** FE tidak menghitung deadline, status, atau kelayakan transisi sendiri. FE menampilkan hasil dari API (`available-transitions`, `reasons`).
2. **Setiap layar menjawab satu pertanyaan peran** (PRD §Persona). Dashboard dan "Tugas Saya" adalah pintu masuk utama.
3. **Alasan blokir selalu terlihat.** Tombol yang tidak bisa dijalankan tetap tampil dalam keadaan nonaktif, dengan daftar syarat yang kurang.
4. **Mobile-first untuk layar lapangan:** Tugas Saya, Approval Inbox, unggah bukti, notifikasi. Desktop-first untuk tabel dan laporan.
5. **Bahasa Indonesia**, format tanggal `dd MMM yyyy`, mata uang `Rp1.234.567`, zona waktu WIB.

---

## 2. Tech stack

| Kebutuhan | Pilihan | Catatan |
| --- | --- | --- |
| Framework | Next.js (App Router) + React + TypeScript strict | Versi stabil terbaru saat proyek dimulai |
| Styling | Tailwind CSS | Token warna lewat CSS variable shadcn |
| Komponen | shadcn/ui (Radix UI) | Disalin ke `components/ui`, bisa dikustom |
| Ikon | lucide-react | Bawaan shadcn |
| Data fetching | TanStack Query | Cache, refetch, optimistic update, invalidasi |
| API client | Orval, di-generate dari OpenAPI backend: tipe + hook TanStack Query + skema Zod | Tipe selalu sinkron dengan BE (lihat §4.1) |
| Skema & form | Zod (hasil generate Orval) + react-hook-form + `@hookform/resolvers` | Skema validasi sama dengan BE |
| Tabel | TanStack Table + komponen DataTable shadcn | Sort, filter, paginasi server-side |
| State URL | `nuqs` | Filter, tab, dan paginasi tersimpan di URL dan bisa dibagikan |
| Otorisasi UI | `@casl/ability` + `@casl/react` | Aturan dari `GET /me`, sama dengan BE |
| Tanggal | `date-fns` + locale `id` + `date-fns-tz` | Tampil WIB |
| Grafik | shadcn Charts (Recharts) | Dashboard |
| Toast | `sonner` | Bawaan shadcn |
| Command palette | shadcn `Command` (cmdk) | Cari cepat klien, PO, Batch |
| Upload | Komponen sendiri + presigned URL S3 | Progres, kompres gambar dari kamera |
| PWA | Serwist (`@serwist/next`) | Manifest, service worker, web push |
| Testing | Vitest + Testing Library, Playwright (e2e) | E2E = 12 skenario UAT |
| Kualitas | ESLint, Prettier, TypeScript strict, Storybook (opsional) | |
| Monitoring | Sentry (`@sentry/nextjs`) | Error + web vitals |

---

## 3. Arsitektur rendering & auth

- **Login berbasis cookie httpOnly** yang di-set oleh NestJS. FE tidak pernah menyimpan token di `localStorage`.
- API diakses lewat **satu domain** (reverse proxy `/api/*` → NestJS) supaya cookie tetap first-party dan CORS sederhana. Alternatifnya Next.js `rewrites`.
- `middleware.ts` memeriksa keberadaan cookie sesi dan me-redirect ke `/login` bila tidak ada. Validasi sebenarnya tetap di BE.
- **Server Components** untuk shell layout (sidebar, header). **Client Components + TanStack Query** untuk data interaktif, karena hampir semua layar adalah form dan tabel yang sering berubah.
- `GET /me` diambil sekali di layout. Hasilnya (user, role, aturan ability) dimasukkan ke `AbilityProvider` dan `SessionProvider`.
- Halaman yang tidak berizin menampilkan `403` dari `app/(app)/forbidden`. Menu sidebar disaring dengan ability.

---

## 4. Struktur folder

Frontend adalah **proyek terpisah** dari backend, dalam folder sendiri (`frontend/`) atau repository sendiri. Tidak ada kode yang dibagi langsung. Kontraknya adalah **spesifikasi OpenAPI** yang diterbitkan backend.

```
project/
├─ backend/                      # NestJS (lihat BE spec)
└─ frontend/                     # proyek ini
```

Isi folder `frontend/`:

```
frontend/
├─ src/
│  ├─ app/                       # routing (lihat di bawah)
│  ├─ components/
│  ├─ features/
│  └─ lib/
│     └─ api/
│        ├─ generated/           # HASIL GENERATE Orval — jangan diedit manual
│        ├─ fetcher.ts           # mutator: credentials, If-Match, Idempotency-Key, error mapper
│        └─ errors.ts
├─ public/                       # ikon PWA
├─ orval.config.ts
├─ components.json               # konfigurasi shadcn/ui
├─ tailwind.config.ts
├─ next.config.ts
├─ Dockerfile
├─ .env.example
└─ .github/workflows/ci.yml      # bila repository terpisah
```

### 4.1 Kontrak dengan backend (OpenAPI → Orval)

- **Orval** membaca `openapi.json` dari backend dan menghasilkan tiga hal di `src/lib/api/generated/`: tipe TypeScript, hook TanStack Query (`useGetPurchaseOrder`, `usePostPurchaseOrdersIdTransitions`, …), dan **skema Zod** untuk validasi form.
- Sumber spec diatur lewat env `OPENAPI_URL`:
  - Lokal: `../backend/openapi/openapi.json` bila dua folder berdampingan, atau `http://localhost:3000/api/docs-json`.
  - CI: artefak `openapi.json` dari pipeline backend, atau `https://staging…/api/docs-json`.
- Script: `npm run api:generate`. Folder `generated/` di-commit agar build tidak bergantung pada backend yang sedang jalan, dan perubahan kontrak terlihat jelas saat review.
- Semua request lewat `fetcher.ts` (custom mutator Orval) yang mengatur `credentials: 'include'`, header `If-Match` dan `Idempotency-Key`, serta memetakan error ke format §8.
- **Label dan warna status** tidak datang dari backend. Nilai enum datang dari tipe hasil generate, sedangkan label bahasa Indonesia dan warnanya dipetakan di `src/lib/format/status.ts`. TypeScript memaksa setiap nilai enum punya label (`Record<PoStatus, StatusMeta>`), sehingga status baru dari backend langsung ketahuan saat build.
- Kode alasan blokir (`reasons[].code`) ditampilkan dari `message` yang dikirim backend. Frontend hanya memetakan `ref` ke URL halaman terkait.

### Struktur `src`

```
app/
├─ (auth)/
│  ├─ login/page.tsx
│  └─ 2fa/page.tsx
├─ (app)/
│  ├─ layout.tsx                 # Sidebar, header, notifikasi, command palette
│  ├─ page.tsx                   # redirect ke dashboard sesuai peran
│  ├─ dashboard/
│  │  ├─ direktur/page.tsx
│  │  ├─ cs/page.tsx
│  │  ├─ legal/page.tsx
│  │  ├─ operasional/page.tsx
│  │  └─ finance/page.tsx
│  ├─ tugas-saya/page.tsx        # PIC Teknis + semua peran
│  ├─ approval/page.tsx          # Approval Inbox
│  ├─ klien/ [id]/ …             # list, detail (tab), form
│  ├─ produk/ [id]/ …
│  ├─ proyek/ [id]/ …
│  ├─ perjanjian/ [id]/ …
│  ├─ bpom/ [id]/ …
│  ├─ po/ [id]/ …
│  ├─ produksi/ [id]/ …          # production records + kesiapan
│  ├─ batch/ [id]/ …             # batch + QC + retained sample
│  ├─ inventory/
│  │  ├─ bahan-baku/ …
│  │  ├─ kemasan/ …
│  │  ├─ lot/ …
│  │  ├─ transaksi/ …
│  │  ├─ opname/ …
│  │  └─ permintaan-pembelian/ …
│  ├─ keuangan/
│  │  ├─ permintaan-invoice/ …
│  │  ├─ invoice/ [id]/ …
│  │  ├─ pembayaran/ …
│  │  ├─ deposit/ [id]/ …
│  │  └─ rekonsiliasi/ [id]/ …
│  ├─ penyerahan/ [id]/ …
│  ├─ komplain/ [id]/ …
│  ├─ dokumen/page.tsx           # Document Center
│  ├─ deadline/page.tsx          # kalender + daftar deadline
│  ├─ komunikasi/page.tsx
│  ├─ laporan/[code]/page.tsx
│  └─ pengaturan/
│     ├─ pengguna/ …
│     ├─ peran-izin/ …
│     ├─ approval/ …
│     ├─ sla/ …
│     ├─ hari-libur/ …
│     ├─ checklist/ …
│     ├─ template/ …
│     └─ sistem/ …
├─ manifest.ts
└─ sw.ts                         # service worker (Serwist)
components/
├─ ui/                           # komponen shadcn (button, dialog, table, …)
├─ app/                          # komponen bisnis bersama (lihat §6)
└─ layout/                       # sidebar, header, mobile bottom nav
features/
├─ clients/  (hooks.ts = pembungkus hook hasil generate, columns.tsx, form.tsx, schemas.ts)
├─ purchase-orders/
├─ …                             # satu folder per domain, sejajar modul BE
lib/
├─ api/                          # generated/ (Orval), fetcher.ts, errors.ts
├─ auth/                         # session, ability provider
├─ format/                       # rupiah, tanggal, qty, status label
├─ query-keys.ts
└─ utils.ts                      # cn(), dll.
```

Aturan: `app/` hanya berisi routing dan komposisi. Logika data ada di `features/<domain>`. Komponen yang dipakai lebih dari satu domain dipindah ke `components/app`.

---

## 5. Navigasi & layout

### 5.1 Desktop

- **Sidebar** (shadcn `Sidebar`), dikelompokkan sesuai domain:
  - Utama: Dashboard, Tugas Saya, Approval
  - Komersial: Klien, Produk, Proyek, PO, Komunikasi, Komplain
  - Legal: Perjanjian, BPOM, Deadline
  - Operasional: Produksi, Batch & QC, Inventory, Penyerahan
  - Keuangan: Permintaan Invoice, Invoice, Pembayaran, Deposit, Rekonsiliasi
  - Lainnya: Dokumen, Laporan, Pengaturan

  Menu disaring dengan ability.
- **Header**: breadcrumb, command palette (`Ctrl/⌘ K`), lonceng notifikasi (badge jumlah belum dibaca), menu user.
- **Halaman detail** memakai pola: header record (kode, nama, `StatusBadge`, `DeadlineChip`, tombol aksi dari `available-transitions`) → `Tabs` (Ringkasan, Item/Detail, Dokumen, Tugas, Komunikasi, Riwayat).

### 5.2 Mobile (< 768 px)

- Sidebar menjadi `Sheet`. **Bottom navigation** 4 item: Dashboard, Tugas Saya, Approval, Notifikasi.
- Tabel berubah menjadi **daftar kartu** (komponen `ResponsiveList`). Kolom prioritas ditentukan per tabel.
- Form panjang memakai `Drawer` (vaul) dari bawah. Tombol aksi utama sticky di bawah layar.
- Unggah bukti memakai `accept="image/*,application/pdf"` dan `capture="environment"` untuk langsung membuka kamera. Gambar dikompres di klien sebelum upload.

---

## 6. Komponen bisnis bersama (`components/app`)

| Komponen | Fungsi | Dipakai di |
| --- | --- | --- |
| `DataTable` | TanStack Table + shadcn Table, server-side sort/filter/paginasi, state di URL (`nuqs`), pilih kolom, ekspor | Semua daftar |
| `ResponsiveList` | Versi kartu dari DataTable untuk mobile | Semua daftar di mobile |
| `StatusBadge` | Label + warna per status dari `lib/format/status.ts` (enum dari tipe hasil generate) | Semua record berstatus |
| `DeadlineChip` | Sisa hari / terlambat N hari, warna per tingkat (H-14 netral, H-3 kuning, terlambat merah), tooltip pasal sumber | Header record, daftar tugas |
| `TransitionActions` | Render tombol dari `GET /:id/available-transitions`. Tombol nonaktif menampilkan popover alasan blokir. Konfirmasi via `AlertDialog`. Catatan wajib bila diminta | Semua halaman detail |
| `BlockedReasons` | Daftar alasan dari error `422` (`reasons[]`), tiap alasan bisa diklik ke record terkait | Dialog transisi, toast |
| `ReadinessChecklist` | Checklist kesiapan produksi. Item otomatis (terkunci, dengan sumber) vs manual (bisa dicentang + bukti) | Produksi |
| `MaterialCheckTable` | Kebutuhan vs stok per bahan/kemasan dengan status | Produksi, PO item |
| `EvidenceUploader` | Unggah ke presigned URL, progres, pilih jenis dokumen, tautkan ke record | Tugas, QC, penyerahan, pembayaran |
| `DocumentList` | Daftar dokumen tertaut + versi + unduh (lewat endpoint BE) | Tab Dokumen |
| `ActivityTimeline` | Riwayat dari `activity_logs`, diff sebelum/sesudah dalam `Collapsible` | Tab Riwayat |
| `TaskList` / `TaskCard` | Tugas dengan PIC, deadline, status, tombol "Selesai" (validasi bukti dari BE) | Tugas Saya, tab Tugas |
| `DelayReasonDialog` | Pilih kategori penyebab keterlambatan. Wajib catatan bila "Lainnya" | Saat tugas tertunda/terlambat |
| `ApprovalPanel` | Ringkasan permintaan, nilai, dokumen, langkah & keputusan sebelumnya, tombol Setujui/Tolak/Revisi | Approval Inbox, detail entitas |
| `CommitmentProgress` | Progres PO Induk: komitmen, terealisasi per tahap, sisa | PO Induk |
| `MoneyField` / `QtyField` | Input angka berformat Indonesia, simpan sebagai string desimal | Form PO, invoice, rekonsiliasi |
| `EntityPicker` | Combobox async (shadcn `Command` + `Popover`) untuk klien, produk, PO, Batch, user | Form |
| `DatePickerID` | Calendar shadcn, locale `id`, menandai hari libur dari `/config/holidays` | Form tanggal peristiwa |
| `CommunicationComposer` | Pilih kanal (WA/email/manual) + template + lampiran dari Document Center | Klien, proyek, invoice |
| `EmptyState`, `ErrorState`, `PageSkeleton` | Status kosong, galat, dan pemuatan yang konsisten | Semua halaman |

Komponen shadcn yang perlu di-install sejak awal: `button`, `input`, `textarea`, `select`, `checkbox`, `radio-group`, `switch`, `form`, `label`, `dialog`, `alert-dialog`, `sheet`, `drawer`, `popover`, `tooltip`, `dropdown-menu`, `command`, `calendar`, `tabs`, `table`, `badge`, `card`, `separator`, `skeleton`, `progress`, `avatar`, `breadcrumb`, `sidebar`, `pagination`, `scroll-area`, `collapsible`, `accordion`, `chart`, `sonner`, `alert`, `hover-card`.

---

## 7. Layar per peran

### 7.1 Dashboard

| Dashboard | Isi (BRD §25–28) | Komponen utama |
| --- | --- | --- |
| Direktur | Kartu angka: klien aktif, produk aktif, proyek berjalan, PO aktif, produksi berjalan, pekerjaan terlambat, BPOM mendekati tenggat, invoice belum lunas, total Deposit dikuasai, komplain. **Critical Attention** di posisi teratas. Daftar keputusan Direktur. Grafik keterlambatan per pihak (klien/perusahaan/eksternal) | `Card`, `Chart`, `DataTable` ringkas |
| CS | Follow-up hari ini (prioritas), klien baru, menunggu dokumen/sampel/PO, BPOM berjalan, jadwal produksi untuk diinformasikan, invoice perlu ditindaklanjuti, jadwal kirim/ambil, komplain terbuka | Daftar berbasis tugas |
| Legal | Perjanjian akan berakhir / belum TTD, PO perlu pemeriksaan, deadline kontraktual (kalender + daftar), produk mendekati 6 bulan BPOM, teguran berjalan, pengakhiran, status Deposit & kemasan pasca-pengakhiran | Kalender deadline, daftar |
| Mgr Operasional | Siap / belum siap produksi (dengan alasan), jadwal hari ini, produksi berjalan/terlambat, kebutuhan bahan & kemasan, Batch menunggu/gagal QC, siap diserahkan, stok & kemasan khusus | Papan kesiapan, daftar |
| Finance | Antrean permintaan invoice, pembayaran menunggu verifikasi, invoice jatuh tempo/terlambat, Deposit siap dikembalikan | Antrean |
| Tugas Saya (semua, utama PIC Teknis) | Tugas dikelompokkan: Terlambat, Hari ini, Minggu ini, Nanti. Filter status | `TaskCard` |

Setiap kartu angka bisa diklik dan membuka daftar dengan filter yang sama, sehingga angka dashboard = hasil filter di modul (kriteria FR-DB-01).

### 7.2 Alur layar kunci

| Alur | Layar & interaksi |
| --- | --- |
| Lead baru (CS) | Wizard 4 langkah di `Dialog`/halaman: Klien + kontak → Produk (bisa banyak) → Proyek + 3 PIC → Dokumen awal. Selesai → halaman proyek dengan daftar tugas lanjutan |
| Iterasi sampel | Tab "Sampel" di produk: timeline iterasi. Tombol "Catat tanggapan klien" → Disetujui (wajib unggah BA) / Revisi (catatan → iterasi baru) |
| BPOM | Detail BPOM: field tanggal pengajuan, **tanggal pemberitahuan** dan **tanggal terbit** dipisah dan diberi label jelas. Transisi "Diterbitkan" menolak bila nomor/tanggal pemberitahuan kosong. Setelah terbit, `DeadlineChip` produksi pertama muncul |
| Buat PO | Pilih jenis → (Parsial: pilih PO Induk + tahap, sisa komitmen terlihat) → tabel item editable (produk, qty, harga, subtotal otomatis, jadwal) → ringkasan nilai → simpan draft / ajukan |
| PO Induk | Tab "Tahap": rencana tahap, tombol "Buat PO Parsial" per tahap, `CommitmentProgress`, Deposit dan statusnya terpisah dari pembayaran tahap |
| Approval | Inbox (tabs: Menunggu saya, Saya ajukan, Riwayat) → `ApprovalPanel`. Di mobile: kartu + aksi sticky |
| Kesiapan produksi | `ReadinessChecklist` + `MaterialCheckTable` → tombol "Siap Produksi" (nonaktif + alasan bila kurang) → setelah siap, `DeadlineChip` 30 HK |
| Batch & QC | Form Batch (qty rencana/aktual). Bila selisih di luar toleransi, sistem menampilkan banner rekonsiliasi atau persetujuan klien → tab QC: form + unggah hasil, riwayat percobaan, retained sample |
| Invoice | CS: "Minta invoice" dari PO → Finance: antrean → periksa → terbitkan (nomor, jatuh tempo, PDF) → CS: kirim via `CommunicationComposer` |
| Pembayaran | CS/Finance unggah bukti → Finance: "Verifikasi" (cocok/sebagian/tolak). Status invoice berubah otomatis |
| Penyerahan | Pilih item + Batch + qty → checklist syarat (QC, pelunasan, qty aktual, dokumen) → unggah BA → tanggal terima → `DeadlineChip` klaim 7 hari |
| Pembatalan / pengakhiran | Banner merah di PO Induk/proyek. Langkah berurutan terlihat (Legal periksa → Ops inventarisasi → keputusan Direktur), setiap langkah dengan PIC dan status |

---

## 8. Data fetching & state

- Query key memakai yang dihasilkan Orval (`getGetPurchaseOrderQueryKey(id)`, dan seterusnya). `lib/query-keys.ts` hanya berisi helper invalidasi per domain, misalnya `invalidatePo(id)` untuk detail, daftar, transitions, dan dashboard terkait.
- Setelah transisi atau mutasi, invalidasi detail entitas, daftar, `transitions`, dashboard terkait, dan `notifications`.
- `staleTime` pendek (30–60 detik) untuk dashboard. Daftar dan detail di-refetch saat fokus jendela.
- Optimistic update hanya untuk aksi ringan (tandai notifikasi dibaca, centang checklist manual). Aksi keuangan dan transisi status **menunggu respon server**.
- Header `If-Match` dikirim dari kolom `version`. Respon `409` menampilkan dialog "Data telah diubah pengguna lain" dengan tombol muat ulang.
- Aksi keuangan mengirim `Idempotency-Key` (UUID per submit) untuk mencegah klik ganda.

### Peta error API → UI

| HTTP | UI |
| --- | --- |
| 400 | Error per field di form (dari Zod / respon BE) |
| 401 | Redirect ke `/login?next=…` |
| 403 | Toast "Anda tidak memiliki akses" atau halaman 403 |
| 404 | Halaman not found |
| 409 | Dialog konflik versi |
| 422 | `BlockedReasons` dalam dialog atau alert di atas form |
| 5xx / jaringan | Toast + tombol coba lagi. Sentry menangkap detail |

---

## 9. Form

- Skema Zod hasil generate Orval dipakai di form (`zodResolver`). Skema itu berasal dari DTO backend, sehingga aturan validasinya sama. Bila perlu aturan tambahan khusus UI, perluas dengan `.extend()` / `.refine()` di `features/<domain>/schemas.ts`, jangan ubah file generate.
- Pesan error dalam bahasa Indonesia (custom error map Zod).
- Field tanggal peristiwa diberi helper text, contoh: "Isi sesuai tanggal di surat pemberitahuan BPOM, bukan tanggal hari ini."
- Uang dan qty diketik dengan format lokal (`1.250.000,50`), lalu dikirim sebagai string desimal (`"1250000.50"`).
- Form panjang (PO, perjanjian) disimpan otomatis sebagai draft ke backend, tidak ke `localStorage`.
- Peringatan saat meninggalkan halaman dengan perubahan belum disimpan.

---

## 10. Notifikasi & realtime

- Lonceng di header: `Popover` daftar notifikasi, tandai dibaca, klik membuka record.
- Pembaruan: polling `GET /notifications?unread=1` tiap 30–60 detik, atau SSE `/notifications/stream` bila BE mengaktifkannya.
- **Web push (PWA):** minta izin setelah login pertama lewat dialog penjelasan (bukan pop-up browser mentah). Langganan dikirim ke `POST /push-subscriptions`.
- iPhone: tampilkan panduan "Tambahkan ke Layar Utama" karena push di iOS hanya aktif untuk PWA yang ter-install.

---

## 11. PWA

- `app/manifest.ts`: nama, ikon (192/512, maskable), `display: standalone`, `theme_color` sesuai brand, `start_url: /tugas-saya`.
- Service worker (Serwist):
  - Precache shell aplikasi dan aset statis.
  - API **tidak** di-cache untuk data keuangan dan status (network-only). Halaman offline sederhana: "Tidak ada koneksi".
  - Handler `push` dan `notificationclick` untuk membuka URL record.
- Tidak ada mode offline penuh di tahap ini (sesuai PRD).

---

## 12. Tema & desain

- shadcn dengan CSS variables. Tentukan `--primary` sesuai warna brand perusahaan. Mode terang wajib, mode gelap opsional.
- Peta warna status konsisten di seluruh aplikasi:

| Arti | Token | Contoh status |
| --- | --- | --- |
| Netral / belum mulai | `muted` | Draft, Belum Dimulai |
| Berjalan | `primary` / biru | Dalam Proses, Dalam Produksi, Dalam Pengajuan |
| Menunggu pihak lain | kuning/amber | Menunggu Klien, Menunggu Approval, Menunggu QC |
| Berhasil | hijau | Selesai, Lulus QC, Lunas, Disetujui, Diterbitkan |
| Bermasalah | merah/`destructive` | Terlambat, Tidak Lulus QC, Ditolak |
| Dihentikan | abu-abu gelap | Dibatalkan, Tidak Dilanjutkan, Diakhiri |

- Warna tidak boleh menjadi satu-satunya penanda. `StatusBadge` selalu menampilkan teks, dan `DeadlineChip` selalu menampilkan angka hari.
- Font: Inter atau Geist. Ukuran teks tubuh minimum 14 px (16 px di input mobile, supaya iOS tidak zoom otomatis).
- Aksesibilitas: komponen Radix sudah menangani fokus dan ARIA. Kontras warna minimal WCAG AA.

---

## 13. Format & lokal

`lib/format`:

```ts
formatRupiah("1250000.5")      // "Rp1.250.000,50"
formatQty("5000", "pcs")       // "5.000 pcs"
formatDate("2026-01-10")       // "10 Jan 2026"
formatDateTime(iso)            // "10 Jan 2026, 14.30 WIB"
formatRelativeDeadline(due)    // "H-3", "Hari ini", "Terlambat 2 hari"
statusLabel("menunggu_ttd_klien") // "Menunggu TTD Klien"
```

Semua tampilan waktu dikonversi ke `Asia/Jakarta`, terlepas dari zona waktu perangkat.

---

## 14. Testing

| Level | Cakupan | Alat |
| --- | --- | --- |
| Unit | `lib/format`, mapper error, helper ability | Vitest |
| Komponen | `TransitionActions`, `ReadinessChecklist`, `MoneyField`, `DataTable` | Vitest + Testing Library + MSW |
| E2E | 12 skenario UAT PRD, termasuk uji negatif (tombol nonaktif + alasan, akses URL terlarang → 403) | Playwright terhadap staging dengan seed data |
| Visual | Halaman kunci di lebar 375 px dan 1440 px | Playwright screenshot |
| Aksesibilitas | Halaman utama | `@axe-core/playwright` |

---

## 15. Environment & deployment

```
NEXT_PUBLIC_APP_NAME=
NEXT_PUBLIC_API_BASE=/api/v1
API_INTERNAL_URL=http://api:3000      # untuk server components / rewrites
OPENAPI_URL=../backend/openapi/openapi.json   # sumber spec untuk Orval (build time)
NEXT_PUBLIC_VAPID_PUBLIC_KEY=
NEXT_PUBLIC_SENTRY_DSN=
```

- Build `output: 'standalone'` → Docker image dari folder `frontend/`, di-deploy terpisah dari backend. Disajikan di belakang reverse proxy yang sama dengan API (`/` → web, `/api` → NestJS) supaya cookie tetap satu domain.
- CI frontend (dipicu oleh perubahan di `frontend/`): ambil `openapi.json` terbaru dari backend → `api:generate` → cek `git diff` di `generated/` (gagal bila ada perubahan yang belum di-commit) → lint → typecheck → unit → build → Playwright e2e di staging.
- Saat backend merilis perubahan kontrak, developer frontend menjalankan `api:generate`. Error TypeScript langsung menunjukkan bagian yang harus disesuaikan.

---

## 16. Urutan pengerjaan per fase (selaras PRD)

| Fase | Fokus frontend |
| --- | --- |
| Gerbang 0 | Setup Next.js + shadcn + Tailwind, layout & sidebar, auth, AbilityProvider, Orval + `fetcher.ts` dari spec awal backend, komponen dasar (`DataTable`, `StatusBadge`, `TransitionActions`, `EvidenceUploader`, `ActivityTimeline`), wireframe dari user flow |
| F1 | Klien, produk (sampel, kemasan), proyek, perjanjian, Document Center, Tugas Saya, pengaturan pengguna & peran, dashboard sederhana per peran |
| F2 | PO (3 jenis, item, tahap, komitmen), Approval Inbox + konfigurasi matriks, permintaan invoice, invoice, pembayaran, Deposit, rekonsiliasi, log komunikasi manual |
| F3 | BPOM, halaman Deadline (kalender + daftar), `DeadlineChip`, notifikasi + web push + PWA, `DelayReasonDialog`, pengaturan SLA / libur / template, `CommunicationComposer` (WA/email) |
| F4 | Produksi + `ReadinessChecklist` + `MaterialCheckTable`, Batch, QC, retained sample, inventory (master, lot, transaksi, opname, PR), penyerahan, komplain |
| F5 | Dashboard lengkap 5 peran + Critical Attention + grafik, laporan + ekspor, timeline komunikasi masuk |

---

## 17. Definition of Done per layar

- [ ] Data dari API asli (bukan mock) dengan tipe hasil generate
- [ ] Tombol aksi dari `available-transitions`, alasan blokir terlihat
- [ ] Menu dan aksi tersaring ability. Akses URL langsung ke data terlarang menampilkan 403
- [ ] State loading, kosong, dan error tertangani
- [ ] Nyaman di lebar 375 px (untuk layar lapangan) dan 1440 px
- [ ] Format rupiah, tanggal, dan qty sesuai lokal Indonesia
- [ ] Tab Dokumen dan Riwayat tersedia di halaman detail
- [ ] Test e2e skenario terkait lulus

---

## 18. Langkah implementasi & status

Perbarui checklist ini setiap kali satu langkah selesai.

- [x] **L1 — Kerangka Next.js.** Proyek dibuat di `frontend/` (TypeScript, App Router, Tailwind).
  - [x] shadcn/ui di-init (preset base-nova: Base UI, pakai prop `render`, bukan `asChild`) + komponen §6 terpasang.
  - [x] Paket §2 terpasang. TanStack Table v9 terpasang tetapi **sengaja tidak dipakai** (API baru, risiko); daftar memakai tabel/kartu ringan.
- [x] **L2 — Kontrak API.**
  - [x] `orval.config.ts` membaca spec backend (`npm run api:sync` menyalin `openapi.json` dari backend).
  - [x] `src/lib/api/fetcher.ts` (credentials, CSRF, Idempotency-Key, error mapper §8). `If-Match` menunggu optimistic lock di backend.
  - [x] `npm run api:generate` menghasilkan `src/lib/api/generated/`.
  - [x] `rewrites` `/api/*` → backend.
- [x] **L3 — Shell aplikasi.**
  - [x] Login + `proxy.ts` (Next 16 mengganti nama `middleware.ts` menjadi `proxy.ts`).
  - [x] Provider TanStack Query, Session, Ability (dari `/me`).
  - [x] Layout sidebar (menu disaring ability), header, Toaster.
  - [ ] Mobile bottom nav (saat ini sidebar menjadi sheet di ponsel).
  - [x] `lib/format` (rupiah, tanggal, status) + test Vitest.
- [ ] **L4 — Komponen dasar** §6: sudah `StatusBadge`, `TransitionActions` + `BlockedReasons`, `EvidenceUploader`, `DocumentList`, `ActivityTimeline`, `EmptyState` / `ErrorState` / `PageSkeleton`, `ClientSelect`. **Belum** `DataTable`/`ResponsiveList` sebagai komponen bersama (tiap halaman daftar masih menulis tabel/kartu sendiri).
- [ ] **L5 — CI & staging** (§15).
- [ ] **L6 — Alur end-to-end pertama.** Layar Klien (daftar, detail, form baru), Produk (+ iterasi sampel & tanggapan klien), Proyek, tab Dokumen, Tugas Saya dengan unggah bukti, tab Riwayat: **selesai dan lolos `tsc`, `eslint`, `vitest`, `next build`; smoke test API lewat proxy (login → buat klien → transisi → riwayat) berhasil**. Belum: test Playwright, uji unggah ke S3/MinIO nyata (MinIO belum bisa di-pull), form edit klien/kontak/produk/proyek, aksi tambah produk ke proyek.
- [ ] **L7 — Sisa Fase 1** (§16), lalu Skenario Uji 1. Sudah ada: Dokumen (8 kriteria pencarian BRD §29); Perjanjian (daftar, detail, klausul, addendum, transisi); **Pengguna** (daftar, dialog tambah/ubah: nama, WhatsApp, peran, aktif; pilihan peran dibatasi ke PIC Teknis bagi yang tidak boleh mengubah peran bebas); **Hari Libur** (tambah, ubah, hapus dengan konfirmasi; hanya Direktur). Belum: reset kata sandi (API belum ada), pengelolaan izin peran (`PUT /roles/:id/permissions`), form edit/tambah kontak klien, test Playwright.
- [x] **Dashboard Direktur** (BRD §25, awal F5): halaman `/` untuk Direktur, memuat *Critical Attention*, 7 kartu angka bertaut ke daftar terfilter, dan penanda modul yang menyusul. Data dari `GET /dashboard/director`; polling 60 dtk. Peran lain yang membuka `/` diarahkan ke `/tugas`. **Belum:** grafik, dan angka PO/produksi/invoice/Deposit/BPOM/komplain (menunggu modulnya).
- [x] **Dashboard CS, Legal, Ops** (BRD v1.0 §26–28, `features/dashboard/role-dashboards.tsx`): halaman `/` memilih dashboard menurut peran (Direktur → ringkasan perusahaan; CS/Legal/Ops → dashboard sendiri; PIC Teknis & Finance → Tugas). Kartu angka bertaut ke daftar, daftar ringkas yang bisa diklik, dan blok "Menyusul bersama modulnya" untuk bagian BRD yang modulnya belum ada.
- [x] **Notifikasi BPOM, Deadline, dan notifikasi in-app (F3).** `/bpom` (daftar, filter status, pengajuan baru), `/bpom/[id]` (aksi dari `available-transitions`, alasan guard dari backend, ubah data/tiga tanggal, kartu deadline DL-01, tab Tugas/Dokumen/Riwayat), tab BPOM di detail produk, `/deadline` dan `/deadline/[id]` (koreksi tanggal peristiwa dengan alasan, tandai terpenuhi, batalkan, riwayat), lonceng notifikasi di header (hitung belum dibaca, tandai dibaca; polling 60 detik), dashboard CS (produk dalam proses BPOM) dan Legal (deadline berjalan/terlewat/produksi pertama mendekati batas). Belum: layar kelola aturan deadline dan SLA, penutupan DL-01 saat produksi dimulai (menunggu modul produksi), uji visual di browser dan Playwright.
- [x] **Persetujuan (Approval Inbox)** `/persetujuan` (tab Menunggu saya / Semua yang menunggu / Sudah diputuskan, baca-saja) dan kartu `EntityApproval` di detail Perjanjian (status, pengusul, keputusan + catatan). Keputusan dibuat lewat tombol transisi di halaman perjanjian. **Belum:** layar kelola matriks approval, jenis transaksi selain perjanjian.
- [x] **Purchase Order (F2-b)**: `/po` (daftar, filter jenis/status, cari nomor, "PO baru") dan `/po/[id]` (header + `TransitionActions` dari `available-transitions`, kartu verifikasi Legal/Ops dan dokumen TTD, tab Item, Tahap & komitmen, PO Parsial, Dokumen, Riwayat). Form: buat PO (jenis, PO Induk untuk Parsial, Deposit/DP kosong = default backend), ubah data (termasuk tanggal TTD klien), tambah/ubah/hapus item, tambah tahap, "Buat PO Parsial" dari PO Induk. Input uang/qty memakai `DecimalInput` (string desimal, tidak pernah `number`). Banner merah bila PO dibekukan. Aturan ditolak backend tampil lewat `BlockedReasons`. Data contoh: `npm run db:seed:demo` (backend) membuat PO draft, PO menunggu verifikasi, dan PO Induk 4 tahap. **Belum:** `MoneyField`/`QtyField` berformat Indonesia (kini input polos), `CommitmentProgress` visual, pemilih produk/PO berbasis `EntityPicker` (kini `<select>`), kartu approval PO di inbox (backend baru mengenal approval perjanjian), tab PO di detail Klien/Proyek, test Vitest/Playwright untuk layar PO.
- [x] **Penyebab tertunda + PO di dashboard (F3-c)**: kartu "Penyebab tertunda" di detail Tugas (`features/tasks/delay-reason-card.tsx`: kategori + pihak penyebab, catatan wajib untuk "Lainnya", pesan penolakan backend lewat `BlockedReasons`). Dashboard Direktur: kartu "PO aktif", panel keterlambatan menurut pihak penyebab, *Critical Attention* PO; dashboard CS: PO menunggu TTD klien; dashboard Legal: PO menunggu verifikasi Legal; Persetujuan menautkan ke `/po/[id]`. **Belum:** filter "perlu penyebab" di daftar Tugas, grafik.
- [x] **Layar data induk (menutup celah UI)** (`features/master/*`, kerangka `FormDialog`): klien (Ubah data, Tambah/Ubah kontak), produk (Ubah data; Catat tanggapan klien kini memilih Berita Acara dari dokumen produk), proyek (Ubah data + PIC CS/Legal/Ops lewat `GET /users/directory`, Tambah produk), perjanjian (Perjanjian baru, Ubah data termasuk tanggal TTD/mulai/berakhir, Tambah klausul, Tambah addendum). Penolakan backend tampil lewat `BlockedReasons`. Diuji dengan skrip Playwright sekali pakai (bukan test tetap). **Belum:** layar pengaturan aturan deadline/SLA dan matriks approval, hapus kontak/klausul, hapus produk dari proyek.
- [x] **Laporan (`/laporan`)**: menu Laporan (subject `Report`), pilih laporan, filter dibentuk dari katalog backend (tanggal, pilihan, PIC, klien), pratinjau tabel berhalaman, tombol **Unduh Excel** (tautan ke `/api/v1/reports/:code/export?…`). Daftar RP-05..09 tampil sebagai "Menyusul bersama modulnya". **Belum:** ekspor PDF, grafik.
- [x] **Menu baca-saja disembunyikan.** Item menu data induk (Klien, Produk, Proyek, Notifikasi BPOM, Purchase Order, Perjanjian) bertanda `needsAction` di `nav.ts`: tampil hanya bila peran punya aksi selain melihat (buat, ubah, verifikasi, setujui, usulkan, delegasi). Direktur dikecualikan (mengawasi). Ini kenyamanan UI; halaman tetap bisa dibuka lewat tautan dari dashboard dan backend tetap menegakkan hak akses.
- [x] **Layar pengaturan**: `/pengaturan/aturan-deadline` (angka, satuan, aktif per aturan kontraktual dan SLA; berlaku untuk deadline baru) dan `/pengaturan/matriks-approval` (daftar alur per jenis transaksi, editor langkah periksa/setujui + peran, rentang nilai, mode). Matriks hanya untuk Direktur; Aturan Deadline untuk yang punya izin ubah penuh. Kode: `features/settings/*`. **Belum:** edit jadwal pengingat, edit peran penanggung jawab aturan.
- [x] **Tugas**: tombol "Tugas baru" + form (entitas, aktivitas, PIC, tanggal mulai, wajib bukti), "Ubah PIC", tab "Tugas" di detail Klien/Produk/Proyek. **Belum:** field deadline (menunggu Deadline Engine F3), tindak lanjut `nextTask`, alasan keterlambatan (§23).
- [x] **Keuangan (F2-c)**: grup menu **Keuangan** dengan `/keuangan/permintaan` (daftar, filter status/jenis, "Permintaan baru" untuk CS, detail dengan aksi dari `available-transitions`, dialog **Terbitkan invoice** untuk Finance memakai `POST /invoices`, alasan blokir dari backend), `/keuangan/invoice` (filter klien/status/jenis/terlambat; detail: ringkasan nilai, dibayar, sisa, jatuh tempo, aksi kirim/batal, tab Pembayaran, Dokumen, Riwayat) dan `/keuangan/pembayaran` (antrean, bawaan "menunggu verifikasi"). `PaymentRow` dipakai di dua tempat: lampirkan bukti (unggah lalu `PATCH /payments/:id`), verifikasi, tolak. Tab **Tagihan** di detail PO (permintaan + invoice PO itu, tombol "Minta invoice" untuk CS pada PO aktif). Menu Invoice dan Pembayaran disembunyikan untuk CS (hanya `view:own`, daftarnya selalu kosong; `hideForRoles` di `nav.ts`); CS melihat nomor dan status invoice lewat permintaannya. `TransitionActions` menerima `labels` untuk teks tombol per layar (`financeActionLabel`: `reject` = "Tolak"). Status invoice/pembayaran/permintaan tidak dihitung di UI: hanya ditampilkan (`isOverdue` dari backend). **Belum:** rekonsiliasi (sisa F2-d), kartu keuangan di dashboard Finance/Direktur, unduh PDF invoice.
- [x] **Deposit (F2-d)**: menu **Deposit** di grup Keuangan (`/keuangan/deposit`: filter klien/status/lewat batas pengembalian; kolom PO Induk, Klien, Nilai, Diterima, Batas kembali, Status) dan detail `/keuangan/deposit/[id]` (ringkasan, kartu **Syarat pengembalian** dari `settlement` backend: komitmen, invoice lunas, permintaan terbuka; tab Pengembalian berisi transfer + bukti, Dokumen, Riwayat). Semua aksi dari `available-transitions` (`depositActionLabel`); dialog **Catat komitmen selesai** (hanya Ops, tanggal peristiwa) dan **Catat transfer pengembalian** (tanggal + unggah bukti; Finance). Ops memegang izin `approve Deposit` di matriks tetapi langkah approval milik Direktur, jadi tombol keputusan/persetujuan hanya ditampilkan untuk Direktur dan tombol pemeriksaan untuk Legal (backend tetap menegakkan). Tab Tagihan di PO Induk menampilkan kartu Deposit. `FormDialog` kini menampilkan galat validasi biasa (bukan hanya `ApiError`). **Belum:** rekonsiliasi, kartu Deposit di dashboard Direktur/Finance.
- [x] **Rekonsiliasi (F2-d)**: menu **Rekonsiliasi** di grup Keuangan (`/keuangan/rekonsiliasi`: filter status/jenis, tombol "Rekonsiliasi baru" untuk peran yang boleh membuat) dan detail `/keuangan/rekonsiliasi/[id]` (ringkasan, qty awal/aktual, selisih yang dihitung backend, dasar perhitungan, status approval, tab Transaksi/Dokumen/Riwayat). Dialog buat/ubah draft (`ReconciliationDialog`: PO, jenis, qty, Deposit, nilai, dasar) dan **Catat penyelesaian** (`SettlementDialog`: tanggal + bukti untuk refund/rebate/biaya tambahan). Aksi dari `available-transitions` (`reconciliationActionLabel`); tombol setujui/tolak hanya ditampilkan untuk Direktur (backend tetap menegakkan). **Belum:** pembuatan dari PO/produksi, kartu rekonsiliasi di dashboard.
- [x] **Rapikan F3: deadline dan notifikasi**: `/deadline` kini punya tampilan **Daftar** (filter cakupan/status/aturan, kolom sisa waktu) dan **Kalender** bulanan (`DeadlineCalendar`, data dari `GET /deadlines?dueAfter&dueBefore`, tanpa hitung tanggal di UI). `DeadlineChip` (`components/app/deadline-chip.tsx`: H-n / Hari ini / Terlambat n hari; netral, kuning H-3, merah terlambat; memakai `daysLeft` dari backend) dipakai di daftar/detail deadline dan Deposit siap dikembalikan. Halaman `/notifikasi` (semua notifikasi, filter belum dibaca, tandai dibaca/semua, klik membuka record) dan tautan "Lihat semua notifikasi" di lonceng. Peta entitas (`entityHref`) kini mencakup PO, tugas, dokumen, Deposit, rekonsiliasi, invoice, dan permintaan invoice, sehingga notifikasi alur keuangan bisa dibuka. **Belum:** web push/PWA, navigasi bawah mobile, `DeadlineChip` di header PO/BPOM, notifikasi email/WA.
- [x] **Kesiapan produksi (F4-a)**: grup menu **Operasional** → **Kesiapan Produksi** (`/produksi`: filter klien/status, kolom prasyarat terpenuhi dan `DeadlineChip` 30 HK; tombol "Buka kesiapan" memilih PO Sekaligus/Parsial aktif dan membuat checklist untuk semua itemnya) dan detail `/produksi/[id]` (ringkasan, banner kemasan khusus belum disetujui, tab Checklist/Dokumen/Riwayat). Checklist menandai tiap prasyarat "Dihitung sistem" atau "Manual"; prasyarat manual dicatat lewat `ReadinessCheckDialog` (tanggal peristiwa + bukti bila wajib) dan bisa dibatalkan selama status menunggu; tombol "Perbarui prasyarat otomatis". "Tandai Siap Produksi" dan "Kembalikan" dari `available-transitions` (alasan prasyarat yang kurang tampil per baris). **Belum:** Batch/QC (status produksi seterusnya), tautan dari detail PO, kartu kesiapan di dashboard Ops.
- [x] **Batch dan QC (F4-b)**: tab **Batch** pada detail kesiapan (`/produksi/[id]`: ringkasan qty PO/rencana/aktual/selisih dari `quantities`, daftar Batch, tombol Tambah Batch saat item siap/produksi, aksi "Nyatakan produksi selesai" dari `available-transitions`) dan halaman **`/produksi/batch/[id]`** (transisi Batch lewat `TransitionActions`; dialog ubah rencana, catat qty aktual, penyebab kendala dari `delay-reasons`, persetujuan kelebihan qty berbukti; tab QC per percobaan dengan dialog isi tanggal/hasil/dokumen dan aksi mulai/lulus/tidak lulus/periksa ulang beserta alasan blokir dari backend; tab Retained sample; Dokumen; Riwayat). `batchStatus`, `qcStatus`, label aksi di `lib/format/status.ts`. Dialog di `features/production/batch-dialogs.tsx`. Belum: daftar Batch lintas item PO, pengingat masa simpan retained sample.
- [x] **Persediaan (F4-c)**: grup **Operasional** → **Persediaan**, **Purchase Request**, **Stock Opname**. `/persediaan` (tab Peringatan dari `/inventory/alerts`, Bahan baku, Kemasan dengan stok fisik/teralokasi/tersedia dan penanda di bawah minimum, Lot dengan filter mutu/kedaluwarsa/nomor lot, Pemasok & lokasi; dialog master, "Terima barang"). `/persediaan/lot/[id]`: ringkasan saldo, `TransitionActions` mutu lot (luluskan/tolak/tandai kedaluwarsa), dialog transaksi (jenis, qty, lokasi tujuan, bukti untuk penyesuaian) dan alokasi ke PO, tab Transaksi/Alokasi (lepas)/Riwayat. `/persediaan/purchase-request` dan `[id]` (transisi dari backend, item, riwayat; dialog PR juga dipakai untuk usulan dari material-check). `/persediaan/opname` dan `[id]` (isi hasil hitung per lot, selisih dari sistem, ajukan/setujui/kembalikan lewat `TransitionActions`). Di tab **Item** PO: tombol "Cek kesiapan bahan" membuka `MaterialCheckPanel` (kebutuhan, teralokasi, bebas, karantina, dipesan, kurang, status; "Usulkan Purchase Request" bila ada kekurangan tanpa PR). Di detail produk: tab **BOM** (`BomEditor`, simpan sebagai daftar lengkap). Label status ada di `status.ts`, invalidasi di `invalidateInventory`. Teruji dengan Playwright (alur terima → karantina → transaksi ditolak → lulus → peringatan → PR diajukan Ops dan disetujui Direktur → opname → saldo berubah; BOM → material-check → PR dari usulan). Dashboard Ops menampilkan dua angka (kritis/lainnya) dan daftar peringatan stok yang menaut ke `/persediaan` atau detail lot. **Belum:** unggah/pindah massal, `retained sample` memakai lokasi, tautan PR ke penerimaan lot.
- [x] **Tanda tangan elektronik + QR**: di `/dokumen/[id]` tombol **Tanda tangani** (untuk peran yang diizinkan dan versi terbaru PDF) membuka `SignDialog` (kanvas `SignaturePad`, atau pakai tanda tangan tersimpan / "Gambar ulang", opsi simpan, alasan), tab **Tanda tangan (N)** berisi QR + tautan verifikasi per penandatangan. Halaman publik tanpa login `/verifikasi/[token]` (sah / berubah / tidak dapat diperiksa / tidak ditemukan); `/verifikasi` ditambahkan ke `PUBLIC_PATHS` di `proxy.ts`. **Belum:** tanda tangan klien lewat tautan, sertifikat digital.
- Catatan UI: (1) **menu disaring dengan dua cara**: `can(read, subject)` untuk menu biasa, dan izin tanpa batasan (`useCanUnrestricted`, padanan `canUnrestricted` backend) untuk menu administratif (`gate: "manage"`: Dashboard, Hari Libur), karena `can()` tingkat modul ikut meloloskan aturan bersyarat scope `assigned`; (2) tombol buat data induk otomatis hilang untuk peran `assigned` karena backend tidak lagi mengiklankan izin `create`-nya; (3) judul halaman tugas "Semua Tugas" untuk yang melihat semua (Direktur, Ops), "Tugas Saya" untuk lainnya; (4) port dev FE 3002 (3001 dipakai Gotenberg di `docker-compose`).
- [x] **F4-d — UI Penyerahan dan BA Serah Terima (FR-DL-01/02, BR-09/10, DL-05).** `/penyerahan` (daftar: filter status dan metode, `nuqs`) dan `/penyerahan/[id]` (header + `TransitionActions` dari `available-transitions`: `ship`, `receive`; tab Item, BA Serah Terima, Dokumen, Riwayat). `features/delivery/delivery-dialogs.tsx`: `DeliveryDialog` (PO aktif, metode, rencana, lokasi, dan Batch **lulus QC** dengan qty terisi otomatis dari qty aktual; alasan penolakan backend, mis. pelunasan belum lunas, tampil lewat `BlockedReasons`) dan `HandoverDialog` (tanggal terima dengan helper "tanggal kejadian di BA, bukan hari ini", penerima, unggah BA wajib). Menu "Penyerahan" (subject `Delivery`; tersembunyi untuk PIC Teknis), label status/metode/aksi di `lib/format/status.ts`, `invalidateDelivery`, tautan notifikasi dan deadline `deliveries` → `/penyerahan`. Tombol Ubah/Catat BA hanya tampil sesuai ability `update`; kelayakan tetap dari backend. Diverifikasi dengan Playwright terhadap data dev: menu per peran, dialog, qty otomatis, dan penolakan karena pelunasan belum ada. **Belum:** alur sukses penuh di UI (butuh invoice pelunasan lunas di data dev), tab/kartu penyerahan di detail PO, tombol buat penyerahan dari halaman Batch.
- [x] **F4-e — UI Komplain (FR-CP-01, DL-05).** `/komplain` (daftar: pencarian tiket/uraian, filter status, jenis, "hanya terbuka", "di luar batas klaim"; penanda "di luar batas" per baris) dan `/komplain/[id]` (header + `TransitionActions`: `start`, `ask_client`, `client_replied`, `resolve`, `reject`; banner bila dilaporkan setelah batas klaim; kartu uraian dan hasil penanganan; tab Bukti dengan `EvidenceUploader` dan Riwayat). `features/complaints/complaint-dialogs.tsx`: `ComplaintDialog` (jenis, tanggal komplain dengan helper "tanggal klien menyampaikan keluhan, bukan hari ini", PO, penyerahan diterima, Batch dari penyerahan, atau klien untuk jenis "Lainnya" tanpa PO) dan `ComplaintEditDialog` (uraian + hasil penanganan). Tab **Komplain** di detail Batch (`/produksi/batch/[id]`) dan tombol **Catat komplain** di detail penyerahan yang sudah diterima (penyerahan terisi). Menu "Komplain" (tersembunyi untuk Finance dan PIC Teknis), label di `lib/format/status.ts`, `invalidateComplaints`. `BlockedReasons` tidak lagi menampilkan alasan tunggal yang kalimatnya sama dengan judul (`lib/api/reasons.ts`, 4 test). Diverifikasi dengan Playwright terhadap data dev: menu per peran, daftar kosong, dialog, penolakan jenis terlihat tanpa penyerahan. **Belum:** alur sukses penuh di UI (butuh penyerahan yang sudah diterima di data dev), kartu komplain di dashboard.
- [x] **UI Communication Log manual (FR-CM-01).** `/komunikasi` (linimasa; filter pencarian, kanal, arah, topik, ada/belum tindak lanjut; tombol **Catat komunikasi**) dan tab **Komunikasi** di detail klien (`/klien/[id]`, klien terkunci). `features/communications/communication-dialogs.tsx`: `CommunicationDialog` (klien, kontak dari klien itu, kanal, arah, waktu komunikasi dengan batas "sekarang", topik dengan penjelasan siapa yang melihat, subjek, ringkasan, lampiran dari dokumen klien di Document Center), `CommunicationEditDialog` (topik, subjek, ringkasan), `FollowUpDialog` (PIC wajib, judul opsional). `communication-list.tsx` menampilkan catatan, lampiran, pencatat, status dan batas tugas tindak lanjut. Menu "Komunikasi" (subject `CommunicationLog`, tersembunyi untuk PIC Teknis dan Finance karena tanpa izin), label di `lib/format/status.ts`, `invalidateCommunications`. **Belum:** `CommunicationComposer` (kirim WA/email dari template), tautan entitas (PO/proyek) dari dialog.
- [x] **UI Hak Akses Modul (FR-UA-03).** `/pengaturan/hak-akses` (menu "Hak Akses Modul", hanya Direktur): pilih peran, atur per modul tingkat akses, cakupan data, dan hak khusus (Verifikasi/Setujui/Usulkan/Delegasi); modul yang diubah ditandai, ringkasan perubahan dikonfirmasi sebelum `PUT /roles/:id/permissions`. Logika murni di `features/settings/role-permissions.ts` (6 test): modul yang tidak diubah memakai baris aslinya, jadi tidak ada izin yang berubah diam-diam. **RBAC menu:** tiap item `NAV` punya `module`; sidebar menampilkan item bila `menuModules` dari `GET /me` memuat modul itu dan ability membolehkan `read` (item konfigurasi `gate: "manage"` perlu izin ubah tanpa batas scope; `onlyRoles` untuk Matriks Approval). Kolom **Tampil di menu** di layar mengubah `menuModules`. Pengecualian kode yang tersisa: `hideForRoles` CS untuk Invoice dan Pembayaran (daftarnya selalu kosong bagi CS). Catatan lama tentang `needsAction`: Menu data induk dan operasional (Klien, Produk, Proyek, BPOM, PO, Komplain, Surat Hukum, Kesiapan Produksi, Penyerahan, Persediaan, Purchase Request, Stock Opname, keuangan, Perjanjian) hanya tampil bila peran punya aksi selain Lihat (`needsAction`; Direktur dikecualikan), jadi Legal tidak lagi melihat grup Operasional hanya karena boleh melihatnya. Diverifikasi dengan Playwright: mengubah Persediaan Finance menjadi Tanpa akses menghilangkan menu Persediaan, Purchase Request, dan Stock Opname di sesi Finance berikutnya; dipulihkan lagi.
- [x] **Laporan RP-05/06/07 di `/laporan`**: kolom `money` ditampilkan dengan format Rupiah dan `qty` dengan format kuantitas, rata kanan; daftar laporan yang menyusul hanya RP-08/RP-09.
- [x] **Dashboard BRD §25–28**: kartu dan daftar baru di dashboard Direktur (produksi, BPOM, invoice, Deposit, komplain), CS (komplain, jadwal penyerahan), dan Ops (produksi, QC, siap diserahkan). `Stat` menerima nilai teks (Deposit berformat Rupiah).
- [x] **Laporan RP-08/RP-09 di `/laporan`**: filter dibentuk dari katalog (tampilan lot/opname, jenis barang, status); tidak ada lagi laporan yang "menyusul".
- [x] **Surat Hukum (`/hukum`, `/hukum/[id]`)**: daftar dengan filter status/jenis, dialog surat baru (perjanjian bertanda tangan), ubah isian menurut status, transisi dari `available-transitions`, tab Surat (unggah draf) dan Riwayat, kewajiban pada pengakhiran, peringatan FM > DL-09. Dashboard Legal memuat kartu dan daftar surat; bagian "menyusul" Legal kosong.
- [x] **Pilihan kemasan produk + Kesiapan Kemasan (notes meeting 12 Des 2026, poin 6).** Komponen `features/packaging`: `PackagingPicker` (pilih kemasan + gambar langsung tampil; dipakai di `/produk/baru` dan dialog Ubah data produk; daftar dibaca lewat izin Produk) dan `PackagingImage` (tab Rincian produk). Ops: kolom **Aksi** pada daftar `/persediaan` tab Kemasan (`PackagingActions`): unggah/ganti gambar (`PackagingImageDialog`, memakai `EvidenceUploader` dengan prop `imageOnly`), ubah (nama, jenis, ukuran, pemasok, stok minimum), dan hapus dengan konfirmasi (alasan penolakan backend tampil sebagai toast); penanda "tanpa gambar" di samping nama. Klik baris (atau kodenya) membuka `PackagingDetailDialog` (hanya baca: gambar, jenis, ukuran, pemasok, klien, stok, dan daftar lot yang tertaut ke `/persediaan/lot/[id]`). Checklist `/produksi/[id]` dikelompokkan menjadi Kesiapan produksi, Kesiapan kemasan, dan Kesiapan bahan baku (pengelompokan hanya tampilan, kode prasyarat di `CHECK_GROUPS`; kelayakan tetap dari backend). Diverifikasi dengan Playwright (Ops unggah gambar, CS memilih kemasan di Produk baru, checklist terkelompok).
- [x] **Dashboard PIC Teknis dan Finance + tooltip Hak Akses Modul.** Beranda `/` kini punya dashboard untuk semua peran (`PicDashboard`, `FinanceDashboard` di `features/dashboard/role-dashboards.tsx`); Dashboard menjadi menu pertama di setiap peran. Layar `/pengaturan/hak-akses`: tooltip pada tiap hak khusus (Verifikasi, Setujui, Usulkan, Delegasi) dan "Tampil di menu", serta `title` pada dropdown tingkat dan cakupan; teksnya di `FLAG_HELP`, `LEVEL_HELP`, `SCOPE_HELP`, `MENU_HELP` (`features/settings/role-permissions.ts`).
- [x] **Input uang berformat rupiah.** `MoneyInput` (`features/po/decimal-input.tsx`): awalan "Rp", ribuan bertitik dan desimal berkoma selagi mengetik, kursor tetap di tempatnya; nilai yang dilaporkan tetap string desimal bertitik (aturan emas #9). Dipakai di semua isian nilai uang: nilai PO (buat dan ubah), harga satuan item, nilai tagihan permintaan invoice, nilai pembayaran, nilai penyesuaian rekonsiliasi, dan batas nilai matriks approval. Isian persen dan qty tetap memakai `DecimalInput`. Test: `decimal-input.test.ts`.

