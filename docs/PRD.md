# PRD: Manufacturing Commercial & Operations Monitoring System

10 Des 2026

Versi 1.0 · Sumber: BRD v1.0 + v1.1 dan `docs/Desain-Sistem-UserFlow-ERD-LRS.md`

## Ringkasan produk

Aplikasi web internal yang memantau setiap klien, produk, PO, Batch, dan kewajiban kontraktual perusahaan maklon kosmetik dalam satu sistem. Setiap pekerjaan wajib punya PIC, deadline, status, bukti, dan tindak lanjut.

**Masalah.** Satu klien bisa punya banyak produk. Setiap produk melewati sampel, kemasan, Notifikasi BPOM, beberapa PO, dan beberapa Batch. Setiap tahap punya dokumen, tenggat, dan penanggung jawab yang berbeda. Tanpa sistem terpadu, tenggat kontraktual mudah terlewat, seperti produksi pertama 6 bulan setelah BPOM atau pengembalian Deposit 7 Hari Kerja. Selain itu, status pembayaran dan Deposit tercampur, dan Direktur tidak punya gambaran menyeluruh.

**Solusi.** Satu basis data terhubung, dengan enam komponen utama:

1. Alur kerja bertahap yang dijaga oleh gerbang sistem.

2. Deadline Engine yang menghitung tenggat dari tanggal peristiwa.

3. Approval Workflow yang bisa dikonfigurasi.

4. Inventory rinci untuk bahan baku dan kemasan.

5. Komunikasi WhatsApp dan email yang tercatat.

6. Dashboard per peran.

**Pengguna.** Pengguna adalah staf internal: Direktur, CS, Legal, Manager Operasional, serta akun pelaksana PIC Teknis dan Finance. Klien tidak mendapat akun.

**Prinsip produk.** Status tidak bisa diubah menjadi "Selesai" tanpa bukti yang diwajibkan. Tidak boleh ada PO, produk, dokumen, atau kewajiban yang berjalan tanpa PIC, deadline, status, dan riwayat.

## Tujuan dan metrik keberhasilan

Target di bawah adalah usulan awal. Angka dasar (baseline) belum tersedia, jadi diukur pada 30 hari pertama setelah go-live, lalu target dikunci bersama Direktur.

| Tujuan                                                      | Metrik                                                         | Cara ukur                                        | Target usulan             |
|-------------------------------------------------------------|----------------------------------------------------------------|--------------------------------------------------|---------------------------|
| Tidak ada tenggat kontraktual yang terlewat tanpa diketahui | % deadline kontraktual yang terlewat tanpa penyebab tercatat   | `deadlines` status terlewat tanpa `delay_reason` | 0%                        |
| Setiap pekerjaan punya pemilik                              | % task aktif yang punya PIC dan deadline                       | Query `tasks`                                    | 100%                      |
| Bukti lengkap                                               | % aktivitas Selesai yang memiliki bukti wajib                  | `tasks.evidence_required` vs dokumen tertaut     | 100% (dijaga sistem)      |
| Keterlambatan bisa dijelaskan                               | % task terlambat yang punya kategori penyebab                  | `tasks.delay_reason_id`                          | 100%                      |
| Deposit dikembalikan tepat waktu                            | % Deposit dikembalikan ≤ 7 Hari Kerja setelah syarat terpenuhi | `deposits.refund_due_date` vs tanggal transfer   | 100%                      |
| Data tunggal                                                | Jumlah data klien/produk ganda                                 | Audit duplikat per kuartal                       | 0                         |
| Adopsi                                                      | % PO baru yang dibuat di sistem, bukan di luar sistem          | Pembanding dengan arsip PO                       | 100% dalam 60 hari        |
| Visibilitas Direktur                                        | Waktu untuk menjawab "status proyek X"                         | Uji langsung saat UAT                            | \< 1 menit dari dashboard |

## Ruang lingkup

Rilis pertama (MVP) mencakup 12 fitur wajib BRD bagian 36. Struktur database untuk modul produksi, inventory, dan keuangan disiapkan sejak awal, meskipun antarmukanya menyusul di fase berikutnya.

**Dalam lingkup**

- 21 modul pada BRD v1.1 bagian 9, dikirim bertahap dalam 5 fase (lihat Rencana rilis).

- Enam peran: Direktur, CS, Legal, Manager Operasional, PIC Teknis, dan Finance. Hak akses bisa dikonfigurasi oleh Direktur.

- Tiga jenis PO produksi (Sekaligus, Induk, Parsial), ditambah PO BPOM, PO Desain, dan PO tambahan.

- Deadline kontraktual (12 jenis) dan SLA internal (12 jenis), keduanya bisa dikonfigurasi.

- Integrasi WhatsApp Business Platform melalui penyedia resmi dan email bisnis, dengan input manual sebagai cadangan.

- Inventory rinci per lot: bahan baku, kemasan umum, dan kemasan khusus klien.

- Ekspor data dan laporan ke Excel dan PDF.

**Luar lingkup**

- Client Portal, akun klien, dan registrasi klien (keputusan v1.1 bagian 7). Arsitektur tetap memungkinkan penambahan di masa depan.

- Akuntansi penuh: buku besar, pajak, dan integrasi bank. Sistem hanya mencatat invoice, pembayaran, Deposit, dan rekonsiliasi operasional.

- Pengajuan otomatis ke sistem BPOM. Sistem hanya mencatat dan memantau status.

- PO ke supplier dan penerimaan barang secara penuh, sampai keputusan pengadaan (BRD XV.7) ditetapkan. `purchase_requests` tetap disiapkan.

- Aplikasi mobile native. Akses mobile lewat browser responsif.

## Persona dan peran

Matriks hak akses lengkap per modul ada di dokumen desain, bagian Peran dan matriks hak akses.

