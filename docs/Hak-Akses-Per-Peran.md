# Hak Akses per Peran dan Panduan Penggunaan

Dokumen ini menjelaskan apa yang boleh dan tidak boleh dilakukan setiap peran di aplikasi, lengkap dengan panduan kerja harian. Untuk administrator, dokumen ini juga menjelaskan cara hak akses ditegakkan.

Sumber kebenaran teknis: `backend/prisma/seed.ts` (konstanta `MATRIX`, disalin ke tabel `role_permissions`), `backend/src/common/authz/modules.ts` (peta modul ke subject), dan `Desain-Sistem-UserFlow-ERD-LRS.md` (matriks asli dari BRD). Bila dokumen ini berbeda dengan kode, kodenya yang berlaku, lalu dokumen ini diperbarui.

## 1. Cara membaca hak akses

### Tindakan

| Kode | Tindakan di API | Artinya |
| --- | --- | --- |
| K | `manage` | Kelola: buat, ubah, jalankan transisi status. Sudah mencakup Lihat |
| L | `view` | Lihat saja |
| S | `approve` | Setujui sesuai matriks approval. Sudah mencakup Lihat |
| V | `verify` | Verifikasi atau periksa (misalnya Legal memeriksa PO). Sudah mencakup Lihat |
| U | `submit` | Usulkan atau ajukan. Hanya melihat usulan milik sendiri |
| D | `delegate` | Menetapkan atau mengubah PIC tugas |
| `-` | | Tanpa akses. Menu tidak tampil dan API menjawab 403 |

### Cakupan data (scope)

| Tanda | Scope | Artinya |
| --- | --- | --- |
| tanpa tanda | `all` | Seluruh data modul tersebut |
| `*` | `assigned` | Hanya record yang terkait tugas yang ditunjuk kepada pengguna (PIC atau penugasan aktif). Difilter di query, bukan hanya disembunyikan di UI |
| (khusus U) | `own` | Hanya usulan yang dibuat sendiri |

### Tiga lapis pemeriksaan

1. **Menu dan tombol di UI** menyesuaikan hak akses. Ini hanya kenyamanan.
2. **API** memeriksa hak akses pada setiap endpoint (`@CheckAbility`) dan menyaring data di query (`accessibleBy`). Ini yang menentukan.
3. **State machine** memeriksa syarat bisnis sebelum status berubah. Bila syarat belum terpenuhi, API menjawab 422 `BUSINESS_RULE_VIOLATION` dengan alasan dalam bahasa Indonesia. UI menampilkan alasan itu pada tombol yang redup.

Akibatnya: punya izin **Kelola** tidak berarti semua tombol aktif. Tombol aktif hanya bila izin cocok **dan** syarat bisnis terpenuhi.

## 2. Matriks hak akses

Sumber: seed `MATRIX`. K = Kelola, L = Lihat, S = Setujui, V = Verifikasi, U = Usulkan, D = Delegasi, `*` = hanya yang ditugaskan.

| Modul | Direktur | CS | Legal | Mgr Ops | PIC Teknis | Finance |
| --- | --- | --- | --- | --- | --- | --- |
| Dashboard | K (semua) | L\* | L\* | L\* | L\* | L\* |
| Klien | L | K | L (rujukan) | L (rujukan) | - | - |
| Produk (sampel, kemasan, BOM) | L | K | L (rujukan) | K | K\* | - |
| Proyek dan Perjanjian | S | L\* | K | L (rujukan) | - | - |
| Notifikasi BPOM | L | K | V | K | K\* | - |
| Purchase Order | S | K | V | V + S | - | - |
| Approval (antrean persetujuan) | S | U | V | U + V + S | U | V |
| Produksi dan Batch | L | - | - | K | K\* | - |
| Persediaan (bahan, lot, PR, opname) | L + S | - | - | K | - | - |
| Quality Control | L | - | - | K | K\* | - |
| Invoice dan Pembayaran | L + S | U | - | V | - | K |
| Deposit dan Rekonsiliasi | S | K | V | V + S | - | K |
| Penyerahan dan BA | L | K | - | K | - | - |
| Dokumen | L | K | K | K | K\* | K |
| Tugas dan Deadline | K + D | K\* | K\* | K + D | K\* | K\* |
| Komunikasi (catatan manual; WA/email belum) | L | K | L\* | L\* | - | - |
| Komplain | L | K | - | K | - | - |
| Surat Hukum (teguran, FM, pengakhiran) | S | U | K | - | - | - |
| Laporan | L (semua) | L\* | L\* | L\* | - | L\* |
| Pengguna dan konfigurasi | K | - | - | K\* (hanya menunjuk PIC Teknis) | - | - |
| Riwayat aktivitas global | L | - | - | - | - | - |

