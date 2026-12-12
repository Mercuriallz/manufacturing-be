# Panduan Alur Aplikasi: dari Klien Masuk sampai Proyek Selesai

Panduan ini untuk orang yang memakai atau menguji aplikasi (enam peran) dan untuk tim pengembang yang ingin tahu posisi pekerjaan. Isinya tiga bagian: (A) alur normal, (B) apa yang terjadi bila dokumen atau data tidak cocok, (C) progres pembangunan saat ini.

Sumber kebenaran tetap `PRD.md`, `Desain-Sistem-UserFlow-ERD-LRS.md`, dan kode. Bila panduan ini berbeda dengan salah satunya, perbarui panduan ini.

## 0. Cara kerja aplikasi dalam lima kalimat

1. Setiap pekerjaan punya **PIC, deadline, status, bukti, dan riwayat**.
2. **Status tidak diubah dengan dropdown.** Tombol aksi di layar (misalnya "Ajukan", "Tandai Siap Produksi") berasal dari backend. Bila syaratnya belum terpenuhi, tombol redup dan **alasannya ditampilkan** dalam bahasa Indonesia.
3. **"Terlambat" dihitung sistem** dari deadline. Tidak ada yang bisa memilihnya manual.
4. **Deadline dihitung dari tanggal peristiwa** (misalnya tanggal pemberitahuan BPOM), bukan dari tanggal input. Tanpa tanggal peristiwa, deadline tidak dibuat.
5. **Sistem tidak membaca isi dokumen.** Yang dicek sistem: dokumen sudah terunggah dan tertaut, tanggal dan angka wajib sudah diisi, serta orang yang berwenang sudah memverifikasi. Kecocokan isi dokumen dinilai manusia (Legal, Manager Operasional, Finance, Direktur).

### Peran

| Kode | Peran | Tugas utama |
| --- | --- | --- |
| CS | Customer Service | Klien, produk, proyek, sampel, PO, permintaan invoice, komunikasi ke klien |
| LEGAL | Legal | Perjanjian, verifikasi PO, BPOM (sisi regulasi), pemeriksaan Deposit |
| OPS | Manager Operasional | Kesiapan produksi, Batch, persediaan, verifikasi kapasitas PO, menunjuk PIC Teknis |
| PIC_TEKNIS | PIC Teknis (pelaksana) | Formula/sampel, pengurusan BPOM, QC. Hanya melihat pekerjaan yang ditugaskan kepadanya |
| FINANCE | Finance (pelaksana) | Menerbitkan invoice, memverifikasi pembayaran, mengurus Deposit |
| DIR | Direktur | Persetujuan, keputusan Deposit, matriks approval, dashboard seluruh perusahaan |

## A. Alur normal (jalur lancar)

Satu proyek melewati 11 tahap. Setelah Notifikasi BPOM terbit, jalurnya bercabang: **Produksi Sekaligus** atau **Produksi Parsial**.

### A1. Klien, produk, proyek (CS)

- **Layar:** Klien → Produk → Proyek.
- CS membuat klien, lalu produk (nomor dan status BPOM **per produk**, bukan per klien), lalu proyek (intake).
- Bila dokumen awal klien belum lengkap, proyek berstatus **Menunggu Dokumen Klien** sampai dilengkapi.
- Proyek perlu PIC yang ditetapkan (pesan "… belum ditetapkan" muncul bila kosong).

### A2. Perjanjian (Legal)

- **Layar:** Perjanjian.
- Alur: draft → review → persetujuan Direktur → tanda tangan → berlaku.
- Syarat yang dijaga sistem: naskah terunggah sebelum review, tanggal tanda tangan dan tanggal mulai berlaku terisi, dokumen bertanda tangan terunggah.
- Perjanjian lewat **Approval Workflow**. Pengusul atau pemeriksa **tidak boleh** menjadi approver pada permintaan yang sama (BR-16).
- Dokumen PDF dapat memuat lembar tanda tangan elektronik internal + QR (halaman verifikasi publik). Klien tetap menandatangani di luar aplikasi.