| Peran               | Kebutuhan utama                             | Pertanyaan yang harus terjawab dari layar pertama                               | Tidak boleh                                                               |
|---------------------|---------------------------------------------|---------------------------------------------------------------------------------|---------------------------------------------------------------------------|
| Direktur            | Gambaran menyeluruh dan kqeputusan cepat    | Apa yang terlambat, berisiko, atau menunggu keputusan saya?                     | — (akses penuh, admin sistem)                                             |
| Customer Service    | Menggerakkan klien dan follow-up            | Klien mana yang harus saya hubungi hari ini, dan untuk apa?                     | Mengubah hasil verifikasi Legal atau hasil pemeriksaan operasional        |
| Legal               | Memastikan kewajiban kontrak terpenuhi      | Tenggat kontraktual apa yang mendekat, dan perjanjian mana yang bermasalah?     | Mengubah jadwal produksi secara sepihak                                   |
| Manager Operasional | Produksi tepat waktu dan sesuai mutu        | Apa yang siap atau belum siap diproduksi, dan apa yang menghambat?              | Mengubah nilai PO, ketentuan Deposit, atau klausul kontrak tanpa approval |
| PIC Teknis          | Menyelesaikan tugas teknis yang ditunjuk    | Tugas apa yang menjadi tanggung jawab saya, dan kapan tenggatnya?               | Melihat data di luar tugasnya                                             |
| Finance             | Invoice akurat dan pembayaran terverifikasi | Invoice apa yang harus diterbitkan, dan pembayaran apa yang harus diverifikasi? | Mengubah data PO, produksi, atau klien                                    |

## Kebutuhan fungsional

Prioritas: **P0** = wajib agar fase yang tercantum boleh dirilis, **P1** = bagian dari fase itu tetapi boleh menyusul di rilis perbaikan berikutnya, **P2** = bisa ditunda tanpa mengganggu alur inti. Fase merujuk ke Rencana rilis (F1–F5). Setiap kebutuhan diuji dengan kriteria penerimaan di kolom terakhir.

### A. Akses, pengguna, dan konfigurasi

| ID       | Kebutuhan                                                                                                                            | Prio | Fase | Kriteria penerimaan                                                                      |
|----------|--------------------------------------------------------------------------------------------------------------------------------------|------|------|------------------------------------------------------------------------------------------|
| FR-UA-01 | Login individual dengan email + password, sesi kedaluwarsa otomatis                                                                  | P0   | F1   | Sesi idle \> batas konfigurasi meminta login ulang. Password di-hash                     |
| FR-UA-02 | Enam peran bawaan dengan izin per modul, aksi (lihat/kelola/verifikasi/setujui/ajukan), dan cakupan (semua/ditugaskan/milik sendiri) | P0   | F1   | PIC Teknis hanya melihat record dari tugasnya. Finance tidak bisa membuka modul produksi |
| FR-UA-03 | Direktur mengelola user, peran, dan izin tanpa ubah kode                                                                             | P0   | F1   | Perubahan izin berlaku di login berikutnya dan tercatat di Activity Log                  |
| FR-UA-04 | Manager Operasional bisa menambah atau menunjuk PIC Teknis untuk aktivitas tertentu                                                  | P0   | F1   | Penunjukan mencatat nama, aktivitas, tanggal, dan pemberi tugas                          |
| FR-CF-01 | Kalender Hari Kerja dan hari libur yang bisa diperbarui per tahun, termasuk cuti bersama                                             | P0   | F1   | Hitung 30 HK melewati libur yang diinput                                                 |
| FR-CF-02 | Pengaturan SLA internal: aktivitas, unit (HK/HKal), jumlah hari, fungsi PIC, pengingat, eskalasi, aktif/nonaktif                     | P1   | F3   | Ubah SLA tidak mengubah deadline kontraktual yang sudah ada                              |
| FR-CF-03 | Template checklist kesiapan produksi per jenis pekerjaan                                                                             | P0   | F4   | Produk tanpa kemasan khusus tidak menampilkan prasyarat kemasan khusus                   |
| FR-CF-04 | Template dokumen, template notifikasi, kategori aktivitas, kategori penyebab keterlambatan                                           | P1   | F3   | Admin bisa menambah kategori tanpa deploy                                                |

### B. Klien, produk, proyek, perjanjian

| ID       | Kebutuhan                                                                                                           | Prio | Fase | Kriteria penerimaan                                                        |
|----------|---------------------------------------------------------------------------------------------------------------------|------|------|----------------------------------------------------------------------------|
| FR-CL-01 | CS membuat klien dengan identitas, merek, NIB, banyak kontak, dan status hubungan                                   | P0   | F1   | Sistem memperingatkan bila nama/NIB mirip klien yang sudah ada             |
| FR-CL-02 | Status intake proyek: Lead Baru → Dalam Pemeriksaan → Menunggu Dokumen Klien → Siap Dilanjutkan / Tidak Dilanjutkan | P0   | F1   | "Siap Dilanjutkan" otomatis membuat daftar tugas lanjutan                  |
| FR-PR-01 | Satu klien punya banyak produk. Setiap produk punya status sampel, BPOM, dan riwayatnya sendiri                     | P0   | F1   | Skenario Uji 1: tiga produk dengan status berbeda tidak tercampur          |
| FR-PR-02 | Riwayat iterasi sampel: tanggal kirim, tanggapan, revisi, BA persetujuan                                            | P0   | F1   | Revisi membuat iterasi + tugas baru. "Disetujui" wajib dengan BA terunggah |
| FR-PR-03 | Desain kemasan berversi, flag khusus, persetujuan desain dan biaya                                                  | P1   | F2   | Kemasan khusus tidak bisa "siap produksi" sebelum kedua persetujuan ada    |
| FR-PR-04 | BOM produk: kebutuhan bahan baku dan kemasan per unit                                                               | P1   | F4   | Kebutuhan PO dihitung otomatis = qty × BOM                                 |
| FR-PJ-01 | Proyek dengan tiga PIC (CS, Legal, Ops), bisa mencakup beberapa produk                                              | P0   | F1   | Satu proyek bisa "Selesai" untuk satu PO dan tetap aktif untuk PO lain     |
| FR-AG-01 | Legal mengelola perjanjian: nomor, tanggal TTD/mulai/berakhir, status TTD, addendum berversi                        | P0   | F1   | Addendum membuat versi dokumen baru tanpa menghapus yang lama              |
| FR-AG-02 | Klausul perjanjian dengan pasal sumber yang bisa menimpa aturan deadline default                                    | P1   | F3   | Deadline menampilkan pasal dan dokumen sumbernya                           |