Catatan tambahan:

- **Aturan matriks (keputusan produk):** peran selain Direktur tidak diberi modul yang hanya bisa dilihat tanpa aksi apa pun (kelola, verifikasi, setujui, usulkan). Ini menyimpang dari BRD §5 dan matriks desain awal, yang memberi "Lihat" lintas modul. Dashboard, Laporan, dan Komunikasi tetap karena memang modul pantauan/keluaran. Direktur tetap Lihat pada modul pengawasan.
- **"Rujukan"** = Lihat yang dipertahankan karena alur kerja butuh: Legal membaca klien dan produk saat membuat proyek/perjanjian; Ops membaca klien dan proyek saat menunjuk PIC Teknis. Menu modul itu tidak ditampilkan untuk peran tersebut (lihat Menu per peran). CS melihat proyek hanya yang ditunjuk kepadanya sebagai PIC (`L*`, termasuk PIC CS pada proyek).
- **Persediaan:** Direktur menyetujui Purchase Request dan selisih stock opname. Ini asumsi, karena matriks approval persediaan belum diputuskan perusahaan. Bisa diubah di Matriks Approval.
- **Invoice dan Pembayaran:** Manager Ops memverifikasi dasar tagihan. Finance menerbitkan invoice dan memverifikasi pembayaran. CS hanya mengajukan permintaan invoice dan melihat permintaannya sendiri.
- **Laporan:** `L*` berarti laporan dibatasi per peran, bukan per record. Lihat bagian 4.
- **Riwayat per entitas** (tab Riwayat di setiap detail) bisa dilihat siapa pun yang berhak melihat entitasnya. Hanya log global yang khusus Direktur.

## 3. Pemisahan tugas dan aturan lintas peran

Aturan ini ditegakkan di backend dan tidak bisa dilewati lewat UI.

| Aturan | Isi |
| --- | --- |
| BR-16 | Pengusul atau pemeriksa pada satu permintaan approval **tidak boleh** menjadi pemberi persetujuan pada permintaan yang sama (`SELF_APPROVAL_FORBIDDEN`). Contoh: Manager Ops yang memverifikasi sebuah PO tidak bisa menyetujui PO itu. |
| Satu langkah satu peran | Approval hanya bisa diputuskan oleh peran yang cocok dengan langkah aktif. Matriks default ada di bagian 5. |
| Direktur minimal satu | Sistem menolak mengubah peran bila akibatnya tidak ada lagi pengguna Direktur aktif. |
| Pengelolaan peran | Hanya Direktur yang menambah pengguna atau mengubah peran. Manager Ops hanya menunjuk PIC Teknis. |
| Bukti wajib (BR-01) | Aktivitas yang mewajibkan bukti tidak bisa berstatus selesai tanpa dokumen terlampir. |
| Status tidak diinput | Tidak ada pengguna, apa pun perannya, yang bisa mengisi `status`, `is_overdue`, `paid_amount`, `outstanding`, atau `qty_on_hand` secara langsung. |
| Stok | Saldo stok hanya berubah lewat transaksi persediaan. Selisih opname menjadi transaksi hanya setelah disetujui. |
| Riwayat | `activity_logs` dan `inventory_transactions` append-only. Tidak ada peran yang bisa mengubah atau menghapusnya. |

## 4. Akses laporan dan ekspor