### A3. Pengembangan sampel (PIC Teknis, CS)

- **Layar:** Produk → tab Iterasi Sampel.
- PIC Teknis mengembangkan formula dan sampel. CS mengirim sampel dan **mencatat tanggapan klien** di iterasi terbaru.
- Klien minta revisi → iterasi baru (kembali ke pengembangan). Klien setuju → CS mengunggah **Berita Acara Persetujuan Sampel**. Status sampel "disetujui" butuh persetujuan klien tercatat dan BA aktif.

### A4. Kemasan khusus (Manager Operasional)

- Bila produk memakai kemasan khusus klien: desain **dan** persetujuan biaya harus ada (BR-04). Tanpa keduanya, produk tidak bisa Siap Produksi.

### A5. Notifikasi BPOM (PIC Teknis, Legal)

- **Layar:** Notifikasi BPOM.
- Persiapan Dokumen → Siap Diajukan (butuh sampel disetujui + PIC BPOM, BR-03) → Dalam Pengajuan (tanggal pengajuan dicatat) → Diterbitkan (nomor, **tanggal pemberitahuan**, dan tanggal terbit pada dokumen diisi).
- **Dua tanggal yang berbeda:** tanggal pemberitahuan dan tanggal terbit. Yang dipakai untuk deadline adalah **tanggal pemberitahuan**.
- Saat Diterbitkan, Deadline Engine membuat **deadline produksi pertama = tanggal pemberitahuan + 6 bulan** (bulan di-clamp ke akhir bulan), lengkap dengan pengingat (contoh skenario UAT: 10 Jan → 10 Jul, pengingat H-14 sampai H+7).

### A6. Memilih mekanisme produksi dan membuat PO (CS)

- **Layar:** Purchase Order.
- **Produksi Sekaligus:** satu PO, uang muka 50%.
- **Produksi Parsial:** **PO Induk** (komitmen total, Deposit 30%) + beberapa **PO Parsial** per tahap, masing-masing uang muka 50%. PO Parsial **selalu** punya PO Induk (BR-06). Sisa komitmen turun tiap tahap.
- PO butuh minimal satu item (produk, qty, harga, jadwal).

### A7. Verifikasi dan persetujuan PO

Draft → **Verifikasi** (Legal memeriksa kesesuaian dengan perjanjian, Manager Operasional memeriksa kapasitas) → **Menunggu Approval** (Direktur) → **Menunggu TTD Klien** → **Aktif** (setelah dokumen PO bertanda tangan klien terunggah dan tanggal TTD diisi).

### A8. Invoice dan pembayaran (CS → Finance)

- **Layar:** Keuangan → Permintaan Invoice, Invoice, Pembayaran.
- CS membuat **permintaan invoice**. Finance memastikan dasar tagihan lalu **menerbitkan invoice**.
- Klien membayar. Finance mencatat pembayaran dengan **bukti** lalu **memverifikasi**. Status invoice (Menunggu Pembayaran → Dibayar Sebagian → Lunas) **dihitung sistem** dari pembayaran terverifikasi (BR-19).
- **Deposit** dicatat terpisah dan **tidak pernah** dihitung sebagai pembayaran tahap (BR-11).

### A9. Kesiapan produksi (Manager Operasional)

- **Layar:** Kesiapan Produksi.
- Checklist prasyarat per item PO. Sebagian terisi **otomatis** oleh sistem (misalnya bahan dari BOM + alokasi; prasyarat lain yang bersumber dari modul yang sudah ada), sebagian **manual dengan bukti**.
- **Tandai Siap Produksi** hanya berhasil bila semua prasyarat terpenuhi (BR-07), kemasan khusus sudah disetujui, dan **tidak ada bahan BOM yang kurang**. Saat berhasil, deadline **30 Hari Kerja** mulai berjalan (kalender libur nasional dan cuti bersama ikut dihitung).

### A10. Persediaan bahan (Manager Operasional)