### C. BPOM

| ID       | Kebutuhan                                                                           | Prio | Fase | Kriteria penerimaan                                                       |
|----------|-------------------------------------------------------------------------------------|------|------|---------------------------------------------------------------------------|
| FR-BP-01 | Data BPOM per produk dengan 8 status BRD, PIC, PO pengurusan BPOM, dokumen hasil    | P0   | F3   | Satu produk bisa punya beberapa pengajuan. Yang aktif ditandai            |
| FR-BP-02 | Tanggal pengajuan, tanggal pemberitahuan, dan tanggal terbit disimpan terpisah      | P0   | F3   | Status "Diterbitkan" ditolak bila nomor atau tanggal pemberitahuan kosong |
| FR-BP-03 | Status "Siap Diajukan" ditolak bila persetujuan sampel yang diwajibkan belum ada    | P0   | F3   | Pesan menyebut prasyarat yang kurang                                      |
| FR-BP-04 | Perbaikan atau dokumen tambahan dari regulator otomatis membuat tugas tindak lanjut | P1   | F3   | Tugas terhubung ke pengajuan BPOM terkait                                 |

### D. Purchase Order dan approval

| ID       | Kebutuhan                                                                                                         | Prio | Fase | Kriteria penerimaan                                                        |
|----------|-------------------------------------------------------------------------------------------------------------------|------|------|----------------------------------------------------------------------------|
| FR-PO-01 | Jenis PO: Sekaligus, Induk, Parsial, BPOM, Desain, Tambahan                                                       | P0   | F2   | Jenis tidak bisa diubah setelah PO diajukan                                |
| FR-PO-02 | Satu PO berisi banyak item produk, masing-masing dengan qty, harga, jadwal, status                                | P0   | F2   | PO-001 berisi A 5.000, B 3.000, C 2.000 pcs dengan status item terpisah    |
| FR-PO-03 | PO Parsial wajib menunjuk PO Induk. Total qty Parsial tidak melebihi komitmen Induk                               | P0   | F2   | Simpan PO Parsial tanpa Induk ditolak. Sisa komitmen terlihat di PO Induk  |
| FR-PO-04 | Rencana tahap produksi di PO Induk. Setiap tahap dapat dibuatkan PO Parsial                                       | P0   | F2   | Skenario Uji 3: 4 tahap × 5.000 pcs, sisa komitmen berkurang tiap tahap    |
| FR-PO-05 | Verifikasi PO oleh Legal (kesesuaian perjanjian) dan Mgr Ops (kapasitas) sebelum approval                         | P0   | F2   | PO tidak bisa ke approval sebelum verifikasi yang diwajibkan selesai       |
| FR-PO-06 | Unggah PO yang ditandatangani klien sebagai syarat status Aktif                                                   | P0   | F2   | Status Aktif ditolak tanpa dokumen TTD                                     |
| FR-AP-01 | Approval Workflow: jenis transaksi, rentang nilai, langkah periksa, approver, mode (salah satu / semua berurutan) | P0   | F2   | Ubah matriks tanpa deploy. Workflow baru berlaku untuk pengajuan baru saja |
| FR-AP-02 | Pengusul dan pemeriksa tidak bisa menyetujui permintaan yang sama                                                 | P0   | F2   | Tombol setujui tidak tampil, dan API menolak                               |
| FR-AP-03 | Approval Inbox dengan dokumen pendukung, catatan, riwayat keputusan                                               | P0   | F2   | Keputusan tercatat dengan waktu, aktor, dan catatan                        |

### E. Produksi, QC, penyerahan, komplain

| ID       | Kebutuhan                                                                                                                                                             | Prio | Fase | Kriteria penerimaan                                                                   |
|----------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------|------|------|---------------------------------------------------------------------------------------|
| FR-OP-01 | Checklist kesiapan per item PO. Prasyarat yang bisa dicek otomatis dicentang sistem (PO TTD, BPOM terbit, sampel disetujui, uang muka terverifikasi, stok teralokasi) | P0   | F4   | "Siap Produksi" ditolak bila ada yang belum terpenuhi, dengan alasan yang ditampilkan |
| FR-OP-02 | "Siap Produksi" mencatat `ready_at` dan memulai deadline 30 Hari Kerja                                                                                                | P0   | F4   | Deadline = 30 HK dari prasyarat terakhir terpenuhi                                    |
| FR-OP-03 | Banyak Batch per item PO: nomor Batch, qty rencana/aktual, tanggal, status, kendala                                                                                   | P0   | F4   | Nomor Batch unik di seluruh sistem                                                    |
| FR-OP-04 | Toleransi ±10%: kekurangan membuat tugas rekonsiliasi. Kelebihan menunggu persetujuan klien sebelum masuk qty serah                                                   | P0   | F4   | Kelebihan tanpa persetujuan klien tidak bisa ditambahkan ke delivery                  |
| FR-QC-01 | Form QC per Batch, unggah hasil, riwayat pemeriksaan ulang                                                                                                            | P0   | F4   | Batch tanpa "Lulus QC" tidak bisa "Siap Diserahkan"                                   |
| FR-QC-02 | Retained sample: qty, lokasi, masa simpan                                                                                                                             | P1   | F4   | Pengingat saat masa simpan berakhir                                                   |
| FR-DL-01 | Penyerahan: diambil klien atau dikirim, item per Batch, penerima, bukti                                                                                               | P0   | F4   | Ditolak bila QC belum lulus, pelunasan belum terverifikasi, atau qty aktual kosong    |
| FR-DL-02 | Tanggal terima dari BA Serah Terima memulai batas klaim 7 Hari Kalender                                                                                               | P0   | F4   | Komplain jenis "terlihat" setelah batas ditandai di luar batas waktu                  |
| FR-CP-01 | Tiket komplain terhubung ke klien, PO, Batch, dan delivery                                                                                                            | P1   | F4   | Komplain tampil di riwayat Batch                                                      |

### F. Inventory