| Kode | Laporan | Peran |
| --- | --- | --- |
| RP-01 | Tugas dan deadline | Direktur, CS, Legal, Ops, Finance |
| RP-02 | Critical Attention (lintas modul) | Direktur |
| RP-03 | Klien dan proyek | Direktur, CS |
| RP-04 | Notifikasi BPOM dan kewajiban kontraktual | Direktur, Legal |
| RP-05 | Tagihan dan aging | Direktur, Finance, CS |
| RP-06 | Deposit | Direktur, Finance, Legal |
| RP-07 | Produksi per Batch | Direktur, Ops |
| RP-08 | Persediaan (lot dan opname) | Direktur, Ops |
| RP-09 | Komplain | Direktur, CS, Ops |
| RP-10 | Penyebab keterlambatan | Direktur |

Ekspor Excel mengikuti hak akses laporan yang sama. PIC Teknis tidak punya akses laporan.

## 5. Matriks approval default

Disimpan di tabel `approval_workflows` dan `approval_workflow_steps`, bisa diubah Direktur di **Pengaturan, Matriks Approval**. Nilai di bawah adalah default seed.

| Jenis transaksi | Langkah | Mode |
| --- | --- | --- |
| Perjanjian | Direktur setujui | salah satu |
| Purchase Order | Direktur setujui (pemeriksaan Legal dan Ops sebelumnya di status verifikasi) | salah satu |
| Pengembalian Deposit | Direktur setujui | salah satu |
| Keputusan Deposit (hak perusahaan atau dikembalikan) | 1. Legal periksa, 2. Direktur setujui | berurutan |
| Rekonsiliasi | Direktur setujui | salah satu |
| Purchase Request | Direktur setujui | salah satu |
| Stock Opname (selisih) | Direktur setujui | salah satu |
| Surat teguran | Direktur setujui | salah satu |
| Force Majeure | Direktur setujui | salah satu |
| Pengakhiran kerja sama | Direktur setujui | salah satu |

## 6. Panduan per peran

Setiap bagian berisi: tugas utama, menu yang tampil, yang bisa dilakukan, yang tidak bisa dilakukan, dan kebiasaan kerja yang disarankan.

### 6.1 Direktur (`DIR`)

**Tugas utama:** pengawasan, keputusan, persetujuan, administrasi sistem.

**Menu:** semua menu, termasuk Pengguna, Aturan Deadline, Matriks Approval, Hari Libur, dan Riwayat Aktivitas.

**Bisa melakukan**

- Menyetujui atau menolak: perjanjian, PO, Deposit (pengembalian dan keputusan), rekonsiliasi, Purchase Request, selisih opname, surat teguran, Force Majeure, pengakhiran kerja sama.
- Menambah pengguna, mengubah peran, menonaktifkan akun.
- Mengubah matriks approval, aturan deadline, dan kalender libur.
- Menetapkan atau mengubah PIC tugas apa pun.
- Melihat dashboard seluruh perusahaan dan seluruh laporan, termasuk Critical Attention (RP-02) dan penyebab keterlambatan (RP-10).

**Tidak bisa melakukan**

- Mengerjakan pekerjaan operasional langsung (membuat PO, menerbitkan invoice, mencatat Batch). Direktur hanya melihat dan memutuskan.
- Menyetujui permintaan yang ia ajukan sendiri (BR-16).

**Panduan**

1. Mulai dari **Dashboard**. Kartu Critical Attention menampilkan deadline terlewat dan yang akan jatuh tempo.
2. Buka **Persetujuan** untuk antrean keputusan. Tombol setuju dan tolak hanya aktif untuk langkah yang memang giliran Direktur.
3. Saat menolak, isi alasan. Alasan tersimpan di riwayat dan terlihat pengusul.
4. Tinjau **Riwayat Aktivitas** bila perlu menelusuri siapa mengubah apa.
5. Setelah menambah pengguna, pastikan peran sesuai. Peran pelaksana (PIC Teknis, Finance) hanya melihat pekerjaan yang ditugaskan kepadanya.

### 6.2 Customer Service (`CS`)

**Tugas utama:** hubungan klien, administrasi proyek dan PO, koordinasi penyerahan, komplain, komunikasi.