- **Layar:** Persediaan, Purchase Request, Stock Opname; tab BOM di detail Produk.
- Produk punya **BOM** (daftar bahan dan kemasan per 1 unit). Dari BOM dan qty PO, sistem menghitung kebutuhan lalu membandingkannya dengan stok: *Siap digunakan*, *Tersedia*, *Menunggu penerimaan*, *Tidak cukup*, *Perlu pembelian*.
- Barang datang sebagai **lot** berstatus **karantina** → harus **diluluskan mutunya** → baru bisa **dialokasikan** ke PO. Stok hanya berubah lewat **transaksi stok**, tidak pernah diedit langsung.
- Kekurangan → buat **Purchase Request** → Direktur menyetujui. **Stock Opname** (hitung fisik) juga butuh persetujuan Direktur sebelum selisih menjadi transaksi.
- Job harian mengirim **notifikasi in-app** ke Manager Operasional untuk stok di bawah minimum, kedaluwarsa dekat, dan seterusnya. Dashboard Ops menampilkan kartu peringatan stok.

### A11. Produksi per Batch dan QC (Manager Operasional, PIC Teknis)

- **Layar:** Kesiapan Produksi → tab Batch; detail Batch.
- Mulai Batch (nomor Batch unik, tanggal produksi) → bila ada kendala: **Tertunda** dengan penyebab wajib → selesai produksi dengan **qty aktual** → **QC**.
- **QC per percobaan:** lulus butuh tanggal, hasil, dan dokumen hasil QC. Tidak lulus → catat penyimpangan → **percobaan QC baru** (pemeriksaan ulang).
- Produk tidak bisa Siap Diserahkan tanpa **Lulus QC** (BR-09).
- Selisih qty aktual terhadap PO di luar toleransi (±10%, ambil dari field `tolerance_pct` PO) membuat **draft rekonsiliasi**. Kelebihan produksi tidak masuk qty serah sebelum persetujuan klien tercatat (BR-08).

### A12. Pelunasan, penyerahan, penutupan (Finance, Manager Operasional)

- Invoice pelunasan 50% → pembayaran terverifikasi → **Penyerahan + Berita Acara Serah Terima** → deadline batas klaim 7 hari kalender.
- Penyerahan butuh QC lulus, pelunasan terverifikasi, qty aktual tercatat, dan dokumen penyerahan siap (BR-10).
- **Parsial:** masih ada sisa komitmen → PO Parsial berikutnya. Komitmen selesai **dan** semua invoice lunas → Deposit **Siap Dikembalikan** → Direktur menyetujui → Finance mengunggah **bukti transfer** (maksimal 7 Hari Kerja). Pengembalian Deposit **tidak pernah otomatis** (BR-12).
- **Sekaligus:** setelah penyerahan, proyek **Dalam Monitoring**.

> **Catatan progres:** A12 bagian penyerahan/Berita Acara Serah Terima **belum dibangun** (lihat bagian C).

## B. Bila dokumen atau data tidak cocok

Prinsipnya: sistem **menolak lanjut** dan menampilkan **alasan yang spesifik**. Kolom "Yang harus dilakukan" adalah langkah pemulihan di aplikasi.

### B1. Dokumen belum ada atau tidak lengkap

| Situasi | Pesan / penjaga sistem | Yang harus dilakukan |
| --- | --- | --- |
| Dokumen awal klien belum lengkap | Proyek tertahan di **Menunggu Dokumen Klien** | CS minta ke klien, unggah di tab Dokumen, lanjutkan intake |
| Perjanjian diajukan tanpa naskah | `DRAFT_DOCUMENT_REQUIRED` | Unggah naskah, tautkan ke perjanjian |
| Perjanjian ditandatangani tanpa dokumen bertanda tangan / tanggal | `SIGNED_DOCUMENT_REQUIRED`, `SIGNED_DATE_REQUIRED`, `START_DATE_REQUIRED` | Unggah dokumen bertanda tangan, isi tanggal |
| BA persetujuan sampel belum ada atau sudah tidak aktif | `APPROVAL_DOC_REQUIRED` | CS unggah BA yang benar (dokumen lama diganti, bukan ditimpa; riwayat tetap ada) |
| PO diaktifkan tanpa dokumen PO bertanda tangan klien | `SIGNED_PO_DOCUMENT_REQUIRED`, `CLIENT_SIGNED_DATE_REQUIRED` | CS unggah dokumen TTD klien, isi tanggal |
| Tugas ditandai Selesai tanpa bukti | `EVIDENCE_REQUIRED` (BR-01) | Unggah bukti dan tautkan ke tugas |
| Pembayaran dicatat tanpa bukti | `PAYMENT_PROOF_REQUIRED` | Finance lampirkan bukti transfer |
| QC lulus tanpa dokumen hasil | `QC_DOC_REQUIRED`, `QC_DATE_REQUIRED`, `QC_RESULT_REQUIRED` | PIC Teknis unggah dokumen dan isi hasil |