| ID       | Kebutuhan                                                                                                                           | Prio | Fase | Kriteria penerimaan                                          |
|----------|-------------------------------------------------------------------------------------------------------------------------------------|------|------|--------------------------------------------------------------|
| FR-IN-01 | Master bahan baku dan kemasan (umum/khusus klien) dengan supplier, satuan, minimum stok                                             | P0   | F4   | Kemasan khusus wajib punya klien + produk                    |
| FR-IN-02 | Stok per lot: nomor lot supplier, tanggal terima, kedaluwarsa, lokasi, status mutu                                                  | P0   | F4   | Lot "karantina" atau "ditolak" tidak bisa dialokasikan       |
| FR-IN-03 | 10 jenis transaksi stok. Stok hanya berubah lewat transaksi                                                                         | P0   | F4   | Tidak ada field stok yang bisa diedit langsung               |
| FR-IN-04 | Stok fisik, teralokasi ke PO, dan tersedia ditampilkan terpisah                                                                     | P0   | F4   | Alokasi mengurangi "tersedia", tidak mengurangi "fisik"      |
| FR-IN-05 | Perbandingan kebutuhan vs stok per PO dengan status Tersedia / Tidak cukup / Perlu pembelian / Menunggu penerimaan / Siap digunakan | P0   | F4   | Kekurangan otomatis menawarkan Purchase Request              |
| FR-IN-06 | Stock opname dengan selisih dan approval penyesuaian                                                                                | P1   | F4   | Selisih menghasilkan transaksi penyesuaian setelah disetujui |
| FR-IN-07 | Peringatan: di bawah minimum, tidak cukup untuk rencana, mendekati/lewat kedaluwarsa, kemasan khusus belum terpakai                 | P1   | F4   | Peringatan masuk dashboard Mgr Ops                           |

### G. Keuangan

| ID       | Kebutuhan                                                                                                         | Prio | Fase | Kriteria penerimaan                                           |
|----------|-------------------------------------------------------------------------------------------------------------------|------|------|---------------------------------------------------------------|
| FR-FN-01 | CS membuat Invoice Request: PO, jenis (8 jenis BRD), nilai, dasar tagihan                                         | P0   | F2   | Finance menerima notifikasi dan antrean                       |
| FR-FN-02 | Finance menerbitkan invoice: nomor, tanggal, jatuh tempo, dokumen                                                 | P0   | F2   | Hanya Finance yang bisa menerbitkan                           |
| FR-FN-03 | Pembayaran diinput dengan bukti, lalu diverifikasi Finance. Status invoice dihitung dari pembayaran terverifikasi | P0   | F2   | Status Lunas/Sebagian tidak bisa dipilih manual               |
| FR-FN-04 | Deposit 30% PO Induk disimpan terpisah dari pembayaran tahap                                                      | P0   | F2   | Skenario Uji 3: Deposit tidak muncul sebagai pembayaran tahap |
| FR-FN-05 | Rekonsiliasi: dasar hitung, qty awal/aktual, selisih, nilai penyesuaian, dokumen, approval, tanggal selesai       | P0   | F2   | Rekonsiliasi tanpa approval tidak bisa "Selesai"              |
| FR-FN-06 | Pengembalian Deposit hanya bila komitmen selesai dan semua invoice lunas. Target 7 HK                             | P0   | F2   | Ada invoice belum lunas → tugas pengembalian tidak terbentuk  |
| FR-FN-07 | Pembatalan atau pengakhiran: status Deposit hanya ditetapkan lewat pemeriksaan Legal + approval Direktur          | P0   | F2   | Skenario Uji 7                                                |

### H. Lapisan inti: tugas, dokumen, log, dashboard

| ID       | Kebutuhan                                                                                              | Prio | Fase | Kriteria penerimaan                                                         |
|----------|--------------------------------------------------------------------------------------------------------|------|------|-----------------------------------------------------------------------------|
| FR-TK-01 | Setiap aktivitas adalah task dengan PIC, tanggal mulai, deadline, status standar, bukti, tindak lanjut | P0   | F1   | Task tanpa PIC tidak bisa disimpan                                          |
| FR-TK-02 | Task dengan bukti wajib ditolak menjadi "Selesai" bila bukti belum ada                                 | P0   | F1   | Pesan menyebut bukti yang kurang                                            |
| FR-TK-03 | Task tertunda/terlambat wajib punya kategori penyebab (11 kategori BRD). "Lainnya" wajib catatan       | P0   | F3   | Dashboard Direktur memisahkan penyebab klien / perusahaan / eksternal       |
| FR-DC-01 | Document Center: metadata 11 field BRD, versi, tautan ke banyak record, format PDF/Word/Excel/gambar   | P0   | F1   | Satu dokumen bisa ditautkan ke klien dan PO sekaligus                       |
| FR-DC-02 | Pencarian dokumen berdasarkan 8 kriteria BRD bagian 29                                                 | P0   | F1   | Cari berdasarkan nomor Batch mengembalikan dokumen QC terkait               |
| FR-DC-03 | Akses dokumen per tingkat kerahasiaan                                                                  | P1   | F1   | Dokumen legal rahasia tidak terlihat oleh PIC Teknis                        |
| FR-AL-01 | Activity Log append-only untuk setiap perubahan penting, dengan nilai sebelum/sesudah                  | P0   | F1   | Pengguna biasa tidak bisa menghapus atau mengubah log. Koreksi = entri baru |
| FR-DB-01 | Dashboard per peran sesuai BRD bagian 25–28, termasuk Critical Attention untuk Direktur                | P0   | F5   | Angka dashboard sama dengan hasil filter di modul asal                      |

## Aturan bisnis wajib

Aturan ini dijaga di service layer dan diuji per aturan. Pelanggaran ditolak dengan pesan yang menyebut syarat yang kurang. Peringatan saja tidak cukup.