**Menu:** Dashboard, Persetujuan, Tugas Saya, Deadline, Klien, Produk, Notifikasi BPOM, Purchase Order, Komplain, Surat Hukum, Penyerahan, Permintaan Invoice, Deposit, Rekonsiliasi, Laporan, Dokumen. Menu Invoice dan Pembayaran disembunyikan (CS hanya mengajukan permintaan).

**Bisa melakukan**

- Mengelola klien, kontak, produk, sampel, dan PO (sisi administratif).
- Membuat permintaan invoice untuk Finance dan menindaklanjutinya.
- Mengoordinasikan Deposit dan rekonsiliasi, membuat dan mencatat penyerahan, mencatat serta mengelola komplain.
- Mengelola dokumen klien dan mencatat komunikasi dengan klien (menu Komunikasi atau tab Komunikasi di detail klien). Pilih topik dengan tepat: topik Hukum hanya terlihat oleh Legal, Operasional oleh Ops (selain Direktur dan CS yang melihat semuanya). Catatan bisa dijadikan tugas tindak lanjut dengan memilih PIC.
- Mengusulkan surat hukum (koordinasi dengan Legal).
- Melihat laporan terkait klien: RP-01, RP-03, RP-05, RP-09.

**Tidak bisa melakukan**

- Membuat proyek dan perjanjian (itu Legal). CS hanya melihat.
- Menyetujui atau memverifikasi PO.
- Menerbitkan invoice atau memverifikasi pembayaran.
- Mengubah data persediaan, Batch, atau QC.

**Panduan**

1. Urutan kerja klien baru: Klien, lalu Produk, lalu sampel. Proyek dan perjanjian dibuat Legal.
2. Isi nomor dan status BPOM **per produk**, bukan per klien.
3. Saat PO sudah aktif dan tahap produksi butuh tagihan, ajukan **Permintaan Invoice** dan lampirkan dasar tagihannya.
4. Catat tanggal terima klien dengan benar di Berita Acara. Tanggal ini membuka tenggat klaim 7 Hari Kalender (DL-05).
5. Pada komplain, pilih jenis yang tepat. Jenis terlihat butuh penyerahan yang sudah diterima. Cacat tersembunyi butuh bukti. Komplain yang dilaporkan setelah DL-05 ditandai di luar batas.

### 6.3 Legal (`LEGAL`)

**Tugas utama:** perjanjian, kewajiban kontraktual, surat hukum, verifikasi PO, pemeriksaan Deposit.

**Menu:** Dashboard, Persetujuan, Tugas Saya, Deadline, Klien, Produk, Proyek, Notifikasi BPOM, Purchase Order, Komplain, Surat Hukum, Penyerahan, Persediaan, Deposit, Rekonsiliasi, Perjanjian, Laporan, Dokumen.

**Bisa melakukan**

- Membuat dan mengelola proyek, perjanjian, klausul, dan addendum. Mengajukannya ke Direktur.
- Memverifikasi PO (kesesuaian dengan perjanjian) dan memverifikasi sisi regulasi BPOM.
- Memeriksa Deposit pada keputusan Deposit (langkah 1 sebelum Direktur).
- Membuat dan mengelola surat teguran, Force Majeure, dan pengakhiran kerja sama, termasuk mencatat tanggal kirim dan inventarisasi.
- Mengelola dokumen legal dan menandatangani dokumen secara elektronik internal.
- Melihat laporan RP-01, RP-04, RP-06.

**Tidak bisa melakukan**

- Menyetujui perjanjian, PO, atau surat hukum. Itu keputusan Direktur.
- Mengubah produksi, persediaan, atau invoice.
- Memverifikasi lalu menyetujui permintaan yang sama (BR-16).

**Panduan**