### B2. Isi dokumen tidak sesuai (dinilai manusia)

Sistem tidak bisa tahu bahwa, misalnya, harga di PO berbeda dari perjanjian. Yang dilakukan sistem adalah **memaksa ada pemeriksa yang bertanggung jawab** dan menyediakan jalur balik.

| Situasi | Siapa yang menilai | Jalur balik di sistem |
| --- | --- | --- |
| PO tidak sesuai perjanjian (harga, qty, jadwal, pihak) | **Legal** (`LEGAL_VERIFICATION_PENDING`) | Legal/Manager Operasional **minta revisi** → PO kembali ke **Draft** → CS perbaiki dan ajukan ulang. CS tidak bisa mengubah hasil verifikasi Legal (BR-20) |
| Kapasitas produksi tidak memadai untuk PO | **Manager Operasional** (`OPS_VERIFICATION_PENDING`) | Sama: minta revisi → Draft |
| Direktur tidak setuju dengan PO / perjanjian / Purchase Request / opname | **Direktur** | **Perlu Revisi** (kembali ke pengusul, diajukan ulang) atau **Ditolak** (PO menjadi Batal). Opname yang dikembalikan menghitung ulang `qtySystem` |
| Hasil QC tidak sesuai spesifikasi | **PIC Teknis / QC** | **Tidak Lulus** → penyimpangan dicatat → **percobaan QC baru** (ulang). Riwayat percobaan lama tetap tersimpan |
| Dokumen salah diunggah | Pengunggah / pemilik dokumen | Unggah **versi baru**. Dokumen lama tidak dihapus permanen (BR-18, BR-21). Koreksi dicatat sebagai aktivitas baru |

### B3. Regulator (BPOM) menolak atau meminta tambahan

- **Perlu Perbaikan** atau **Menunggu Dokumen** → PIC Teknis memperbaiki/melengkapi lalu kembali ke **Dalam Pengajuan**. Boleh berulang.
- **Tidak Dilanjutkan** bila pengajuan dihentikan.
- Deadline produksi pertama **belum ada** selama tanggal pemberitahuan belum diisi (BR-05). Jangan mengisi tanggal terbit sebagai pengganti tanggal pemberitahuan: sistem meminta keduanya (`NOTICE_DATE_REQUIRED`, `ISSUED_DATE_REQUIRED`).

### B4. Jumlah tidak cocok

| Situasi | Perilaku sistem | Penyelesaian |
| --- | --- | --- |
| Qty aktual **kurang** dari PO (misal 4.600 dari 5.000) di luar toleransi | Draft **rekonsiliasi** (jenis "kurang") dibuat otomatis, selisih dihitung sistem | Manager Operasional mengajukan, **Direktur menyetujui**, lalu penyelesaian dicatat dengan transaksi keuangan berbukti. Pengusul tidak boleh jadi approver (BR-16) |
| Qty aktual **lebih** dari PO (misal 5.400) | **Tidak bisa diserahkan** sebelum persetujuan klien tercatat (BR-08) | Catat persetujuan klien, lalu rekonsiliasi jenis "lebih" |
| Pembayaran melebihi nilai invoice | `PAYMENT_EXCEEDS_INVOICE` (menyebut sisa tagihan) | Finance koreksi nominal, atau terbitkan invoice/rekonsiliasi yang sesuai |
| Invoice yang sudah punya pembayaran akan dibatalkan | `INVOICE_HAS_PAYMENTS` | Tolak/selesaikan pembayarannya dulu; invoice berbayar tidak bisa dibatalkan |
| Invoice atas PO yang tidak aktif/dibekukan | `INVOICE_PO_NOT_ACTIVE` | Selesaikan keputusan pembatalan dulu |
| Hasil hitung fisik di bawah qty yang sudah dialokasikan | `OPNAME_BELOW_ALLOCATED` | Lepaskan alokasi lebih dulu |
| Saldo lot berubah sejak opname dibuat | `OPNAME_STALE` | Kembalikan ke draft, selisih dihitung ulang |