| ID    | Aturan                                                                                                                                                          | Sumber BRD    |
|-------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------|---------------|
| BR-01 | Aktivitas yang mewajibkan bukti tidak bisa "Selesai" tanpa bukti terunggah atau tercatat                                                                        | Bagian 3      |
| BR-02 | Status "Terlambat" dihitung sistem dari deadline, tidak bisa dipilih manual                                                                                     | Bagian 22     |
| BR-03 | Notifikasi BPOM tidak bisa "Siap Diajukan" sebelum persetujuan sampel yang diwajibkan tersedia                                                                  | Bagian 8      |
| BR-04 | Kemasan khusus tidak siap produksi sebelum persetujuan desain dan persetujuan biaya ada                                                                         | Bagian 9      |
| BR-05 | Deadline produksi pertama dihitung dari tanggal pemberitahuan BPOM, bukan tanggal terbit atau tanggal input. Tanpa tanggal pemberitahuan, deadline tidak dibuat | Bagian 10, 21 |
| BR-06 | PO Parsial selalu terhubung ke PO Induk dan tidak pernah berdiri sendiri                                                                                        | Bagian 11     |
| BR-07 | "Siap Produksi" hanya bila semua prasyarat checklist yang berlaku terpenuhi                                                                                     | Bagian 12     |
| BR-08 | Kelebihan produksi tidak masuk qty serah sebelum persetujuan klien tercatat                                                                                     | Bagian 13     |
| BR-09 | Produk tidak bisa "Siap Diserahkan" tanpa Lulus QC                                                                                                              | Bagian 14     |
| BR-10 | Penyerahan butuh QC lulus, pelunasan terverifikasi, qty aktual tercatat, dan dokumen penyerahan siap                                                            | Bagian 16     |
| BR-11 | Deposit dicatat terpisah dan tidak dihitung sebagai pembayaran tahap                                                                                            | Bagian 15, 33 |
| BR-12 | Pengembalian Deposit hanya setelah komitmen selesai dan semua tagihan lunas. Tidak otomatis                                                                     | Bagian 15     |
| BR-13 | Deposit tidak ditetapkan sebagai hak perusahaan tanpa pemeriksaan Legal dan persetujuan Direktur                                                                | Bagian 15, 34 |
| BR-14 | Pembatalan Parsial membekukan pembuatan tahap baru sampai ada keputusan                                                                                         | Bagian 34     |
| BR-15 | Perubahan SLA internal tidak mengubah deadline kontraktual                                                                                                      | v1.1 bagian 4 |
| BR-16 | Pengusul atau pemeriksa tidak boleh menjadi approver pada permintaan yang sama                                                                                  | Usulan desain |
| BR-17 | Stok berubah hanya melalui transaksi persediaan                                                                                                                 | v1.1 bagian 5 |
| BR-18 | Riwayat aktivitas tidak dapat dihapus oleh pengguna biasa. Koreksi dicatat sebagai aktivitas baru                                                               | Bagian 30     |
| BR-19 | Status invoice ditentukan dari pembayaran yang diverifikasi Finance                                                                                             | v1.1 bagian 2 |
| BR-20 | CS tidak bisa mengubah hasil verifikasi Legal atau hasil pemeriksaan operasional                                                                                | Bagian 4      |
| BR-21 | Data penting tidak bisa dihapus permanen tanpa otorisasi Direktur                                                                                               | Bagian 37     |

## Deadline, pengingat, dan eskalasi

Deadline Engine adalah fitur paling kritis. Setiap deadline punya jenis (kontraktual atau SLA), tanggal peristiwa, unit hitung, pasal sumber, dan dokumen sumber. Tanggal peristiwa diinput sebagai tanggal kejadian, bukan diambil dari waktu input.

**Deadline kontraktual bawaan.** Nilainya bisa ditimpa per klausul perjanjian.

| Kode  | Aktivitas                                | Peristiwa pemicu                           | Tenggat                                     | Pemilik                 |
|-------|------------------------------------------|--------------------------------------------|---------------------------------------------|-------------------------|
| DL-01 | Produksi pertama                         | Tanggal pemberitahuan Notifikasi BPOM      | 6 bulan                                     | Legal (pantau), Mgr Ops |
| DL-02 | Selesai Produksi Sekaligus               | Dokumen, bahan awal, dan uang muka lengkap | 30 Hari Kerja                               | Mgr Ops                 |
| DL-03 | Selesai tahap Produksi Parsial           | Prasyarat tahap terkait lengkap            | 30 Hari Kerja                               | Mgr Ops                 |
| DL-04 | Pengembalian Deposit                     | Komitmen selesai + semua tagihan lunas     | 7 Hari Kerja                                | Finance                 |
| DL-05 | Klaim cacat terlihat / kurang qty        | Tanggal terima di BA Serah Terima          | 7 Hari Kalender                             | CS                      |
| DL-06 | Instruksi sisa kemasan khusus            | Tanggal inventarisasi setelah pengakhiran  | 30 Hari Kalender                            | CS, Legal               |
| DL-07 | Pemberitahuan pengakhiran                | Sebelum tanggal efektif pengakhiran        | 180 Hari Kalender                           | Legal                   |
| DL-08 | Pemberitahuan Force Majeure              | Terjadinya Force Majeure                   | 14 Hari Kalender                            | Legal                   |
| DL-09 | Hak pengakhiran karena FM berkepanjangan | FM berlangsung terus-menerus               | \> 60 Hari Kalender (pemicu, bukan tenggat) | Legal                   |
| DL-10 | Perbaikan kelalaian setelah teguran      | Teguran diterima                           | 14 Hari Kalender                            | Legal                   |
| DL-11 | Musyawarah perselisihan                  | Musyawarah dimulai                         | 30 Hari Kalender                            | Legal                   |
| DL-12 | Pemberitahuan perubahan alamat           | Sebelum perubahan berlaku                  | 7 Hari Kalender                             | Legal                   |

**SLA internal.** Dua belas aktivitas dari v1.1 bagian 4 tersedia sebagai aturan nonaktif tanpa angka. Aturan itu aktif setelah perusahaan mengisi jumlah harinya.

**Jadwal pengingat bawaan.** Jadwal ini bisa diubah per jenis aktivitas.

| Waktu          | Tingkat                         | Penerima                                      |
|----------------|---------------------------------|-----------------------------------------------|
| H-14, H-7, H-3 | Pengingat                       | PIC                                           |
| H-1            | Peringatan                      | PIC                                           |
| Hari H         | Jatuh tempo                     | PIC + atasan fungsi                           |
| H+1            | Terlambat, penyebab wajib diisi | PIC + atasan fungsi                           |
| H+3            | Eskalasi                        | Atasan fungsi + Direktur bila berisiko tinggi |
| H+7            | Eskalasi lanjutan               | Direktur                                      |