1. Perjanjian: draft, review, ajukan ke Direktur, tanda tangan klien (di luar aplikasi), unggah dokumen bertanda tangan sebagai versi baru, lalu berlaku.
2. Surat hukum: buat entri, lampirkan surat, ajukan. Setelah Direktur setuju, isi **tanggal kirim atau terima** (tanggal peristiwa). Tenggat DL-10 (teguran), DL-08 dan DL-09 (Force Majeure), serta DL-07 (pengakhiran) dihitung dari tanggal ini. Tanpa tanggal peristiwa, tenggat tidak dibuat.
3. Pengakhiran: setelah masa pemberitahuan berjalan, catat inventarisasi untuk membuka tenggat DL-06 (instruksi sisa kemasan). Tombol inventarisasi hanya muncul untuk jenis pengakhiran.
4. Batal hanya dengan catatan alasan.
5. Pantau kartu dashboard Legal: perjanjian hampir berakhir, deadline kontraktual, surat hukum berjalan.

### 6.4 Manager Operasional (`OPS`)

**Tugas utama:** kesiapan produksi, Batch, QC, persediaan, penyerahan, delegasi PIC Teknis.

**Menu:** Dashboard, Persetujuan, Tugas Saya, Deadline, Klien, Produk, Notifikasi BPOM, Purchase Order, Komplain, Surat Hukum (lihat), Kesiapan Produksi, Penyerahan, Persediaan, Purchase Request, Stock Opname, Invoice dan Pembayaran (verifikasi), Deposit, Rekonsiliasi, Laporan, Dokumen, Pengguna (menunjuk PIC Teknis).

**Bisa melakukan**

- Mengelola kesiapan produksi, Batch, QC, dan sampel pertinggal.
- Mengelola seluruh persediaan: master bahan, lot, transaksi stok, alokasi ke PO, BOM, Purchase Request, stock opname.
- Memverifikasi PO (kapasitas dan bahan) dan ikut menyetujuinya, selama bukan pemeriksa di PO yang sama.
- Memverifikasi dasar tagihan dan data produksi pada Deposit dan rekonsiliasi.
- Mengelola penyerahan dan komplain (investigasi Batch).
- Menunjuk PIC Teknis dan menetapkan PIC tugas.
- Melihat laporan RP-01, RP-07, RP-08, RP-09.

**Tidak bisa melakukan**

- Menyetujui Purchase Request atau selisih opname. Itu Direktur.
- Menyetujui PO yang ia verifikasi sendiri.
- Menerbitkan invoice atau memverifikasi pembayaran (Finance).
- Membuat perjanjian atau surat hukum.

**Panduan**

1. Sebelum menekan **Siap Produksi**, lengkapi checklist kesiapan. Item otomatis (bahan teralokasi, dokumen) terisi dari data, item manual butuh bukti. Sistem menolak bila ada prasyarat atau bahan BOM yang belum teralokasi penuh (BR-07).
2. Siap Produksi membuka tenggat 30 Hari Kerja (DL-02 atau DL-03). Selesaikan Batch sebelum tenggat.
3. Nomor Batch unik. Catat kendala dan **penyebab keterlambatan** dari daftar referensi, bukan teks bebas.
4. QC dicatat per percobaan. Lulus butuh tanggal, hasil, dan dokumen. Ulang berarti percobaan baru.
5. Penyerahan ditolak bila QC belum lulus, qty aktual kosong, atau pelunasan belum lunas (BR-09 dan BR-10).
6. Saldo stok hanya berubah lewat transaksi. Jangan mencari tombol ubah saldo, memang tidak ada. Koreksi lewat stock opname.
7. Pantau kartu peringatan stok di dashboard Ops (kritis dan peringatan).

### 6.5 PIC Teknis (`PIC_TEKNIS`)

**Tugas utama:** formula, sampel, BPOM teknis, QC pada pekerjaan yang ditugaskan.

**Akun pelaksana.** Hanya melihat dan mengubah record yang terkait tugas yang ditunjuk kepadanya (scope `assigned`).

**Menu:** Dashboard (Tugas Saya), Persetujuan (mengusulkan), Tugas Saya, Deadline, Klien (yang ditugaskan), Produk, Notifikasi BPOM, Kesiapan Produksi, Persediaan (yang ditugaskan), Dokumen. Menu Komplain disembunyikan.

**Bisa melakukan**

- Mengubah produk, sampel, BPOM, produksi, dan QC **hanya** pada record yang ditugaskan.
- Mengunggah dokumen pada pekerjaannya.
- Menyelesaikan tugas dengan bukti.
- Mengusulkan approval.