### B5. Bahan tidak cukup

- Tombol **Tandai Siap Produksi**, **Mulai Batch**, dan **Lanjutkan Batch** **ditolak** selama ada bahan BOM yang belum teralokasi penuh (`MATERIAL_SHORTAGE`). Pesannya menyebut bahannya, misalnya "Bahan RM-1 Gliserin kurang 5 kg; tunggu stok diisi ulang, luluskan mutunya, lalu alokasikan ke PO ini."
- Pemulihan: buat Purchase Request (bisa dari usulan di panel "Cek kesiapan bahan") → disetujui Direktur → barang datang → **luluskan lot dari karantina** → **alokasikan ke PO**. Setelah itu tombol aktif kembali. Stok yang hanya "tersedia" tetapi belum dialokasikan **tetap dihitung kurang**.
- Produk **tanpa BOM** tidak diblokir (kebutuhan tidak bisa dihitung); checklist inventaris untuknya tetap manual.
- Lot kedaluwarsa tidak bisa dirilis; lot beralokasi tidak bisa ditolak/ditandai kedaluwarsa sebelum alokasi dilepas.

### B6. Keterlambatan dan penyebabnya

- **Klien terlambat** (misalnya PO menunggu TTD klien lewat tenggat): tugas diberi penyebab **"Menunggu persetujuan klien"** (pihak penyebab: klien). Eskalasi mengikuti jadwal pengingat. Status Terlambat muncul otomatis.
- **Operasional terlambat:** Batch ditandai **Tertunda** dengan **penyebab wajib** (`DELAY_REASON_REQUIRED`); penyebab "Lainnya" wajib catatan (`DELAY_NOTE_REQUIRED`). Menunda tanpa penyebab ditolak.

### B7. Pembatalan PO (Parsial)

- Klien minta batal → PO **Dalam Pembatalan**. **Pembuatan tahap baru dibekukan** (BR-14).
- Legal memeriksa kontrak, Manager Operasional menginventarisasi pekerjaan dan stok.
- **Nasib Deposit** (dikembalikan / hak perusahaan / penyelesaian lain) hanya diputuskan setelah **pemeriksaan Legal + keputusan Direktur**. Tidak ada jalan otomatis dari "Ditahan" ke "Hak Perusahaan" (BR-13).

### B8. Orang yang salah mengerjakan

- Aksi di luar wewenang peran **ditolak di API**, bukan hanya disembunyikan di UI. Contoh: PIC Teknis tidak bisa membuka invoice atau PO di luar tugasnya (juga lewat URL langsung); Finance tidak bisa membuka modul produksi.
- Pengusul tidak bisa menyetujui permintaannya sendiri (BR-16).

## C. Progres: kita sudah sampai mana

Per tanggal dokumen ini dibuat. Detail centang ada di `BE-NestJS-Technical-Spec.md` §20 dan `FE-NextJS-Technical-Spec.md` §18.

### Sudah jalan (backend + UI)