Kebutuhan tambahan:

- **FR-DE-01 (P0, F3).** Hitungan Hari Kerja melewati Sabtu, Minggu, dan tanggal di `holidays`. Hitungan bulan memakai tanggal yang sama, atau hari terakhir bulan bila tanggal itu tidak ada.

- **FR-DE-02 (P0, F3).** Saat tanggal peristiwa dikoreksi, deadline dihitung ulang. Nilai lama tetap tersimpan di Activity Log.

- **FR-DE-03 (P0, F3).** Deadline yang syaratnya sudah terpenuhi (misalnya produksi pertama sudah dimulai) ditutup otomatis, dan pengingatnya berhenti.

- **FR-DE-04 (P1, F3).** Item berisiko tinggi masuk Critical Attention Direktur, ditandai per aturan.

- **FR-NF-01 (P0, F3).** Notifikasi dalam aplikasi untuk tugas baru, pengingat, dan eskalasi. Pengiriman lewat email dan WhatsApp untuk pengguna internal adalah P1.

## Integrasi WhatsApp dan email

CS mengirim dan mencatat komunikasi klien dari dalam sistem. Setiap pesan tersimpan di Communication Log yang terhubung ke klien dan proyek, PO, atau aktivitas terkait. Input manual selalu tersedia sebagai cadangan.

| ID       | Kebutuhan                                                                                                                               | Prio | Fase | Kriteria penerimaan                                                  |
|----------|-----------------------------------------------------------------------------------------------------------------------------------------|------|------|----------------------------------------------------------------------|
| FR-CM-01 | Communication Log manual: klien, kontak, kanal, waktu, pengguna, ringkasan, lampiran, aktivitas terkait, tindak lanjut + deadline       | P0   | F2   | Log manual bisa diubah menjadi task follow-up dengan satu aksi       |
| FR-CM-02 | Kirim email dari sistem memakai email bisnis perusahaan, dengan template dan lampiran dari Document Center                              | P1   | F3   | Email terkirim tercatat dengan subjek, penerima, waktu, dan lampiran |
| FR-CM-03 | Tangkap email masuk dari klien ke log, dicocokkan dengan alamat kontak                                                                  | P2   | F5   | Email dari alamat kontak terdaftar masuk ke timeline klien           |
| FR-CM-04 | Kirim pesan WhatsApp lewat WhatsApp Business Platform melalui penyedia resmi, memakai template yang disetujui                           | P1   | F3   | Status terkirim/dibaca disimpan bila tersedia dari penyedia          |
| FR-CM-05 | Terima pesan WhatsApp masuk dan tautkan ke klien berdasarkan nomor                                                                      | P2   | F5   | Pesan dari nomor kontak terdaftar masuk ke timeline klien            |
| FR-CM-06 | Template pesan untuk pengingat dokumen, persetujuan sampel, jadwal produksi, invoice, dan pengiriman                                    | P1   | F3   | CS memilih template, dan field otomatis terisi dari record           |
| FR-CM-07 | Akses log mengikuti peran: Legal melihat komunikasi bertopik hukum, Ops melihat yang operasional, Direktur melihat ringkasan + eskalasi | P1   | F3   | Log bertanda "legal" tidak terlihat oleh PIC Teknis                  |

Catatan untuk keputusan teknologi:

- **Biaya dan persetujuan template.** WhatsApp Business Platform mengenakan biaya per percakapan atau pesan, dan pesan di luar jendela layanan wajib memakai template yang sudah disetujui. Developer harus menyerahkan perbandingan penyedia, biaya, dan batasan API sebelum F3 dimulai (v1.1 bagian 6).

- **Kegagalan integrasi.** Integrasi gagal tidak boleh menghentikan alur. Pesan gagal ditandai, dan CS diberi tahu untuk mengirim ulang atau mencatat manual.

- **Kebijakan retensi.** Lama penyimpanan isi pesan dan lampiran mengikuti kebijakan perusahaan yang belum ditetapkan (BRD XV.5).

## Kebutuhan non-fungsional

Angka di kolom target adalah usulan dan dikonfirmasi bersama developer saat estimasi.

| ID     | Kategori              | Kebutuhan                                                                                      | Target usulan                                      |
|--------|-----------------------|------------------------------------------------------------------------------------------------|----------------------------------------------------|
| NFR-01 | Platform              | Aplikasi web, berjalan di browser desktop dan mobile modern tanpa instalasi                    | Chrome, Edge, Safari, dua versi terakhir           |
| NFR-02 | Responsif             | Dashboard, Tugas Saya, Approval Inbox, dan unggah bukti nyaman dipakai di ponsel               | Lebar 360 px ke atas                               |
| NFR-03 | Kinerja               | Halaman daftar dan dashboard termuat cepat pada volume data tahun pertama                      | \< 2 detik untuk 95% permintaan                    |
| NFR-04 | Keamanan akses        | Login individual, RBAC di API (bukan hanya di UI), sesi kedaluwarsa, kebijakan password        | Semua endpoint diuji otorisasi per peran           |
| NFR-05 | Keamanan data         | HTTPS, enkripsi file tersimpan, tautan unduh dokumen sementara dan bertanda tangan             | Tautan kedaluwarsa ≤ 15 menit                      |
| NFR-06 | Audit                 | Activity Log untuk setiap create/update/delete/approval/login                                  | 100% aksi tulis tercatat                           |
| NFR-07 | Backup                | Backup database dan file berkala, diuji pemulihannya                                           | Harian, disimpan 30 hari, uji restore per kuartal  |
| NFR-08 | Ketersediaan          | Jam kerja Senin–Jumat adalah waktu kritis                                                      | 99,5% per bulan                                    |
| NFR-09 | Scheduler             | Job pengingat harian andal dan idempoten, tidak mengirim notifikasi ganda                      | Berjalan 07.00 WIB, retry otomatis                 |
| NFR-10 | Dokumen               | PDF, Word, Excel, gambar. Versi berganda. Batas ukuran per file                                | 25 MB per file                                     |
| NFR-11 | Zona waktu dan bahasa | Antarmuka bahasa Indonesia, format tanggal dan Rupiah Indonesia                                | WIB (Asia/Jakarta)                                 |
| NFR-12 | Konfigurabilitas      | Aturan bisnis yang belum diputuskan disimpan sebagai konfigurasi, bukan kode                   | Matriks approval, SLA, checklist, pengingat, libur |
| NFR-13 | Skalabilitas skema    | Penambahan sub-user, modul, atau Client Portal di masa depan tanpa mengubah struktur inti      | —                                                  |
| NFR-14 | Data pribadi          | Data kontak klien diperlakukan sesuai UU Pelindungan Data Pribadi: akses terbatas dan tercatat | Ditinjau Legal sebelum go-live                     |