**Tidak bisa melakukan**

- Melihat PO, invoice, Deposit, penyerahan, laporan, atau data klien yang tidak terkait tugasnya.
- Menugaskan ulang pekerjaan (itu Manager Ops atau Direktur).
- Menyetujui atau memverifikasi apa pun.

**Panduan**

1. Mulai dari **Tugas Saya**. Setiap tugas punya deadline dan syarat bukti.
2. Menandai selesai butuh bukti bila aktivitasnya mewajibkan (BR-01). Unggah dokumen dulu, baru selesaikan.
3. Bila record yang seharusnya bisa dibuka malah 404 atau kosong, berarti belum ditugaskan. Minta Manager Ops menunjuk Anda.
4. Tanggal pemberitahuan BPOM adalah **tanggal peristiwa**. Isi dengan tanggal pada surat, bukan tanggal input. Tenggat produksi pertama (DL-01, 6 bulan) dihitung darinya.

### 6.6 Finance (`FINANCE`)

**Tugas utama:** menerbitkan invoice, memverifikasi pembayaran, mengurus Deposit sisi keuangan.

**Akun pelaksana.** Untuk Dashboard dan Tugas hanya melihat yang ditugaskan, tetapi modul keuangan terbuka penuh.

**Menu:** Dashboard, Persetujuan (verifikasi), Tugas Saya, Deadline, Klien, Purchase Order (lihat), Penyerahan (lihat), Persediaan (lihat), Permintaan Invoice, Invoice, Pembayaran, Deposit, Rekonsiliasi, Laporan, Dokumen.

**Bisa melakukan**

- Menerbitkan invoice dari permintaan CS, mencatat dan memverifikasi pembayaran.
- Mengelola Deposit (diterima, siap dikembalikan, bukti transfer pengembalian) dan transaksi keuangan.
- Mengelola rekonsiliasi dari sisi keuangan.
- Mengelola dokumen keuangan.
- Melihat laporan RP-01, RP-05, RP-06.

**Tidak bisa melakukan**

- Menyetujui pengembalian Deposit atau rekonsiliasi (Direktur).
- Mengubah PO, produksi, atau persediaan.
- Mengisi status invoice secara manual. Status (belum lunas, sebagian, lunas, terlambat) dihitung sistem dari pembayaran terverifikasi dan jatuh tempo.

**Panduan**

1. Terbitkan invoice dari **Permintaan Invoice**. Jatuh tempo harus setelah tanggal terbit.
2. Uang muka dan pelunasan tidak bisa ditagihkan pada PO Induk. Tagihkan pada PO Parsial. Pada PO Induk yang ditagih adalah Deposit.
3. **Deposit bukan pembayaran tahap.** Catat terpisah. Deposit tidak otomatis menjadi hak perusahaan.
4. Verifikasi pembayaran hanya bila bukti transfer terlampir. Pembayaran yang terverifikasi memicu pembaruan status invoice dan dapat membuka penyerahan.
5. Pengembalian Deposit punya tenggat 7 Hari Kerja (DL-04) setelah komitmen selesai dan semua invoice lunas. Mintakan persetujuan Direktur, lalu unggah bukti transfer.

## 7. Pertanyaan yang sering muncul

**Menu tidak tampil.** Peran Anda tidak punya hak lihat pada modul itu, atau modul itu hanya menampilkan menu bila Anda bisa melakukan sesuatu (Klien, Produk, Proyek, BPOM, PO, keuangan, Perjanjian disembunyikan untuk peran hanya-lihat). Lihat matriks di bagian 2.

**Tombol aksi redup.** Hak akses ada, tetapi syarat bisnis belum terpenuhi. Arahkan kursor atau buka detailnya untuk membaca alasannya. Alasan datang dari backend, jadi sama untuk semua pengguna.

**API menjawab 403.** Peran tidak punya izin untuk aksi tersebut. Jangan mencari jalan lain. Minta orang yang berwenang.

**API menjawab 422 dengan `reasons[]`.** Aksi dilarang oleh aturan bisnis. Perbaiki syaratnya (dokumen, tanggal, status lain), lalu coba lagi.