| Tahap alur | Status |
| --- | --- |
| A1 Klien, produk + iterasi sampel, proyek | Selesai |
| A2 Perjanjian + Approval + TTD elektronik internal/QR | Selesai |
| A5 Notifikasi BPOM + deadline 6 bulan | Selesai |
| A6–A7 PO Sekaligus/Induk/Parsial, verifikasi, approval, TTD klien, pembatalan | Selesai |
| A8 Permintaan invoice, invoice, pembayaran | Selesai |
| Deposit (tahan, siap kembali, pemeriksaan Legal + keputusan Direktur, bukti transfer) | Selesai |
| Rekonsiliasi | Selesai |
| A9 Kesiapan produksi + deadline 30 HK | Selesai |
| A10 Persediaan: master, lot, transaksi, alokasi, BOM, material-check, Purchase Request, opname, peringatan, job harian, kartu di dashboard Ops | Selesai |
| A11 Batch, QC, retained sample (qty selisih → draft rekonsiliasi) | Selesai |
| Deadline Engine, kalender libur, notifikasi in-app, worker harian | Selesai |
| Penyebab keterlambatan | Selesai |
| Dashboard Direktur, CS, Legal, Ops | Selesai |
| Laporan + ekspor Excel RP-01..04 dan RP-10 | Selesai |

### Belum ada

- **Communication Log:** pencatatan manual sudah ada (menu Komunikasi); kirim email/WhatsApp otomatis dari aplikasi belum.

- **Penyerahan dan Berita Acara Serah Terima** (A12), termasuk deadline batas klaim 7 hari kalender dan status Siap Diserahkan → Diserahkan.
- **Komplain.**
- **Pengakhiran kerja sama** (hitung tanggal efektif 180 hari kalender, inventarisasi, deadline instruksi kemasan 30 hari) dan pemicu deadline dari modul domain lainnya.
- **Ekspor PDF** untuk laporan (Excel sudah ada untuk RP-01..RP-10).
- **Notifikasi email, WhatsApp, web push/PWA** (saat ini hanya in-app).
- **Unggah file ke MinIO/S3** sungguhan (saat ini ke disk lokal).
- **2FA, optimistic lock**, CI dan staging.
- Persediaan: lokasi untuk retained sample, tautan Purchase Request ke penerimaan lot.

### Posisi terhadap rencana rilis (F1–F5)

| Fase | Isi | Posisi |
| --- | --- | --- |
| F1 Fondasi | Login, 6 peran, klien, produk, proyek, perjanjian, dokumen, log, tugas | Selesai |
| F2 Komersial | PO, approval, invoice, pembayaran, Deposit, rekonsiliasi | Selesai |
| F3 Legal dan Deadline | Deadline Engine, BPOM, pengingat; **email + WA keluar** | Inti selesai; email/WA belum |
| F4 Operasional | Kesiapan, Batch, QC, persediaan, **penyerahan, komplain** | Sebagian besar selesai; penyerahan dan komplain belum |
| F5 Dashboard dan Laporan | 4 dashboard, RP-01..09, WA/email masuk | Dashboard dan sebagian laporan selesai |

### Skenario uji (UAT) yang sudah bisa dijalankan sampai ujung

- 1 Satu klien banyak produk: bisa.
- 4 Deadline BPOM: bisa.
- 5 Keterlambatan klien dan 6 keterlambatan operasional: bisa (eskalasi lewat in-app).
- 3 Produksi Parsial: bisa **sampai Deposit siap dikembalikan**; langkah penyerahan per tahap menunggu modul penyerahan.
- 2 Produksi Sekaligus: bisa sampai **pelunasan**; serah terima menunggu modul penyerahan.
- 7 Pembatalan: bisa untuk PO dan Deposit; inventarisasi pekerjaan sebagian.
- 8 Pengakhiran kerja sama: belum.
- 9–12 (toleransi, Hari Kerja, pemisahan tugas, hak akses): bisa.

### Keputusan yang masih menunggu konfirmasi perusahaan

- Direktur diberi hak **setujui** di modul persediaan (BRD §5 hanya menulis "Lihat"); matriks approval persediaan belum diputuskan.
- Arti status material-check dan jeda ingatkan ulang peringatan stok (7 hari) adalah asumsi yang dibuat konfigurasi.
- Produk tanpa BOM tidak diblokir.