## Laporan dan ekspor

Setiap laporan bisa difilter (periode, klien, produk, PIC, status) dan diekspor ke Excel dan PDF. Akses laporan mengikuti peran.

| ID    | Laporan                   | Isi utama                                                                                                  | Pengguna                               | Prio / Fase |
|-------|---------------------------|------------------------------------------------------------------------------------------------------------|----------------------------------------|-------------|
| RP-01 | Keterlambatan             | Task dan deadline terlambat, per penyebab dan per pihak (klien, perusahaan, eksternal), lama keterlambatan | Direktur, semua fungsi untuk bagiannya | P0 / F5     |
| RP-02 | Kinerja per PIC           | Task selesai tepat waktu vs terlambat, beban aktif                                                         | Direktur                               | P1 / F5     |
| RP-03 | Status proyek dan produk  | Posisi tiap produk: sampel, kemasan, BPOM, PO, produksi                                                    | Direktur, CS                           | P0 / F5     |
| RP-04 | Deadline kontraktual      | Semua deadline berjalan dan terlewat, dengan pasal sumber                                                  | Direktur, Legal                        | P0 / F5     |
| RP-05 | Keuangan operasional      | Nilai PO, invoice, pembayaran, sisa tagihan, aging piutang                                                 | Direktur, Finance, CS                  | P0 / F5     |
| RP-06 | Deposit                   | Deposit dikuasai per klien, status, jatuh tempo pengembalian                                               | Direktur, Finance, Legal               | P0 / F5     |
| RP-07 | Produksi dan penyelesaian | Batch per PO, qty rencana vs aktual, hasil QC, sisa komitmen Parsial                                       | Direktur, Mgr Ops                      | P1 / F5     |
| RP-08 | Persediaan                | Stok per lot, teralokasi, kedaluwarsa, kemasan khusus belum terpakai, hasil opname                         | Mgr Ops, Direktur                      | P1 / F5     |
| RP-09 | Komplain                  | Komplain per klien, Batch, jenis, waktu penyelesaian                                                       | Direktur, CS, Mgr Ops                  | P2 / F5     |
| RP-10 | Ekspor data mentah        | Ekspor tabel inti untuk audit atau analisis                                                                | Direktur                               | P0 / F1     |

## Rencana rilis

Pengembangan dibagi menjadi lima fase sesuai urutan BRD bagian 39. Setiap fase ditutup oleh gerbang penerimaan sebelum fase berikutnya dirilis ke pengguna. Tanggal belum ditetapkan dan akan diisi dari estimasi developer. Skema database seluruh fase dikunci di Gerbang 0 agar modul bisa dikerjakan paralel.

```mermaid
flowchart LR
  G0{{"Gerbang 0: keputusan terbuka dijawab, skema ERD dikunci, penyedia WA dipilih"}}
  F1["F1 Fondasi: login, 6 peran, klien, produk, proyek, perjanjian, Document Center, Activity Log, Task dasar"]
  G1{{"Gerbang 1: Skenario Uji 1 lulus, migrasi data klien selesai"}}
  F2["F2 Komersial: PO 3 jenis, Approval Workflow, Invoice Request, invoice, pembayaran, Deposit, rekonsiliasi, Communication Log manual"]
  G2{{"Gerbang 2: Skenario Uji 3 dan 7 lulus pada sisi keuangan"}}
  F3["F3 Legal dan Deadline: Deadline Engine, kalender kerja, pengingat, eskalasi, BPOM, teguran, SLA, email + WA keluar"]
  G3{{"Gerbang 3: Skenario Uji 4, 5, 8 lulus, scheduler stabil 2 minggu"}}
  F4["F4 Operasional: kesiapan, Batch, QC, retained sample, inventory per lot, alokasi, penyerahan, komplain"]
  G4{{"Gerbang 4: Skenario Uji 2, 3, 6 lulus end-to-end"}}
  F5["F5 Dashboard dan Laporan: 4 dashboard + Critical Attention, laporan RP-01 sampai RP-09, WA/email masuk"]
  G5{{"Gerbang 5: seluruh kriteria BRD 41 terpenuhi, go-live penuh"}}
  G0 --> F1 --> G1 --> F2 --> G2 --> F3 --> G3 --> F4 --> G4 --> F5 --> G5
```

Risiko urutan BRD: Direktur baru mendapat dashboard di F5. Rancangan ini mengusulkan agar setiap fase merilis versi sederhana dari dashboard yang relevan, berupa daftar dan hitungan dari modul fase itu. Dengan begitu, pengguna sudah bisa memantau sejak F1. Tampilan dashboard lengkap tetap di F5.

## Kriteria penerimaan dan UAT

Aplikasi siap dipakai bila delapan skenario uji BRD bagian 40 lulus, dijalankan oleh pengguna dari peran yang sebenarnya. Setiap skenario juga menguji bahwa aksi terlarang benar-benar ditolak, tidak hanya bahwa alur normal berjalan.