**Record tidak ditemukan padahal ada.** Untuk peran dengan scope `assigned` (PIC Teknis dan sebagian akses Dashboard, Laporan, Tugas, Komunikasi), record yang tidak ditugaskan kepada Anda memang tidak terlihat.

**Saya tidak bisa menyetujui, padahal peran saya Direktur.** Cek apakah Anda pengusul atau pemeriksa permintaan itu (BR-16), atau apakah langkah aktifnya bukan langkah Direktur (misalnya Legal belum memeriksa pada keputusan Deposit).

## 8. Panduan administrator

### Menambah pengguna dan mengatur peran

1. Masuk sebagai Direktur, buka **Pengaturan, Pengguna**.
2. Tambah pengguna dengan email dan peran. Pengguna dengan hanya peran PIC Teknis atau Finance otomatis bertipe pelaksana.
3. Satu pengguna bisa punya beberapa peran. Izin yang berlaku adalah gabungan seluruh perannya.
4. Menonaktifkan pengguna tidak menghapus riwayat.

### Mengubah izin

- **Menu per peran (RBAC menu):** sidebar tiap peran hanya menampilkan modul yang dicentang **Tampil di menu** pada Hak Akses Modul (disimpan sebagai `role_permissions` aksi `menu`). Ini terpisah dari izin data: Legal tetap bisa membaca daftar klien saat membuat perjanjian walau menu Klien tidak tampil. Daftar bawaan ada di konstanta `MENU` di `backend/prisma/seed.ts` dan migrasi `20261212180000_menu_permissions`. Menu yang modulnya tercentang tetap disaring ability: tanpa izin baca atas datanya menu tidak muncul.
- **Lewat layar (cara utama):** Direktur membuka **Pengaturan, Hak Akses Modul**, memilih peran, lalu per modul mengatur tingkat akses (Tanpa akses, Lihat, Kelola), cakupan data (semua, hanya yang ditugaskan, hanya buatan sendiri), dan hak khusus (Verifikasi, Setujui, Usulkan, Delegasi). Menu dan tombol di seluruh aplikasi mengikuti izin ini: modul tanpa akses tidak muncul di menu peran itu. Menyimpan mencabut sesi semua pengguna berperan tersebut, jadi mereka harus masuk lagi. Direktur tidak bisa menghapus izin Kelola pada Pengguna & Konfigurasi dari perannya sendiri (pengaman agar tidak terkunci). Perubahan dicatat di riwayat aktivitas (`role.permissions_changed`).
- Menjalankan ulang seed mengembalikan izin ke matriks bawaan dan menimpa perubahan dari layar.
- Izin per peran disimpan di tabel `role_permissions` dan di-seed dari `MATRIX` di `backend/prisma/seed.ts`. Menjalankan ulang `npm run db:seed` **mengganti seluruh** `role_permissions` agar konsisten dengan matriks.
- Untuk perubahan permanen, ubah `MATRIX` di seed dan dokumen ini, lalu jalankan seed.
- Modul yang tidak dipetakan di `backend/src/common/authz/modules.ts` tidak memberi izin apa pun (fail closed).
- Matriks approval, aturan deadline, dan kalender libur diubah lewat UI Pengaturan, bukan lewat seed, karena itu konfigurasi bisnis.

### Menambah modul baru

1. Tambahkan modul dan subject di `modules.ts`.
2. Tambahkan baris di `MATRIX` pada seed.
3. Pasang `@CheckAbility` di controller dan `accessibleBy` di query daftar dan detail.
4. Tulis test negatif: peran tanpa izin harus mendapat 403, dan PIC Teknis tidak boleh melihat record yang tidak ditugaskan.
5. Perbarui matriks di dokumen ini dan di `Desain-Sistem-UserFlow-ERD-LRS.md`.

### Hal yang belum ada

- 2FA (kolom `totp_*` sudah disiapkan, belum aktif).
- Pencabutan sesi massal dari UI. Sesi bisa dicabut lewat tabel `sessions.revoked_at`.
- Unggah file ke MinIO atau S3. Saat ini berkas disimpan di disk lokal.
