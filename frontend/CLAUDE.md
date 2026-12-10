# CLAUDE.md — frontend (Next.js + shadcn/ui)

Baca juga `../CLAUDE.md` (aturan emas & glosarium) dan `../docs/FE-NextJS-Technical-Spec.md` (spesifikasi lengkap, checklist status di §18). User flow per peran ada di `../docs/Desain-Sistem-UserFlow-ERD-LRS.md`.

## Stack

Next.js App Router + React + TypeScript strict · Tailwind + **shadcn/ui** (Radix) · lucide-react · TanStack Query · TanStack Table · react-hook-form + Zod · **Orval** (client dari OpenAPI backend) · nuqs · CASL (`@casl/react`) · date-fns (locale `id`) · sonner · Serwist (PWA) · Vitest + Testing Library + MSW · Playwright.

## Perintah

Cek `package.json` terlebih dahulu. Bila sebuah script belum ada, buat dengan nama di bawah ini.

```bash
npm run dev                  # Next.js dev server (API diteruskan ke backend lewat rewrites /api/*)
npm run api:generate         # Orval: baca OpenAPI backend → src/lib/api/generated/
npm run lint && npm run typecheck
npm test                     # Vitest
npm run test:e2e             # Playwright
npx shadcn@latest add <komponen>
```

Sumber OpenAPI untuk Orval diatur di env `OPENAPI_URL`, default `../backend/openapi/openapi.json`.

## Struktur

```
src/
├─ app/(auth)/…              # login, 2fa
├─ app/(app)/…               # layout + halaman per modul (nama route bahasa Indonesia: klien, produk, po, keuangan/invoice, …)
├─ components/ui/            # komponen shadcn (boleh dikustom)
├─ components/app/           # komponen bisnis bersama (DataTable, StatusBadge, TransitionActions, …)
├─ components/layout/        # sidebar, header, bottom nav mobile
├─ features/<domain>/        # hooks.ts (bungkus hook generate), columns.tsx, form.tsx, schemas.ts
└─ lib/
   ├─ api/generated/         # HASIL ORVAL — JANGAN DIEDIT MANUAL
   ├─ api/fetcher.ts         # mutator Orval: credentials, If-Match, Idempotency-Key, error mapper
   ├─ auth/                  # session + AbilityProvider
   ├─ format/                # rupiah, tanggal, qty, status (label + warna)
   └─ query-keys.ts          # helper invalidasi per domain
```

## Aturan wajib frontend

- **Data hanya lewat hook hasil Orval** (dibungkus di `features/<domain>/hooks.ts` bila perlu). Jangan `fetch` manual ke API, dan jangan menulis tipe response sendiri.
- **Setelah backend mengubah API**, jalankan `npm run api:generate`. Perbaiki semua error TypeScript yang muncul, dan commit folder `generated/`.
- **Tombol aksi status selalu dari `GET /:id/available-transitions`** lewat `<TransitionActions>`. Tombol yang terblokir tampil nonaktif dengan alasan (`reasons[]`). Jangan menghitung kelayakan di UI.
- **Error 422 ditampilkan dengan `<BlockedReasons>`.** Peta error lainnya: 400 → error per field, 401 → `/login?next=`, 403 → halaman/toast akses ditolak, 409 → dialog konflik versi.
- **Hak akses UI dari ability `/me`** (`<Can>` / `ability.can`). Menyembunyikan menu atau tombol hanya untuk kenyamanan, karena keamanan tetap di backend.
- **Label status bahasa Indonesia** ada di `src/lib/format/status.ts` dengan tipe `Record<EnumDariGenerate, StatusMeta>`, sehingga status baru dari backend memaksa label ditambahkan. `<StatusBadge>` selalu menampilkan teks, bukan warna saja.
- **Uang & qty:** input memakai `MoneyField` / `QtyField` (format `1.250.000,50`), dikirim sebagai string desimal. Tampilan memakai `formatRupiah`, `formatQty`. Jangan memakai `parseFloat` untuk uang.
- **Tanggal:** tampilkan di `Asia/Jakarta` dengan locale `id`. Field **tanggal peristiwa** (BPOM, BA serah terima, teguran) diberi helper text bahwa yang diisi adalah tanggal kejadian, bukan hari ini.
- **Form:** react-hook-form + `zodResolver` memakai skema Zod hasil generate. Aturan khusus UI ditambahkan lewat `.extend()` / `.refine()` di `features/<domain>/schemas.ts`.
- **Aksi keuangan & transisi:** tidak memakai optimistic update. Kirim `Idempotency-Key` per submit, dan nonaktifkan tombol saat request berjalan.
- **Mobile:** layar lapangan (Tugas Saya, Approval, unggah bukti, notifikasi) harus nyaman di lebar 375 px.
  - Tabel → `ResponsiveList` (kartu) di bawah `md`.
  - Form panjang → `Drawer`.
  - Input font ≥ 16 px.
- **Halaman detail** memakai pola tetap: header (kode, nama, `StatusBadge`, `DeadlineChip`, `TransitionActions`) → `Tabs` (Ringkasan, Detail/Item, Dokumen, Tugas, Komunikasi, Riwayat).
- **Teks UI bahasa Indonesia.** Kode dan identifier bahasa Inggris.

## Pola menambah layar

1. Cari user flow peran terkait (dokumen desain) dan FR di `../docs/PRD.md`.
2. Pastikan endpoint sudah ada di OpenAPI. Bila belum, kerjakan backend dulu, lalu `npm run api:generate`.
3. `features/<domain>/`: `columns.tsx` (DataTable), `form.tsx`, `schemas.ts`, `hooks.ts`.
4. Halaman di `app/(app)/<route>/` hanya untuk komposisi: daftar (`DataTable` + filter `nuqs`), detail (pola header + tabs), dan form.
5. Tangani state loading (`PageSkeleton`), kosong (`EmptyState`), dan error (`ErrorState`).
6. Test: komponen dengan logika (Vitest + MSW) dan alur utama (Playwright), **termasuk aksi yang harus ditolak dan akses URL terlarang**.
7. Periksa Definition of Done di spec §17, lalu centang checklist §18 bila menyelesaikan langkah.

## Jangan

- Mengedit `src/lib/api/generated/`.
- Menyimpan token atau data sensitif di `localStorage`. Auth memakai cookie httpOnly dari backend.
- Menghardcode daftar status, angka bisnis (30 HK, 30%, ±10%), atau hitung deadline di UI. Semuanya datang dari API.
- Meng-cache data keuangan/status di service worker (network-only).