| Skenario                      | Dijalankan oleh              | Hasil yang harus terlihat                                                                                 | Uji negatif (harus ditolak)                                                     | FR / BR terkait              |
|-------------------------------|------------------------------|-----------------------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------|------------------------------|
| 1\. Satu klien, banyak produk | CS                           | Tiga produk dengan nomor dan status BPOM terpisah                                                         | Mengisi nomor BPOM di level klien                                               | FR-PR-01, FR-BP-01           |
| 2\. Produksi Sekaligus        | CS, Finance, Mgr Ops         | PO → DP 50% → checklist → Batch → QC → pelunasan → serah terima                                           | Serah terima sebelum QC lulus atau pelunasan terverifikasi                      | FR-OP-01, FR-DL-01, BR-10    |
| 3\. Produksi Parsial          | CS, Finance, Mgr Ops         | PO Induk 20.000 pcs, Deposit Rp60 juta, 4 PO Parsial, sisa komitmen turun per tahap, Deposit dikembalikan | Pengembalian Deposit saat masih ada invoice belum lunas. PO Parsial tanpa Induk | FR-PO-03, FR-FN-04, FR-FN-06 |
| 4\. Deadline BPOM             | PIC Teknis, Legal            | Tanggal pemberitahuan 10 Jan → deadline 10 Jul + pengingat H-14 s.d. H+7                                  | Deadline dibuat tanpa tanggal pemberitahuan                                     | FR-BP-02, FR-DE-01, BR-05    |
| 5\. Keterlambatan klien       | CS, Direktur                 | PO menunggu klien lewat tenggat, penyebab "Menunggu persetujuan klien", eskalasi terkirim                 | Status "Terlambat" dipilih manual                                               | FR-TK-03, BR-02              |
| 6\. Keterlambatan operasional | Mgr Ops                      | Kendala tercatat, status Tertunda, notifikasi ke pihak terkait                                            | Menunda tanpa kategori penyebab                                                 | FR-OP-03, FR-TK-03           |
| 7\. Pembatalan                | CS, Legal, Mgr Ops, Direktur | Tahap baru dibekukan, inventaris tercatat, keputusan Deposit oleh Direktur                                | Deposit menjadi hak perusahaan tanpa pemeriksaan Legal                          | FR-FN-07, BR-13, BR-14       |
| 8\. Pengakhiran kerja sama    | Legal, Mgr Ops, CS           | Tanggal efektif terhitung, inventaris, deadline instruksi kemasan 30 hari, daftar PO dan tagihan terbuka  | —                                                                               | DL-06, DL-07                 |

Skenario tambahan dari PRD ini:

9. **Toleransi produksi.** Qty aktual 4.600 dari 5.000 menghasilkan tugas rekonsiliasi. Qty aktual 5.400 tidak bisa diserahkan sebelum persetujuan klien tercatat.

10. **Hari Kerja.** Deadline 30 HK yang melewati libur nasional dan cuti bersama jatuh pada tanggal yang benar.

11. **Pemisahan tugas.** Mgr Ops yang mengusulkan rekonsiliasi tidak bisa menyetujuinya.

12. **Hak akses.** PIC Teknis tidak bisa membuka invoice atau PO di luar tugasnya, termasuk lewat URL atau API langsung.

Syarat go-live: semua kebutuhan P0 lulus, semua skenario 1–12 lulus, tidak ada defect kritis terbuka, data klien dan perjanjian aktif sudah dimigrasikan, dan pengguna keenam peran sudah dilatih.

## Risiko, dependensi, dan pertanyaan terbuka

**Risiko**

| Risiko                                                        | Dampak                                                  | Mitigasi                                                                                                    |
|---------------------------------------------------------------|---------------------------------------------------------|-------------------------------------------------------------------------------------------------------------|
| Matriks approval dan SLA belum ditetapkan saat coding dimulai | Workflow tidak bisa diuji dengan aturan sebenarnya      | Bangun sebagai konfigurasi dan isi nilai sementara. Gerbang 0 mensyaratkan matriks final sebelum F2 dirilis |
| Pengguna tetap mencatat di luar sistem (chat, spreadsheet)    | Dashboard dan deadline tidak akurat                     | Gerbang mensyaratkan data aktif dimigrasikan. Direktur menetapkan sistem sebagai sumber resmi               |
| Biaya dan batasan WhatsApp API                                | Anggaran membengkak, template ditolak                   | Pilih penyedia di Gerbang 0. Log manual tetap tersedia                                                      |
| Input stok tidak disiplin                                     | Perbandingan kebutuhan vs stok salah, produksi tertahan | Stok hanya lewat transaksi. Stock opname berkala dengan approval selisih                                    |
| Tanggal peristiwa diinput salah                               | Deadline kontraktual salah dan berisiko hukum           | Wajib bukti dokumen untuk tanggal kunci (BPOM, BA serah terima). Koreksi menghitung ulang dan tercatat      |
| Beban kerja Direktur sebagai approver                         | Bottleneck approval                                     | Matriks nilai mendelegasikan transaksi rutin ke Mgr Ops. Eskalasi approval yang menunggu                    |

**Dependensi**

- Kalender hari libur dan cuti bersama tahun berjalan, diinput sebelum F3.

- Akun email bisnis dan nomor WhatsApp bisnis yang terverifikasi di penyedia resmi.

- Template perjanjian dan daftar pasal yang menjadi sumber deadline, dari Legal.

- Data awal: klien aktif, produk, perjanjian, PO berjalan, dan saldo Deposit.

- Master bahan baku, kemasan, lokasi gudang, dan minimum stok, dari Mgr Ops.

**Pertanyaan terbuka.** Pertanyaan berikut harus dijawab sebelum Gerbang 0.

- Batas nilai approval per jenis transaksi untuk Mgr Ops dan Direktur, dan mana yang butuh keduanya (BRD XV.1)

- Angka SLA internal untuk 12 aktivitas (BRD XV.2)

- Pengguna Finance, dan apakah invoice rutin perlu approval Direktur (BRD XV.3)

- Satuan, metode stok, lokasi gudang, minimum stok, jadwal opname (BRD XV.4)

- Penyedia WhatsApp, alamat email, kebijakan retensi komunikasi (BRD XV.5)

- Mekanisme penunjukan, penggantian, dan penutupan tugas PIC Teknis (BRD XV.6)

- Cakupan pengadaan: PR saja, atau sampai PO supplier dan penerimaan barang (BRD XV.7)

- Perlakuan selisih produksi di luar ±10%, dan apakah pelunasan dihitung dari qty PO atau qty aktual

- Apakah cuti bersama dan Sabtu dihitung sebagai hari libur dalam Hari Kerja

- Alur dan SLA penanganan komplain

- Aturan perpanjangan masa berlaku Notifikasi BPOM yang harus dipantau
