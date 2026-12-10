**BUSINESS PROCESS & SYSTEM REQUIREMENT**

**PERUSAHAAN– Manufacturing Commercial & Operations Monitoring System**

**Dokumen Kebutuhan Bisnis dan Sistem untuk Pengembangan Aplikasi**

**Pengguna internal:** Direktur, Customer Service, Legal, dan Manager Operasional  
**Versi dokumen:** 1.0  
**Tujuan:** Menjadi acuan proses bisnis, fitur, struktur data, hak akses, dan aturan sistem bagi developer sebelum pengembangan aplikasi dimulai.

**BAGIAN I – TUJUAN DAN KONSEP SISTEM**

**1\. Latar Belakang**

Perusahaan menjalankan kegiatan usaha produksi kosmetika berdasarkan permintaan klien. Dalam pelaksanaannya, satu klien dapat memiliki beberapa produk, setiap produk dapat melalui tahapan pengembangan formula dan pengurusan Notifikasi BPOM, serta dapat memiliki satu atau beberapa Purchase Order (PO).

Pekerjaan tersebut melibatkan beberapa fungsi, antara lain komunikasi dengan klien, pemeriksaan dokumen, pengurusan aspek legal dan kontraktual, pengelolaan produksi, pengendalian mutu, pembayaran, serta penyerahan produk.

Karena setiap tahapan memiliki dokumen, tenggat waktu, dan penanggung jawab yang berbeda, diperlukan suatu aplikasi terintegrasi agar seluruh kegiatan komersial dan operasional dapat dipantau dalam satu sistem.

**2\. Tujuan Sistem**

Aplikasi ini dibangun untuk:

1. Mencatat seluruh klien, produk, proyek kerja sama, dan pesanan produksi.
2. Memetakan seluruh tahapan pekerjaan sejak permintaan pertama klien sampai produk diserahkan.
3. Memastikan setiap pekerjaan memiliki penanggung jawab (PIC).
4. Memastikan setiap dokumen yang diperlukan tersedia dan tersimpan.
5. Mencatat tenggat waktu berdasarkan kontrak dan jadwal operasional.
6. Memberikan pengingat otomatis sebelum dan setelah tenggat waktu.
7. Menampilkan pekerjaan yang tertunda, terlambat, atau membutuhkan keputusan.
8. Memantau kewajiban pembayaran, Deposit, invoice, dan rekonsiliasi.
9. Menyimpan riwayat seluruh aktivitas dan perubahan data.
10. Memberikan Direktur gambaran menyeluruh mengenai kondisi seluruh klien dan proyek.

**3\. Prinsip Utama Sistem**

Sistem tidak boleh hanya menjadi tempat penyimpanan data atau pencatatan status.

Setiap aktivitas harus memiliki komponen berikut:

| **Komponen**       | **Fungsi**                                              |
| ------------------ | ------------------------------------------------------- |
| Aktivitas          | Pekerjaan yang harus dilakukan                          |
| PIC                | Pengguna yang bertanggung jawab                         |
| Tanggal mulai      | Tanggal aktivitas dimulai                               |
| Deadline           | Batas waktu penyelesaian                                |
| Dokumen            | Dokumen yang diperlukan atau dihasilkan                 |
| Status             | Kondisi pekerjaan terkini                               |
| Bukti penyelesaian | Dokumen atau catatan yang membuktikan pekerjaan selesai |
| Tindak lanjut      | Aktivitas berikutnya yang harus dilakukan               |

**Aturan utama:** Suatu aktivitas tidak dapat dinyatakan selesai hanya karena statusnya diubah. Jika aktivitas memerlukan dokumen atau bukti, pengguna harus mengunggah atau mencatat bukti tersebut.

**BAGIAN II – PENGGUNA DAN HAK AKSES**

**4\. Empat Jenis Pengguna**

Aplikasi hanya memiliki empat kategori akses internal.

**A. Direktur**

Fungsi: Pengawasan, pengambilan keputusan, dan persetujuan.

Hak akses:

- Melihat seluruh klien dan proyek.
- Melihat seluruh PO, status produksi, BPOM, dokumen, invoice, pembayaran, dan Deposit.
- Melihat pekerjaan yang terlambat atau berisiko.
- Memberikan persetujuan atas keputusan yang membutuhkan kewenangan Direktur.
- Melihat laporan kinerja dan laporan keuangan operasional.
- Melihat riwayat aktivitas seluruh pengguna.
- Menetapkan atau mengubah PIC dan kewenangan pengguna.
- Memberikan instruksi atau catatan kepada tim.

Direktur tidak harus mengerjakan atau menginput seluruh aktivitas harian.

**B. Customer Service (CS)**

Fungsi: Pengelolaan hubungan dan komunikasi dengan klien.

Hak akses:

- Membuat data klien.
- Membuat data produk dan proyek kerja sama.
- Mencatat permintaan atau pesanan klien.
- Mengunggah dokumen dari klien.
- Memantau kelengkapan dokumen.
- Mencatat persetujuan sampel dan desain dari klien.
- Memantau status pengurusan BPOM.
- Mencatat komunikasi dan tindak lanjut kepada klien.
- Memantau persetujuan PO.
- Menginformasikan invoice dan pembayaran kepada klien.
- Memantau jadwal produksi dan penyerahan produk.
- Mencatat komplain atau permintaan tambahan dari klien.

CS menjadi pintu masuk komunikasi dan koordinasi dengan klien. Namun, CS tidak dapat mengubah hasil verifikasi Legal atau hasil pemeriksaan operasional tanpa persetujuan pihak terkait.

**C. Legal**

Fungsi: Pengawasan aspek kontrak, kewajiban, dokumen legal, dan risiko hukum.

Hak akses:

- Memeriksa dan mengelola dokumen perjanjian.
- Mencatat tanggal berlaku dan berakhirnya perjanjian.
- Memantau kewajiban kontraktual.
- Memantau tenggat pemberitahuan dan teguran.
- Memeriksa dokumen PO dari aspek kesesuaian dengan perjanjian.
- Memantau kewajiban repeat order dan tindak lanjut Notifikasi BPOM berdasarkan perjanjian.
- Memantau risiko pembatalan atau tidak dilanjutkannya produksi.
- Menyiapkan surat pemberitahuan, teguran, atau dokumen hukum lainnya.
- Memantau Force Majeure, wanprestasi, pengakhiran, dan penyelesaian kewajiban.
- Memberikan catatan risiko dan rekomendasi kepada Direktur.

Legal tidak mengubah jadwal produksi secara sepihak. Legal memastikan aspek kontraktualnya terpenuhi dan memberi peringatan apabila ada risiko.

**D. Manager Operasional**

Fungsi: Pengelolaan dan pengawasan pelaksanaan pekerjaan produksi.

Hak akses:

- Melihat seluruh proyek yang telah siap diproses secara operasional.
- Mengelola jadwal produksi.
- Mengelola kebutuhan bahan baku dan kemasan.
- Mengelola kesiapan produksi.
- Mencatat nomor Batch.
- Memantau proses produksi.
- Memantau QC dan hasil produksi.
- Mencatat jumlah aktual hasil produksi.
- Mengelola persediaan produk dan kemasan.
- Mengelola kesiapan penyerahan atau pengiriman.
- Mengunggah bukti produksi, QC, dan serah terima.
- Memberikan laporan kendala operasional kepada Direktur.

Manager Operasional tidak dapat mengubah nilai PO, ketentuan Deposit, atau klausul kontrak tanpa proses persetujuan yang sesuai.

**5\. Matriks Hak Akses**

Keterangan:

- **Kelola:** dapat membuat dan mengubah data sesuai tanggung jawab.
- **Lihat:** hanya dapat melihat.
- **Setujui:** dapat memberikan persetujuan.
- **Rekomendasi:** memberikan catatan atau rekomendasi, bukan keputusan final.

| **Modul**                    | **Direktur**              | **CS**                | **Legal**            | **Manager Operasional**    |
| ---------------------------- | ------------------------- | --------------------- | -------------------- | -------------------------- |
| Dashboard seluruh perusahaan | Kelola                    | Lihat terbatas        | Lihat terbatas       | Lihat terbatas             |
| Data klien                   | Lihat                     | Kelola                | Lihat                | Lihat                      |
| Data produk                  | Lihat                     | Kelola                | Lihat                | Kelola teknis              |
| Data perjanjian              | Setujui                   | Lihat                 | Kelola               | Lihat                      |
| Data PO                      | Setujui sesuai kewenangan | Kelola administratif  | Verifikasi           | Verifikasi operasional     |
| Dokumen klien                | Lihat                     | Kelola                | Kelola dokumen legal | Kelola dokumen operasional |
| Monitoring BPOM              | Lihat                     | Koordinasi            | Pantau kewajiban     | Koordinasi teknis          |
| Jadwal produksi              | Lihat                     | Lihat                 | Lihat                | Kelola                     |
| Batch dan QC                 | Lihat                     | Lihat                 | Lihat                | Kelola                     |
| Persediaan                   | Lihat                     | Lihat                 | Lihat                | Kelola                     |
| Invoice dan pembayaran       | Lihat/Setujui             | Kelola koordinasi     | Pantau kewajiban     | Lihat                      |
| Deposit dan rekonsiliasi     | Setujui                   | Kelola koordinasi     | Verifikasi ketentuan | Verifikasi data produksi   |
| Surat teguran/pemberitahuan  | Setujui                   | Koordinasi            | Kelola               | Memberi informasi          |
| Pengakhiran kerja sama       | Setujui                   | Koordinasi            | Kelola proses legal  | Memberi informasi          |
| Laporan                      | Seluruh laporan           | Laporan terkait klien | Laporan legal        | Laporan operasional        |

**Catatan pengembangan:** Hak akses harus dapat diatur lebih lanjut oleh administrator sistem yang kewenangannya dipegang Direktur. Sistem tetap mencatat siapa yang melakukan perubahan dan kapan perubahan dilakukan.

**BAGIAN III – STRUKTUR DATA UTAMA**

**6\. Struktur Hubungan Data**

Struktur data harus dibuat sejak awal agar aplikasi dapat menampung satu klien dengan beberapa produk dan satu produk dengan beberapa PO maupun Batch.

Struktur yang direkomendasikan:

CLIENT  
→ PRODUCT  
→ PROJECT / COOPERATION  
→ AGREEMENT  
→ BPOM NOTIFICATION  
→ PURCHASE ORDER  
→ PRODUCTION  
→ BATCH  
→ QC  
→ DELIVERY  
→ INVOICE & PAYMENT  
→ DOCUMENT & ACTIVITY HISTORY

**Penjelasan setiap data**

**1\. Client**

Data identitas klien:

- Client ID.
- Nama badan usaha atau perorangan.
- Nama merek.
- Nama PIC.
- Alamat.
- Nomor telepon.
- Email.
- NIB dan dokumen pendukung jika diperlukan.
- Status hubungan kerja sama.

Satu klien dapat mempunyai banyak produk.

**2\. Product**

Data masing-masing produk:

- Product ID.
- Client ID.
- Nama produk.
- Kategori produk.
- Spesifikasi.
- Formula atau referensi formula internal.
- Status pengembangan sampel.
- Status persetujuan sampel.
- Nomor Notifikasi BPOM.
- Tanggal pemberitahuan Notifikasi BPOM.
- Tanggal diterbitkan Notifikasi BPOM.
- Masa penggunaan berdasarkan kesepakatan kerja sama.
- Informasi masa simpan atau kedaluwarsa.
- Informasi desain kemasan.

Setiap produk harus memiliki data BPOM dan riwayatnya sendiri. Jangan menggabungkan semua produk dalam satu data BPOM klien.

**3\. Project / Cooperation**

Data kerja sama:

- Project ID.
- Client ID.
- Nama proyek.
- Tanggal mulai.
- Perjanjian yang digunakan.
- Tanggal tanda tangan.
- Tanggal berakhir.
- Status kerja sama.
- PIC CS.
- PIC Legal.
- PIC Operasional.
- Catatan khusus.

Satu klien dapat memiliki beberapa proyek atau kerja sama.

**4\. Agreement**

Data perjanjian:

- Nomor perjanjian.
- Tanggal penandatanganan.
- Tanggal mulai dan berakhir.
- Dokumen perjanjian.
- Status tanda tangan.
- Ketentuan khusus.
- Pengingat masa berlaku.
- Riwayat perubahan atau addendum.

**5\. Purchase Order**

Sistem harus membedakan tiga jenis dokumen:

- PO Produksi Sekaligus.
- PO Induk.
- PO Produksi Parsial.

PO harus memiliki:

- Nomor PO.
- Jenis PO.
- Klien.
- Produk.
- Jumlah.
- Harga satuan.
- Nilai total.
- Jadwal produksi.
- Jadwal penyerahan.
- Ketentuan pembayaran.
- Tanggal persetujuan.
- Dokumen PO.
- Status PO.

Satu PO dapat berisi beberapa produk. Karena itu, sistem harus menyediakan tabel rincian produk di dalam satu PO, bukan hanya satu kolom nama produk.

**6\. Batch**

Data produksi:

- Batch ID.
- Nomor Batch.
- Product ID.
- PO terkait.
- Tahap produksi.
- Jumlah rencana.
- Jumlah aktual.
- Tanggal produksi.
- Status produksi.
- Hasil QC.
- Catatan penyimpangan.
- Retained sample.
- Dokumen pendukung.

**7\. Invoice & Payment**

Data keuangan:

- Nomor invoice.
- Jenis invoice.
- PO terkait.
- Nilai tagihan.
- Tanggal terbit.
- Tanggal jatuh tempo.
- Pembayaran yang diterima.
- Tanggal pembayaran.
- Bukti transfer.
- Sisa tagihan.
- Status pembayaran.

Jenis invoice harus dapat membedakan:

- Deposit PO Induk.
- Uang muka produksi.
- Pelunasan produksi.
- Biaya BPOM.
- Biaya uji stabilitas.
- Biaya desain khusus kemasan.
- Biaya pengiriman.
- Reimbursement lainnya.

**8\. Document Center**

Semua dokumen disimpan dengan hubungan ke klien, produk, perjanjian, PO, atau Batch yang tepat.

Setiap dokumen mempunyai:

- Nama dokumen.
- Jenis dokumen.
- Nomor dokumen jika ada.
- Tanggal dokumen.
- Pihak penerbit.
- Status dokumen.
- Versi dokumen.
- Tanggal unggah.
- Pengunggah.
- Data terkait (client/product/PO/Batch).
- Catatan atau keterangan.

**BAGIAN IV – ALUR PROSES BISNIS**

**7\. Tahap 1: Penerimaan Permintaan Klien**

**Penanggung jawab utama: CS**

Urutan aktivitas:

1. CS menerima permintaan atau kebutuhan produksi dari calon klien.
2. CS membuat data klien.
3. CS mencatat merek dan produk yang akan dibuat.
4. CS mencatat kebutuhan awal klien.
5. CS mengumpulkan dokumen awal yang diperlukan.
6. CS membuat data proyek kerja sama.
7. Sistem membuat daftar tugas lanjutan.

Data yang diinput:

- Nama klien.
- Nama merek.
- Nama produk.
- Jenis produk.
- Jumlah rencana.
- Spesifikasi awal.
- Kebutuhan formula.
- Kebutuhan kemasan.
- Kontak klien.
- Catatan komunikasi.

Dokumen yang dapat dilampirkan:

- Identitas atau dokumen badan usaha.
- NIB apabila relevan.
- Dokumen merek.
- Brief produk.
- Dokumen pendukung lainnya.

Status:

- Lead Baru.
- Dalam Pemeriksaan.
- Menunggu Dokumen Klien.
- Siap Dilanjutkan.
- Tidak Dilanjutkan.

**Hasil tahap:** Data klien dan proyek sudah tercatat dan dapat diproses ke tahap pengembangan produk.

**8\. Tahap 2: Pengembangan Formula dan Sampel**

**Penanggung jawab koordinasi: CS**  
**Penanggung jawab pelaksanaan: Manager Operasional atau pihak teknis yang ditunjuk Perusahaan.**

Urutan aktivitas:

1. CS mencatat permintaan pengembangan produk.
2. Manager Operasional menerima informasi kebutuhan produk.
3. Proses pengembangan formula dilakukan.
4. Sampel produk disiapkan.
5. Sampel disampaikan kepada klien.
6. CS mencatat tanggal pengiriman sampel.
7. CS memantau tanggapan klien.
8. Apabila ada revisi, sistem membuat aktivitas revisi sampel.
9. Setelah disetujui, Berita Acara Persetujuan Produk Sampel diunggah dan dicatat.

Dokumen:

- Product Brief.
- Data atau catatan formula internal.
- Dokumen sampel.
- Bukti pengiriman sampel.
- Catatan revisi.
- Berita Acara Persetujuan Produk Sampel.

Status:

- Belum Dimulai.
- Dalam Pengembangan.
- Sampel Siap.
- Menunggu Persetujuan Klien.
- Revisi Sampel.
- Disetujui.
- Dibatalkan.

**Aturan sistem:** Proses pengajuan Notifikasi BPOM tidak dapat ditandai siap apabila persetujuan sampel yang diwajibkan belum tersedia.

**9\. Tahap 3: Desain dan Persetujuan Kemasan**

**Penanggung jawab koordinasi: CS**  
**Penanggung jawab pelaksanaan: Manager Operasional**  
**Legal: verifikasi apabila terdapat persoalan kontraktual atau risiko penandaan.**

Urutan aktivitas:

1. CS mencatat kebutuhan desain kemasan.
2. Manager Operasional mengelola kebutuhan desain dan pengadaan kemasan.
3. Desain disampaikan kepada klien.
4. CS mencatat revisi atau persetujuan.
5. Setelah disetujui, dokumen persetujuan diunggah.
6. Jika terdapat kemasan khusus, dibuat PO atau dokumen pemesanan khusus.
7. Sistem mencatat status pembayaran kemasan khusus.
8. Manager Operasional mencatat status pengadaan dan persediaan kemasan.

Dokumen:

- Desain kemasan.
- Bukti persetujuan desain.
- Berita Acara Persetujuan Desain Produk.
- PO Desain Produk.
- Invoice kemasan.
- Bukti pembayaran.
- Catatan persediaan.

**Aturan sistem:** Kemasan khusus yang belum mendapatkan persetujuan desain dan persetujuan biaya tidak boleh dinyatakan siap digunakan untuk produksi.

**10\. Tahap 4: Pengajuan dan Monitoring Notifikasi BPOM**

**Penanggung jawab proses: Manager Operasional atau PIC teknis yang ditunjuk**  
**CS: koordinasi dan komunikasi klien**  
**Legal: monitoring kewajiban dan tenggat kontraktual.**

Urutan aktivitas:

1. CS mencatat bahwa sampel telah disetujui.
2. Data dan dokumen produk disiapkan untuk pengajuan.
3. PO pengurusan Notifikasi BPOM dibuat sesuai mekanisme perusahaan.
4. Proses pengajuan dicatat.
5. Status pengajuan diperbarui sesuai perkembangan aktual.
6. Apabila ada permintaan perbaikan atau dokumen tambahan, sistem membuat tugas tindak lanjut.
7. Setelah Notifikasi BPOM diterbitkan, nomor dan dokumen diunggah.
8. Tanggal pemberitahuan penerbitan dan tanggal penerbitan dicatat secara terpisah.
9. Sistem membuat pengingat kewajiban produksi pertama sesuai perjanjian.

Data wajib:

- Nama produk.
- Nomor Notifikasi BPOM.
- Tanggal pengajuan.
- Tanggal pemberitahuan diterbitkan.
- Tanggal diterbitkan.
- Status.
- Dokumen hasil.
- Catatan tindak lanjut.
- PIC.

Status:

- Persiapan Dokumen.
- Siap Diajukan.
- Dalam Pengajuan.
- Perlu Perbaikan.
- Menunggu Dokumen.
- Diterbitkan.
- Tidak Dilanjutkan.
- Dalam Penanganan Khusus.

**Aturan penting:** Sistem harus membedakan tanggal pemberitahuan penerbitan Notifikasi BPOM dengan tanggal penerbitan yang tercantum pada dokumen, karena perjanjian menggunakan tanggal pemberitahuan sebagai dasar penghitungan kewajiban pemesanan produksi pertama.

**11\. Tahap 5: Penetapan Mekanisme Produksi**

**Penanggung jawab koordinasi: CS**  
**Verifikasi: Legal dan Manager Operasional**

Setelah Notifikasi BPOM diterbitkan, sistem meminta CS menentukan mekanisme produksi.

Terdapat dua pilihan.

**A. Produksi Sekaligus**

Alur:

1. CS mencatat permintaan jumlah produk.
2. Manager Operasional memeriksa kapasitas dan jadwal.
3. PO Produksi Sekaligus diterbitkan.
4. Legal memeriksa kesesuaian PO dengan perjanjian jika diperlukan.
5. Klien menyetujui dan menandatangani PO.
6. Invoice uang muka 50% diterbitkan.
7. CS memantau pembayaran.
8. Manager Operasional memastikan seluruh prasyarat produksi terpenuhi.
9. Produksi dimulai.
10. Pelunasan 50% ditagihkan sebelum penyerahan atau pengiriman.

**B. Produksi Parsial**

Alur:

1. CS mencatat jumlah keseluruhan komitmen produksi.
2. Manager Operasional memeriksa kapasitas dan rencana produksi.
3. PO Induk dibuat untuk keseluruhan komitmen produksi.
4. PO Induk memuat jumlah keseluruhan, harga, nilai total, Deposit, dan rencana tahap produksi.
5. Klien menyetujui dan menandatangani PO Induk.
6. Invoice Deposit 30% diterbitkan.
7. CS memantau pembayaran Deposit.
8. Manager Operasional menyusun jadwal Tahap Produksi.
9. Setiap tahap dibuatkan PO Produksi Parsial.
10. Klien menyetujui PO Produksi Parsial.
11. Invoice uang muka 50% tahap terkait diterbitkan.
12. Produksi tahap terkait dimulai setelah prasyaratnya terpenuhi.
13. Pelunasan 50% dilakukan sebelum penyerahan produk tahap tersebut.
14. Sistem memperbarui sisa komitmen produksi.
15. Proses berulang sampai seluruh komitmen produksi diselesaikan.
16. Deposit diproses untuk pengembalian setelah seluruh syarat pengembaliannya terpenuhi.

**Aturan sistem yang wajib:** PO Induk dan PO Produksi Parsial merupakan dua jenis dokumen yang berbeda. PO Produksi Parsial harus selalu terhubung dengan PO Induk dan tidak boleh dianggap sebagai pesanan baru yang berdiri sendiri.

**12\. Tahap 6: Kesiapan Produksi**

**Penanggung jawab: Manager Operasional**

Sebelum produksi dimulai, sistem harus memeriksa daftar prasyarat berikut:

- PO telah disetujui dan ditandatangani.
- Notifikasi BPOM telah diterbitkan.
- Sampel telah disetujui.
- Dokumen produksi telah lengkap.
- Bahan awal telah tersedia.
- Uang muka produksi telah diterima.
- Kemasan yang diperlukan telah tersedia.
- Jadwal produksi telah ditetapkan.

Daftar tersebut harus dapat dikonfigurasi berdasarkan jenis pekerjaan, karena tidak semua produk memerlukan dokumen atau material yang sama.

Jika ada prasyarat yang belum terpenuhi, status menjadi **Belum Siap Produksi** dan sistem menunjukkan alasan yang belum terpenuhi.

Jika seluruh prasyarat terpenuhi, Manager Operasional dapat mengubah status menjadi **Siap Produksi**.

Sistem kemudian mencatat tanggal mulai penghitungan waktu penyelesaian produksi.

**13\. Tahap 7: Pelaksanaan Produksi dan Monitoring Batch**

**Penanggung jawab: Manager Operasional**

Data produksi yang harus dicatat:

- PO terkait.
- Produk.
- Nomor Batch.
- Tahap produksi.
- Jumlah rencana.
- Jumlah aktual.
- Tanggal mulai.
- Target selesai.
- Tanggal selesai.
- Status.
- Kendala.
- Dokumen pendukung.

Status:

- Menunggu Kesiapan.
- Siap Produksi.
- Dalam Produksi.
- Tertunda.
- Selesai Produksi.
- Menunggu QC.
- Lulus QC.
- Tidak Lulus QC.

Sistem wajib dapat mencatat lebih dari satu Batch untuk satu produk dan satu PO.

**Pengendalian kuantitas produksi**

Sistem harus mendukung toleransi produksi sebesar ±10% sesuai ketentuan PO dan perjanjian.

Apabila jumlah aktual lebih sedikit:

- Catat jumlah aktual.
- Hitung selisih.
- Buat tugas rekonsiliasi.
- Tandai kebutuhan penyesuaian invoice atau refund/rebate sesuai kesepakatan.

Apabila jumlah aktual lebih banyak:

- Catat jumlah aktual.
- Hitung kelebihan.
- Minta persetujuan klien.
- Catat biaya tambahan yang disepakati.
- Jangan menambahkan kelebihan produk ke jumlah yang akan diserahkan sebelum persetujuan klien tercatat.

**14\. Tahap 8: QC dan Retained Sample**

**Penanggung jawab: Manager Operasional**

Setiap Batch harus memiliki catatan pemeriksaan mutu.

Data:

- Nomor Batch.
- Tanggal QC.
- Hasil pemeriksaan.
- Status kelulusan.
- Catatan penyimpangan.
- Dokumen hasil pemeriksaan.
- Data retained sample.
- Jumlah retained sample.
- Lokasi penyimpanan sampel.
- Masa penyimpanan sampel.

Sistem harus menyediakan:

- Form QC.
- Upload hasil QC.
- Pencatatan retained sample.
- Riwayat pengujian.
- Catatan komplain yang berkaitan dengan Batch.

Status QC:

- Menunggu QC.
- Dalam Pemeriksaan.
- Lulus.
- Tidak Lulus.
- Pemeriksaan Ulang.

**Aturan sistem:** Produk tidak dapat ditandai siap diserahkan apabila belum memperoleh status lulus QC.

**15\. Tahap 9: Penagihan, Pelunasan, dan Rekonsiliasi**

**CS:** koordinasi tagihan dengan klien.  
**Manager Operasional:** memberikan data aktual produksi.  
**Legal:** memantau kewajiban kontraktual.  
**Direktur:** persetujuan sesuai kewenangan perusahaan.

Sistem harus dapat menampilkan:

1. Nilai PO.
2. Nilai uang muka.
3. Nilai pelunasan.
4. Nilai Deposit.
5. Biaya tambahan.
6. Reimbursement.
7. Pembayaran yang telah diterima.
8. Sisa tagihan.
9. Tanggal jatuh tempo.
10. Status pembayaran.

Status invoice:

- Draft.
- Diterbitkan.
- Menunggu Pembayaran.
- Dibayar Sebagian.
- Lunas.
- Terlambat.
- Dibatalkan.

**Rekonsiliasi**

Rekonsiliasi dilakukan apabila:

- Jumlah aktual berbeda dari jumlah PO.
- Ada kelebihan produksi.
- Ada kekurangan produksi.
- Ada biaya tambahan.
- Ada pengembalian dana atau rebate.
- Ada penyelesaian Deposit.

Setiap rekonsiliasi wajib mencatat:

- Dasar perhitungan.
- Jumlah awal.
- Jumlah aktual.
- Selisih.
- Nilai penyesuaian.
- Dokumen pendukung.
- Persetujuan pihak terkait.
- Tanggal penyelesaian.

**Pengembalian Deposit**

Untuk Produksi Parsial:

- Sistem mencatat nilai Deposit sebesar 30% dari keseluruhan nilai komitmen produksi.
- Deposit dipisahkan dari pembayaran produksi setiap tahap.
- Sistem menghitung apakah seluruh komitmen produksi telah diselesaikan.
- Sistem memeriksa apakah seluruh kewajiban pembayaran telah dilunasi.
- Setelah seluruh syarat terpenuhi, sistem membuat tugas pengembalian Deposit.
- Target pengembalian adalah paling lambat 7 Hari Kerja sejak penyelesaian seluruh komitmen produksi.

Sistem tidak boleh otomatis mengembalikan Deposit hanya karena semua tahap produksi selesai jika masih ada tagihan yang belum lunas.

Jika terjadi pembatalan atau tidak dilanjutkannya produksi, sistem harus meminta pemeriksaan Legal dan persetujuan Direktur sebelum status Deposit ditetapkan sebagai hak Perusahaan atau diselesaikan dengan mekanisme lain.

**16\. Tahap 10: Penyerahan atau Pengiriman Produk**

**Penanggung jawab: Manager Operasional**  
**CS: koordinasi dengan klien**

Sistem menyediakan dua pilihan:

- Diambil oleh klien.
- Dikirim oleh Perusahaan.

Data penyerahan:

- PO.
- Produk.
- Batch.
- Jumlah.
- Tanggal penyerahan.
- Lokasi penyerahan.
- Penerima.
- Metode penyerahan.
- Bukti pengiriman jika ada.
- Berita Acara Serah Terima.

Sebelum penyerahan:

- QC harus lulus.
- Pelunasan harus diterima.
- Jumlah aktual harus tercatat.
- Dokumen penyerahan harus disiapkan.

Setelah produk diterima:

1. CS mengonfirmasi penerimaan dengan klien.
2. Bukti serah terima diunggah.
3. Sistem mencatat tanggal penerimaan.
4. Sistem membuat pengingat batas waktu klaim kekurangan jumlah, kerusakan kemasan, atau cacat yang terlihat.
5. Apabila ada komplain, CS membuat tiket komplain yang terhubung dengan PO dan Batch.

Batas waktu klaim yang dapat diketahui saat pemeriksaan penerimaan adalah 7 Hari Kalender sejak tanggal penerimaan yang dibuktikan dengan Berita Acara Serah Terima. Klaim cacat tersembunyi dicatat segera setelah diketahui dan harus dilengkapi bukti pendukung.

**17\. Tahap 11: Penyelesaian Proyek dan Monitoring Lanjutan**

Setelah produksi dan penyerahan selesai, proyek tidak langsung dihapus atau ditutup dari sistem.

Sistem tetap menyimpan:

- Riwayat PO.
- Riwayat Batch.
- Riwayat QC.
- Dokumen serah terima.
- Riwayat invoice dan pembayaran.
- Status Deposit.
- Status kemasan khusus.
- Status Notifikasi BPOM.
- Riwayat komplain.

Status proyek:

- Aktif.
- Produksi Berjalan.
- Menunggu Penyelesaian.
- Selesai.
- Dalam Monitoring.
- Dalam Penanganan Khusus.
- Diakhiri.

Satu proyek dapat selesai untuk satu PO tetapi tetap aktif untuk PO lainnya.

**BAGIAN V – MESIN TENGGAT WAKTU DAN PENGINGAT**

**18\. Aturan Deadline**

Fitur ini merupakan salah satu fungsi terpenting aplikasi.

Sistem harus memiliki dua jenis tenggat:

**A. Deadline Kontraktual**

Berasal dari ketentuan perjanjian atau PO yang disepakati.

**B. Deadline Internal (SLA)**

Ditetapkan oleh Perusahaan untuk memastikan pekerjaan selesai tepat waktu. SLA bukan kewajiban kontraktual kecuali kemudian disepakati secara tertulis dengan klien.

**19\. Daftar Tenggat Kontraktual yang Harus Dibangun**

| **No.** | **Aktivitas**                                     | **Dasar Penghitungan**                                                                | **Tenggat**                                     |
| ------- | ------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 1       | Produksi pertama setelah Notifikasi BPOM          | Tanggal pemberitahuan diterbitkannya Notifikasi BPOM                                  | Paling lambat 6 bulan                           |
| 2       | Penyelesaian produksi sekaligus                   | Sejak seluruh dokumen produksi, bahan awal, dan uang muka diterima lengkap            | Maksimal 30 Hari Kerja, kecuali ditentukan lain |
| 3       | Penyelesaian setiap tahap produksi parsial        | Sejak seluruh dokumen, bahan awal, dan uang muka untuk tahap terkait diterima lengkap | Maksimal 30 Hari Kerja, kecuali ditentukan lain |
| 4       | Pengembalian Deposit                              | Sejak penyelesaian seluruh komitmen produksi dan kewajiban pembayaran                 | 7 Hari Kerja                                    |
| 5       | Klaim cacat yang terlihat atau kekurangan jumlah  | Sejak tanggal penerimaan produk                                                       | 7 Hari Kalender                                 |
| 6       | Instruksi sisa kemasan khusus setelah pengakhiran | Sejak tanggal inventarisasi                                                           | 30 Hari Kalender                                |
| 7       | Pemberitahuan pengakhiran kerja sama              | Sebelum tanggal efektif pengakhiran                                                   | 180 Hari Kalender                               |
| 8       | Pemberitahuan Force Majeure                       | Sejak terjadinya Force Majeure                                                        | 14 Hari Kalender                                |
| 9       | Pengakhiran akibat Force Majeure berkepanjangan   | Sejak berlangsungnya Force Majeure secara terus-menerus                               | Lebih dari 60 Hari Kalender                     |
| 10      | Perbaikan kelalaian setelah teguran               | Sejak teguran diterima                                                                | 14 Hari Kalender                                |
| 11      | Musyawarah perselisihan                           | Sejak dimulainya musyawarah                                                           | 30 Hari Kalender                                |
| 12      | Pemberitahuan perubahan alamat                    | Sebelum perubahan alamat berlaku                                                      | 7 Hari Kalender                                 |

**Catatan:** Sistem harus menyediakan kolom sumber pasal dan dokumen yang menjadi dasar setiap deadline. Tanggal awal penghitungan harus dicatat sebagai tanggal peristiwa, bukan sekadar tanggal input data.

**20\. Perhitungan Hari Kerja dan Hari Kalender**

Sistem harus membedakan:

- Hari Kerja: Senin–Jumat, tidak termasuk hari libur resmi yang ditetapkan Pemerintah.
- Hari Kalender: seluruh hari dalam kalender.

Developer harus membuat kalender hari libur yang dapat diperbarui setiap tahun.

Untuk tenggat Hari Kerja, sistem menghitung hari berdasarkan kalender kerja tersebut.

**21\. Pengingat Otomatis**

Pengingat default yang disarankan:

| **Waktu** | **Notifikasi**              |
| --------- | --------------------------- |
| H-14      | Pengingat awal              |
| H-7       | Pengingat lanjutan          |
| H-3       | Pengingat mendekati tenggat |
| H-1       | Peringatan                  |
| Hari H    | Tenggat jatuh tempo         |
| H+1       | Terlambat                   |
| H+3       | Eskalasi                    |
| H+7       | Eskalasi lanjutan           |

Jadwal pengingat harus dapat dikonfigurasi per jenis aktivitas.

Notifikasi ditujukan kepada:

- PIC aktivitas.
- Atasan atau penanggung jawab fungsi.
- Direktur untuk aktivitas berisiko tinggi atau yang memerlukan keputusan.

**Contoh:** Jika Notifikasi BPOM diterbitkan dan pemberitahuannya diterima pada 10 Januari, sistem otomatis membuat deadline produksi pertama pada 10 Juli. Sistem juga membuat pengingat sebelum tanggal tersebut.

Jika tanggal pemberitahuan belum diinput, sistem tidak boleh membuat perhitungan deadline berdasarkan perkiraan.

**BAGIAN VI – SISTEM STATUS DAN ESKALASI**

**22\. Status Aktivitas**

Gunakan satu standar status untuk seluruh modul:

| **Status**        | **Arti**                                                  |
| ----------------- | --------------------------------------------------------- |
| Belum Dimulai     | Aktivitas belum dikerjakan                                |
| Dalam Proses      | Aktivitas sedang dikerjakan                               |
| Menunggu Klien    | Aktivitas menunggu dokumen atau persetujuan klien         |
| Menunggu Internal | Aktivitas menunggu pihak internal                         |
| Perlu Revisi      | Dokumen atau hasil pekerjaan harus diperbaiki             |
| Selesai           | Aktivitas telah diselesaikan dengan bukti yang diperlukan |
| Terlambat         | Deadline terlewati dan aktivitas belum selesai            |
| Dibatalkan        | Aktivitas tidak dilanjutkan dengan alasan yang tercatat   |

Status "Terlambat" sebaiknya dihitung otomatis oleh sistem berdasarkan deadline, bukan dipilih secara manual.

**23\. Pencatatan Penyebab Keterlambatan**

Setiap aktivitas yang tertunda atau terlambat harus memiliki penyebab.

Kategori penyebab:

- Menunggu dokumen klien.
- Menunggu persetujuan klien.
- Menunggu pembayaran klien.
- Menunggu persetujuan internal.
- Kendala bahan baku.
- Kendala produksi.
- Kendala QC.
- Kendala pengiriman.
- Kendala regulator atau pihak eksternal.
- Force Majeure.
- Lainnya.

Pengguna wajib menambahkan catatan apabila memilih "Lainnya".

Tujuannya agar Direktur dapat mengetahui apakah keterlambatan berasal dari klien, Perusahaan, atau pihak eksternal.

**BAGIAN VII – DASHBOARD DAN MENU APLIKASI**

**24\. Menu Utama**

Developer disarankan membangun menu berikut:

1. Dashboard.
2. Client Management.
3. Product Management.
4. Project & Agreement.
5. BPOM Monitoring.
6. Purchase Order.
7. Production Monitoring.
8. Quality Control.
9. Inventory & Packaging.
10. Invoice & Payment.
11. Deposit & Reconciliation.
12. Document Center.
13. Task & Deadline.
14. Complaint Management.
15. Reports.
16. User & Access Management.

**25\. Dashboard Direktur**

Informasi yang ditampilkan:

- Jumlah klien aktif.
- Jumlah produk aktif.
- Jumlah proyek berjalan.
- Jumlah PO aktif.
- Jumlah produksi berjalan.
- Jumlah pekerjaan terlambat.
- Jumlah Notifikasi BPOM yang mendekati tenggat.
- Jumlah invoice belum lunas.
- Total Deposit yang masih dikuasai.
- Jumlah komplain.
- Daftar pekerjaan yang membutuhkan keputusan Direktur.

Dashboard harus memiliki bagian khusus bernama **Critical Attention** untuk menampilkan persoalan yang membutuhkan perhatian segera.

**26\. Dashboard CS**

Informasi yang ditampilkan:

- Klien baru.
- Klien yang menunggu dokumen.
- Klien yang menunggu persetujuan sampel.
- Klien yang menunggu persetujuan PO.
- Produk yang sedang diproses BPOM.
- Jadwal produksi yang perlu diinformasikan.
- Invoice yang perlu ditindaklanjuti.
- Jadwal pengiriman atau pengambilan.
- Komplain yang belum diselesaikan.
- Daftar follow-up hari ini.

**27\. Dashboard Legal**

Informasi yang ditampilkan:

- Perjanjian yang akan berakhir.
- Perjanjian yang belum ditandatangani.
- PO yang memerlukan pemeriksaan.
- Deadline kontraktual.
- Produk yang mendekati batas 6 bulan sejak pemberitahuan BPOM.
- Pemberitahuan yang harus dikirim.
- Teguran yang sedang berjalan.
- Kewajiban yang belum dipenuhi.
- Pengakhiran kerja sama.
- Risiko wanprestasi.
- Status penyelesaian Deposit dan kemasan setelah pengakhiran.

**28\. Dashboard Manager Operasional**

Informasi yang ditampilkan:

- Produk yang siap diproduksi.
- Produk yang belum siap diproduksi.
- Jadwal produksi hari ini.
- Produksi berjalan.
- Produksi terlambat.
- Kebutuhan bahan baku.
- Kebutuhan kemasan.
- Batch yang menunggu QC.
- Batch yang tidak lulus QC.
- Produk yang siap diserahkan.
- Persediaan produk.
- Persediaan kemasan khusus.

**BAGIAN VIII – DOKUMEN DAN RIWAYAT AKTIVITAS**

**29\. Document Center**

Semua dokumen harus dapat dicari berdasarkan:

- Nama klien.
- Nama produk.
- Nomor perjanjian.
- Nomor PO.
- Nomor Batch.
- Jenis dokumen.
- Tanggal dokumen.
- Status dokumen.

Kategori dokumen minimum:

**Dokumen Klien**

- Identitas.
- NIB.
- Dokumen merek.
- Dokumen pendukung.

**Dokumen Produk**

- Product Brief.
- Catatan formula.
- Sampel.
- Persetujuan sampel.
- Desain kemasan.
- Persetujuan desain.
- Dokumen BPOM.

**Dokumen Kerja Sama**

- Perjanjian.
- Addendum.
- PO Produksi Sekaligus.
- PO Induk.
- PO Produksi Parsial.
- PO tambahan.

**Dokumen Keuangan**

- Invoice.
- Bukti transfer.
- Bukti pengembalian Deposit.
- Dokumen rekonsiliasi.

**Dokumen Operasional**

- Catatan bahan baku.
- Catatan produksi.
- Nomor Batch.
- QC.
- Retained sample.
- Berita Acara Serah Terima.
- Bukti pengiriman.

**30\. Activity Log**

Sistem harus merekam seluruh aktivitas pengguna.

Contoh:

| **Tanggal** | **Pengguna**        | **Aktivitas**            | **Catatan**          |
| ----------- | ------------------- | ------------------------ | -------------------- |
| 10 Jan      | CS                  | Mengunggah dokumen klien | NIB diterima         |
| 12 Jan      | Legal               | Verifikasi perjanjian    | Perlu revisi         |
| 15 Jan      | CS                  | Mengunggah revisi        | Dokumen diperbarui   |
| 16 Jan      | Direktur            | Persetujuan              | Disetujui            |
| 20 Jan      | Manager Operasional | Memperbarui jadwal       | Produksi dijadwalkan |

Riwayat tidak boleh dihapus oleh pengguna biasa. Jika terdapat kesalahan, sistem mencatat koreksi sebagai aktivitas baru.

**BAGIAN IX – KETENTUAN KHUSUS YANG WAJIB DIKOMODASI**

**31\. Satu Klien Memiliki Banyak Produk**

Contoh:

- PT ABC memiliki Produk A, B, dan C.
- Produk A mempunyai nomor BPOM sendiri.
- Produk B mempunyai nomor BPOM sendiri.
- Produk C mempunyai nomor BPOM sendiri.
- Masing-masing produk dapat memiliki PO dan Batch berbeda.

Sistem tidak boleh menyatukan status seluruh produk menjadi satu status klien.

**32\. Satu PO Berisi Banyak Produk**

Contoh:

- PO-001 berisi Produk A sebanyak 5.000 pcs.
- PO-001 juga berisi Produk B sebanyak 3.000 pcs.
- PO-001 juga berisi Produk C sebanyak 2.000 pcs.

Masing-masing produk harus memiliki rincian kuantitas, harga, jadwal, Batch, dan statusnya sendiri.

**33\. Produksi Parsial**

Contoh simulasi:

Komitmen produksi: 20.000 pcs.  
Nilai keseluruhan: Rp200.000.000.  
Deposit 30%: Rp60.000.000.

Rencana pelaksanaan:

- Tahap 1: 5.000 pcs.
- Tahap 2: 5.000 pcs.
- Tahap 3: 5.000 pcs.
- Tahap 4: 5.000 pcs.

Untuk setiap tahap:

- PO Produksi Parsial dibuat.
- Invoice uang muka 50% diterbitkan.
- Produksi dilaksanakan setelah prasyarat terpenuhi.
- Pelunasan 50% dilakukan sebelum penyerahan.
- Sistem mengurangi sisa komitmen produksi.

Deposit tetap tercatat terpisah dari pembayaran setiap tahap. Contoh ini hanya simulasi untuk menguji sistem, bukan angka yang harus diterapkan pada setiap klien.

**34\. Pembatalan Produksi Parsial**

Jika klien membatalkan sebagian atau seluruh komitmen:

1. CS mencatat permintaan pembatalan.
2. Sistem menghentikan pembuatan tahap baru sementara.
3. Legal memeriksa ketentuan kontrak.
4. Manager Operasional mencatat pekerjaan yang sudah berjalan, bahan baku, kemasan, dan produk yang sudah diproduksi.
5. Sistem menampilkan nilai Deposit dan kewajiban yang masih ada.
6. Direktur memberikan keputusan.
7. Sistem mencatat hasil penyelesaian dan dokumennya.

Sistem tidak boleh otomatis menetapkan Deposit sebagai hak Perusahaan tanpa pemeriksaan dan persetujuan.

**35\. Pengakhiran Kerja Sama dan Sisa Kemasan**

Jika ada pemberitahuan pengakhiran:

1. Legal mencatat tanggal pemberitahuan.
2. Sistem menghitung tanggal efektif pengakhiran berdasarkan ketentuan perjanjian.
3. CS mengoordinasikan penyelesaian dengan klien.
4. Manager Operasional menginventarisasi produk dan kemasan.
5. Sistem membuat daftar PO yang masih berjalan.
6. Sistem membuat daftar kewajiban pembayaran.
7. Sistem membuat tugas instruksi klien atas sisa kemasan.
8. Sistem mengingatkan batas 30 Hari Kalender sejak inventarisasi.
9. Penyelesaian penggunaan Notifikasi BPOM dicatat sesuai prosedur dan ketentuan yang berlaku.

**BAGIAN X – FITUR TEKNIS DAN PERSYARATAN DEVELOPER**

**36\. Fitur Wajib**

Aplikasi tahap pertama minimal harus mempunyai:

1. Login dan hak akses empat pengguna.
2. Client Management.
3. Product Management.
4. Project & Agreement Management.
5. PO Management.
6. Document Center.
7. Task Management.
8. Deadline Engine.
9. Notification & Reminder.
10. Activity Log.
11. Dashboard masing-masing pengguna.
12. Laporan dan ekspor data.

Fitur produksi, Batch, QC, persediaan, invoice, dan Deposit tetap menjadi bagian dari rancangan sistem keseluruhan. Apabila dikembangkan bertahap, struktur database dan hubungan antarmodul harus sudah disiapkan sejak awal.

**37\. Persyaratan Teknis**

Developer harus memperhatikan hal-hal berikut:

**A. Berbasis Web**

- Dapat diakses melalui browser desktop dan mobile.
- Tampilan responsif.
- Tidak memerlukan instalasi khusus untuk penggunaan dasar.

**B. Database Terintegrasi**

- Data klien, produk, PO, Batch, dan dokumen saling terhubung.
- Satu dokumen dapat dihubungkan ke beberapa data terkait apabila diperlukan.
- Tidak membuat data klien atau produk berulang untuk setiap PO.

**C. Sistem Notifikasi**

- Notifikasi di dalam aplikasi.
- Pengingat otomatis berdasarkan deadline.
- Notifikasi untuk aktivitas baru yang ditugaskan.
- Eskalasi keterlambatan.
- Pilihan integrasi email atau WhatsApp dapat dikembangkan sebagai fitur lanjutan.

**D. Keamanan**

- Login individual.
- Hak akses berdasarkan peran.
- Riwayat aktivitas.
- Pembatasan akses dokumen tertentu.
- Backup data berkala.
- Pengaturan sesi dan keamanan akun.
- Tidak mengizinkan penghapusan permanen data penting tanpa otorisasi.

**E. Pengelolaan Dokumen**

- Mendukung PDF, Word, Excel, dan gambar.
- Mendukung beberapa versi dokumen.
- Pencarian dokumen.
- Pengaturan akses dokumen.
- Riwayat unggah dan perubahan.

**F. Pengaturan Sistem**

- Kalender Hari Kerja dan Hari Libur.
- Pengaturan SLA internal.
- Template dokumen.
- Template notifikasi.
- Kategori aktivitas.
- Kategori penyebab keterlambatan.

**38\. Struktur Database yang Direkomendasikan**

Developer minimal perlu merancang tabel atau entitas berikut:

1. users
2. roles
3. clients
4. client_contacts
5. products
6. projects
7. agreements
8. agreement_clauses
9. bpom_notifications
10. purchase_orders
11. purchase_order_items
12. production_stages
13. production_batches
14. production_records
15. qc_records
16. retained_samples
17. packaging_inventory
18. raw_material_records
19. invoices
20. payments
21. deposits
22. reconciliations
23. deliveries
24. handover_records
25. complaints
26. documents
27. document_versions
28. tasks
29. task_assignments
30. deadlines
31. notifications
32. activity_logs
33. holidays
34. approval_records

Struktur final dapat disesuaikan developer, tetapi hubungan data dan fungsi bisnisnya harus tetap dipertahankan.

**BAGIAN XI – URUTAN PENGEMBANGAN**

**39\. Tahap Pengembangan**

**Tahap 1 – Fondasi Sistem**

- Login.
- Empat jenis akses.
- Data klien.
- Data produk.
- Data proyek.
- Data perjanjian.
- Document Center.
- Activity Log.

**Tahap 2 – Monitoring Komersial**

- PO Produksi Sekaligus.
- PO Induk.
- PO Produksi Parsial.
- Invoice.
- Pembayaran.
- Deposit.
- Rekonsiliasi.

**Tahap 3 – Monitoring Legal dan Deadline**

- Database kewajiban kontraktual.
- Penghitungan tenggat.
- Pengingat otomatis.
- Monitoring BPOM.
- Monitoring perjanjian.
- Teguran dan pemberitahuan.
- Eskalasi.

**Tahap 4 – Monitoring Operasional**

- Kesiapan produksi.
- Jadwal produksi.
- Bahan baku.
- Kemasan.
- Batch.
- QC.
- Retained sample.
- Persediaan.
- Penyerahan produk.

**Tahap 5 – Dashboard dan Laporan**

- Dashboard Direktur.
- Dashboard CS.
- Dashboard Legal.
- Dashboard Manager Operasional.
- Laporan kinerja.
- Laporan keterlambatan.
- Laporan keuangan dan Deposit.
- Laporan produksi dan penyelesaian proyek.

Tahapan ini merupakan urutan implementasi yang direkomendasikan. Developer dapat mengerjakan beberapa modul secara paralel sepanjang dependensi database dan alur kerja sudah ditentukan.

**BAGIAN XII – UJI COBA DAN KRITERIA PENERIMAAN**

**40\. Skenario Uji Coba Wajib**

Sebelum aplikasi dinyatakan selesai, developer harus mendemonstrasikan skenario berikut:

**Skenario 1 – Satu Klien dengan Banyak Produk**

- Membuat satu klien.
- Menambahkan tiga produk.
- Memasukkan nomor BPOM masing-masing.
- Menampilkan status masing-masing produk secara terpisah.

Hasil yang diharapkan: Sistem tidak mencampur data antarproduk.

**Skenario 2 – Produksi Sekaligus**

- Membuat PO Produksi Sekaligus.
- Menginput pembayaran uang muka 50%.
- Menyelesaikan checklist kesiapan.
- Memasukkan Batch.
- Menginput hasil QC.
- Menginput pelunasan.
- Membuat serah terima.

Hasil yang diharapkan: Produk hanya dapat ditandai siap diserahkan setelah syarat yang relevan terpenuhi.

**Skenario 3 – Produksi Parsial**

- Membuat PO Induk.
- Menginput Deposit 30%.
- Membuat empat PO Produksi Parsial.
- Menyelesaikan satu tahap produksi.
- Memperbarui sisa komitmen.
- Menyelesaikan seluruh tahap.
- Memproses pengembalian Deposit.

Hasil yang diharapkan: Deposit tidak dihitung sebagai pembayaran tahap produksi dan hanya diproses pengembaliannya setelah persyaratan terpenuhi.

**Skenario 4 – Deadline BPOM**

- Memasukkan tanggal pemberitahuan penerbitan Notifikasi BPOM.
- Sistem menghitung batas 6 bulan.
- Sistem membuat pengingat.
- Sistem menampilkan produk yang mendekati tenggat.

Hasil yang diharapkan: Deadline terhubung ke produk yang benar dan tidak dihitung dari tanggal input yang keliru.

**Skenario 5 – Keterlambatan Klien**

- PO menunggu persetujuan klien.
- Deadline terlewati.
- CS mencatat penyebab keterlambatan.
- Sistem mengirim pengingat dan eskalasi.

Hasil yang diharapkan: Direktur dapat mengetahui penyebab dan pihak yang perlu melakukan tindak lanjut.

**Skenario 6 – Keterlambatan Operasional**

- Produksi telah dimulai.
- Manager Operasional mencatat kendala.
- Sistem memperbarui status.
- Sistem memberi notifikasi kepada pihak terkait.

Hasil yang diharapkan: Keterlambatan dapat dipantau dan tidak hanya terlihat sebagai perubahan tanggal.

**Skenario 7 – Pembatalan**

- Klien meminta pembatalan.
- Legal memeriksa perjanjian.
- Manager Operasional menginput pekerjaan dan persediaan yang telah ada.
- Direktur memberikan keputusan.
- Sistem mencatat penyelesaian Deposit.

Hasil yang diharapkan: Sistem tidak menetapkan status Deposit secara otomatis tanpa proses pemeriksaan.

**Skenario 8 – Pengakhiran Kerja Sama**

- Legal memasukkan pemberitahuan pengakhiran.
- Sistem menghitung tanggal efektif.
- Manager Operasional melakukan inventarisasi.
- Sistem membuat deadline instruksi sisa kemasan.
- Sistem memantau penyelesaian PO dan pembayaran.

Hasil yang diharapkan: Seluruh kewajiban setelah pengakhiran dapat ditelusuri.

**41\. Kriteria Aplikasi Dinyatakan Siap Digunakan**

Aplikasi baru dapat dinyatakan memenuhi kebutuhan apabila:

- Keempat pengguna dapat login sesuai hak aksesnya.
- Satu klien dapat memiliki beberapa produk.
- Satu produk dapat memiliki beberapa PO.
- Satu PO dapat memiliki beberapa rincian produk.
- PO Induk dan PO Produksi Parsial saling terhubung.
- Setiap aktivitas memiliki PIC dan deadline.
- Sistem dapat menghitung Hari Kerja dan Hari Kalender.
- Pengingat dan eskalasi berjalan.
- Dokumen dapat ditautkan ke klien, produk, PO, dan Batch.
- Status pekerjaan dapat dipantau secara real time.
- Seluruh perubahan penting tercatat dalam Activity Log.
- Dashboard menampilkan data sesuai hak akses pengguna.
- Seluruh skenario uji coba di atas dapat dijalankan.

**BAGIAN XIII – HAL YANG HARUS DIKONFIRMASI SEBELUM CODING**

Hal-hal berikut perlu ditetapkan oleh Perusahaan sebelum developer mengunci konfigurasi sistem:

1. Siapa PIC teknis yang benar-benar mengerjakan pengembangan formula dan pengajuan BPOM? Dalam sistem, tugas ini sementara ditempatkan di bawah Manager Operasional atau PIC teknis yang ditunjuk.
2. Apakah penerbitan invoice dilakukan oleh CS atau ada proses administrasi keuangan yang dijalankan melalui CS?
3. Siapa yang berwenang menyetujui PO, biaya tambahan, refund, dan pengembalian Deposit?
4. Berapa SLA internal untuk pengembangan sampel, pemeriksaan dokumen, desain kemasan, dan tindak lanjut klien?
5. Apakah sistem akan mencatat persediaan bahan baku secara rinci atau hanya mencatat kesiapan bahan baku pada tahap awal?
6. Apakah komunikasi dengan klien cukup dicatat oleh CS atau perlu integrasi WhatsApp/email?
7. Apakah klien nantinya akan diberikan akun untuk melihat progres produk dan dokumennya? Untuk tahap awal, sistem dirancang sebagai aplikasi internal terlebih dahulu.

**PENUTUP**

Aplikasi ini harus dibangun sebagai satu sistem yang menghubungkan proses komersial, legal, dan operasional Perusahaan.

Fokus utamanya bukan sekadar menampilkan status pekerjaan, melainkan memastikan setiap tahapan memiliki penanggung jawab, dokumen, tenggat, bukti pelaksanaan, dan tindak lanjut.

Developer diharapkan menggunakan dokumen ini sebagai dasar:

1. Penyusunan desain database.
2. Pembuatan user flow.
3. Pembuatan wireframe setiap halaman.
4. Penentuan hak akses.
5. Pembuatan modul aplikasi.
6. Penyusunan estimasi biaya dan waktu pengerjaan.
7. Pengujian sebelum aplikasi digunakan.

**Prinsip akhir: Tidak boleh ada PO, produk, dokumen, atau kewajiban yang berjalan tanpa PIC, deadline, status, dan riwayat tindak lanjut.**

**HASIL KONFIRMASI**

**REVISI BUSINESS PROCESS & SYSTEM REQUIREMENT**

**PERUSAHAAN – Manufacturing Commercial & Operations Monitoring System**

**Versi:** 1.1 – Pembaruan keputusan bisnis dan kebutuhan sistem  
**Pengguna internal:** Direktur, Customer Service, Legal, dan Manager Operasional  
**Model aplikasi:** Internal Web Application

**BAGIAN XIII – KEPUTUSAN BISNIS DAN KONFIGURASI SISTEM**

Bagian ini merupakan pembaruan atas dokumen Business Process & System Requirement versi 1.0. Keputusan yang sudah diberikan Perusahaan menjadi dasar pengembangan. Hal yang belum diputuskan harus dibuat sebagai konfigurasi yang dapat diubah, bukan ditanam permanen dalam kode aplikasi.

**1\. Penunjukan PIC Teknis**

**Keputusan Perusahaan: PIC teknis ditunjuk sesuai kebutuhan.**

Pengembangan formula, pengurusan Notifikasi BPOM, pemeriksaan teknis, dan kegiatan khusus lainnya dapat dilaksanakan oleh PIC yang ditunjuk.

Implikasi terhadap aplikasi:

1. Sistem tidak boleh menetapkan Manager Operasional sebagai satu-satunya pelaksana seluruh pekerjaan teknis.
2. Manager Operasional dapat menunjuk PIC untuk suatu aktivitas.
3. PIC yang ditunjuk harus memiliki akun pengguna atau dapat ditambahkan sebagai pengguna pelaksana sesuai pengaturan Perusahaan.
4. Penunjukan PIC harus mencatat nama, aktivitas, tanggal penunjukan, dan pemberi tugas.
5. PIC dapat menerima tugas, memperbarui status, mengunggah dokumen, serta memberikan catatan pekerjaan.
6. Manager Operasional tetap dapat memantau pekerjaan teknis yang didelegasikan.
7. Direktur dapat melihat keseluruhan aktivitas dan melakukan pengawasan.

**Catatan desain:** Empat kategori akses utama tetap dipertahankan sebagai struktur pengawasan. Namun, sistem harus mendukung penambahan akun pelaksana atau sub-user di bawah fungsi terkait tanpa perlu mengubah struktur database.

**2\. Penerbitan Invoice oleh Finance melalui CS**

**Keputusan Perusahaan: Invoice diterbitkan oleh Finance melalui koordinasi CS.**

Alur yang harus dibangun:

1. Sistem menerima informasi bahwa suatu transaksi sudah memenuhi syarat penagihan.
2. CS membuat permintaan penerbitan invoice dengan mencantumkan klien, PO, jenis tagihan, nilai, dan dasar penagihan.
3. Permintaan diteruskan kepada Finance.
4. Finance memeriksa data dan menerbitkan invoice.
5. Nomor invoice, tanggal penerbitan, nilai, dan jatuh tempo dicatat dalam sistem.
6. Invoice disampaikan kepada klien melalui CS.
7. CS mencatat tanggal penyampaian dan komunikasi dengan klien.
8. Bukti pembayaran diteruskan atau diinput ke sistem.
9. Finance melakukan verifikasi pembayaran.
10. Status invoice diperbarui berdasarkan hasil verifikasi Finance.

Hak akses:

- CS: membuat permintaan invoice, melihat status, menyampaikan invoice, dan melakukan follow-up.
- Finance: memeriksa, menerbitkan, mengubah status pembayaran, dan melakukan verifikasi keuangan.
- Manager Operasional: memberikan konfirmasi data produksi atau dasar tagihan operasional.
- Direktur: melakukan pengawasan dan persetujuan sesuai kewenangan.
- Legal: melihat informasi yang diperlukan untuk pemantauan kewajiban kontraktual.

**Penting:** Finance merupakan fungsi pelaksana keuangan, bukan kategori akses pengawasan kelima yang menggantikan empat peran utama. Developer harus menyediakan akun atau sub-user Finance dengan hak akses terbatas pada modul keuangan.

**3\. Persetujuan PO, Biaya Tambahan, Refund, dan Deposit**

**Keputusan Perusahaan: Persetujuan dilakukan oleh Manager Operasional dan/atau Direktur.**

Sistem harus mendukung alur persetujuan berdasarkan jenis transaksi dan kewenangan.

Rancangan awal:

| **Jenis aktivitas**                | **Pemeriksa/rekomendasi**                                          | **Persetujuan**                       |
| ---------------------------------- | ------------------------------------------------------------------ | ------------------------------------- |
| PO Produksi                        | CS dan Manager Operasional                                         | Manager Operasional dan/atau Direktur |
| PO Produksi Parsial                | CS dan Manager Operasional                                         | Manager Operasional dan/atau Direktur |
| Biaya tambahan produksi            | Manager Operasional                                                | Manager Operasional dan/atau Direktur |
| Kelebihan produksi yang ditagihkan | Manager Operasional dan CS                                         | Manager Operasional dan/atau Direktur |
| Rekonsiliasi produksi              | Manager Operasional                                                | Manager Operasional dan/atau Direktur |
| Refund atau pengembalian dana      | Finance dan Legal sesuai dasar transaksi                           | Manager Operasional dan/atau Direktur |
| Pengembalian Deposit               | Finance, Legal, dan Manager Operasional sesuai aspek masing-masing | Manager Operasional dan/atau Direktur |

Developer harus membuat fitur **Approval Workflow** yang dapat diatur.

Fitur ini minimal memiliki:

- Jenis transaksi.
- Nilai transaksi.
- Pengusul.
- Pemeriksa.
- Pemberi persetujuan.
- Tanggal permintaan.
- Tanggal persetujuan.
- Status.
- Catatan.
- Dokumen pendukung.
- Riwayat keputusan.

Pilihan status:

- Draft.
- Diajukan.
- Menunggu Pemeriksaan.
- Menunggu Persetujuan.
- Disetujui.
- Ditolak.
- Perlu Revisi.
- Dibatalkan.

**Ketentuan penting:** Frasa "dan/atau" harus diterjemahkan menjadi aturan persetujuan yang dapat dikonfigurasi. Developer tidak boleh menganggap semua transaksi cukup disetujui satu pihak atau selalu membutuhkan dua persetujuan. Perusahaan perlu menetapkan batas kewenangan dan matriks approval sebelum sistem digunakan.

**4\. SLA Internal**

**Keputusan Perusahaan: Angka SLA internal belum ditetapkan.**

Developer harus membuat menu pengaturan SLA yang memungkinkan Perusahaan mengisi dan mengubah target waktu tanpa mengubah kode program.

Jenis SLA yang harus tersedia:

| **Aktivitas**                    | **Dasar penghitungan yang disarankan**              | **Pengaturan** |
| -------------------------------- | --------------------------------------------------- | -------------- |
| Pemeriksaan dokumen klien        | Sejak dokumen diterima lengkap                      | Dapat diatur   |
| Pengembangan formula             | Sejak brief produk dinyatakan lengkap               | Dapat diatur   |
| Pembuatan sampel                 | Sejak formula atau brief disetujui untuk dikerjakan | Dapat diatur   |
| Pengiriman sampel                | Sejak sampel dinyatakan siap                        | Dapat diatur   |
| Tindak lanjut persetujuan sampel | Sejak sampel diterima klien                         | Dapat diatur   |
| Revisi sampel                    | Sejak instruksi revisi diterima lengkap             | Dapat diatur   |
| Pembuatan desain kemasan         | Sejak spesifikasi desain lengkap                    | Dapat diatur   |
| Pemeriksaan desain               | Sejak desain diterima untuk diperiksa               | Dapat diatur   |
| Pengadaan bahan baku             | Sejak permintaan pembelian disetujui                | Dapat diatur   |
| Pengadaan kemasan                | Sejak spesifikasi dan desain disetujui              | Dapat diatur   |
| Tindak lanjut klien              | Sejak komunikasi atau permintaan dikirim            | Dapat diatur   |
| Pemeriksaan invoice              | Sejak permintaan penerbitan diterima Finance        | Dapat diatur   |

Pengaturan SLA harus memiliki:

- Nama aktivitas.
- Unit waktu (Hari Kerja atau Hari Kalender).
- Jumlah hari.
- PIC atau fungsi yang bertanggung jawab.
- Pengingat.
- Tingkat eskalasi.
- Status aktif/nonaktif.

SLA internal harus dibedakan dari deadline kontraktual. Pengubahan SLA internal tidak boleh mengubah tenggat yang berasal dari perjanjian.

**5\. Persediaan Bahan Baku dan Kemasan Secara Rinci**

**Keputusan Perusahaan: Sistem diharapkan mencatat persediaan secara rinci.**

Oleh karena itu, modul Inventory Management harus menjadi bagian dari rancangan inti aplikasi, bukan sekadar fitur tambahan.

**A. Master Bahan Baku**

Data yang harus dicatat:

- Kode bahan baku.
- Nama bahan baku.
- Kategori.
- Spesifikasi.
- Satuan.
- Supplier.
- Nomor Batch/Lot dari supplier.
- Tanggal penerimaan.
- Tanggal kedaluwarsa jika ada.
- Lokasi penyimpanan.
- Stok tersedia.
- Stok yang sudah dialokasikan.
- Stok yang dapat digunakan.
- Status kualitas bahan.

**B. Master Kemasan**

Data yang harus dicatat:

- Kode kemasan.
- Nama kemasan.
- Jenis kemasan.
- Spesifikasi.
- Ukuran.
- Supplier.
- Status kemasan umum atau khusus klien.
- Klien dan produk terkait jika khusus.
- Jumlah stok.
- Lokasi penyimpanan.
- Nomor Batch/Lot jika relevan.
- Status kualitas.

**C. Transaksi Persediaan**

Sistem harus mencatat:

1. Barang masuk.
2. Barang keluar.
3. Pemakaian bahan baku.
4. Pemakaian kemasan.
5. Pengembalian bahan atau kemasan.
6. Penyesuaian stok.
7. Barang rusak.
8. Barang kedaluwarsa.
9. Pemindahan lokasi.
10. Stock opname.

Setiap transaksi harus memiliki:

- Tanggal.
- Jenis transaksi.
- Barang.
- Jumlah.
- Satuan.
- Referensi PO atau Batch.
- PIC.
- Bukti transaksi.
- Catatan.

**D. Hubungan Persediaan dengan Produksi**

Sebelum produksi dimulai, sistem harus membandingkan kebutuhan bahan baku dan kemasan dengan stok yang tersedia.

Contoh:

| **Bahan/Kemasan** | **Kebutuhan** | **Stok tersedia** | **Kekurangan** |
| ----------------- | ------------- | ----------------- | -------------- |
| Bahan A           | 100 kg        | 120 kg            | 0 kg           |
| Bahan B           | 50 kg         | 30 kg             | 20 kg          |
| Botol             | 5.000 pcs     | 5.000 pcs         | 0 pcs          |
| Label             | 5.000 pcs     | 4.000 pcs         | 1.000 pcs      |

Sistem menampilkan:

- Tersedia.
- Tidak cukup.
- Perlu pembelian.
- Menunggu penerimaan.
- Siap digunakan.

Stok harus dibedakan menjadi:

- Stok fisik.
- Stok yang dialokasikan untuk PO.
- Stok tersedia untuk penggunaan lain.

Pengurangan stok harus tercatat melalui transaksi, bukan hanya perubahan angka manual.

**E. Peringatan Persediaan**

Sistem harus dapat memberikan peringatan:

- Stok di bawah batas minimum.
- Stok tidak cukup untuk rencana produksi.
- Bahan baku mendekati kedaluwarsa.
- Bahan baku kedaluwarsa.
- Kemasan khusus klien yang belum digunakan.
- Selisih hasil stock opname.

Developer harus menyediakan fitur minimum stock dan pengaturan notifikasi.

**6\. Integrasi WhatsApp dan Email**

**Keputusan Perusahaan: Komunikasi dengan klien perlu terintegrasi dengan WhatsApp dan email.**

Integrasi harus mendukung proses komunikasi CS dengan klien, sekaligus menyimpan riwayat komunikasi pada data klien atau proyek terkait.

**A. WhatsApp**

Kebutuhan:

- Menghubungkan nomor WhatsApp bisnis Perusahaan melalui penyedia integrasi resmi.
- Mengirim pesan kepada klien dari sistem.
- Menerima pesan masuk jika didukung oleh integrasi.
- Menyimpan riwayat pesan.
- Menghubungkan percakapan dengan klien dan proyek.
- Menyediakan template pesan.
- Mencatat pengingat dokumen, persetujuan sampel, jadwal produksi, invoice, dan pengiriman.
- Menyimpan status pengiriman pesan jika tersedia dari penyedia layanan.

**B. Email**

Kebutuhan:

- Menghubungkan email bisnis Perusahaan.
- Mengirim email dari sistem.
- Mencatat email keluar dan masuk jika didukung.
- Menyimpan subjek, tanggal, pengirim, penerima, dan lampiran.
- Menghubungkan email dengan klien, produk, PO, atau proyek.
- Menyediakan template email.

**C. Communication Log**

Setiap komunikasi harus dapat dicatat dengan informasi:

- Klien.
- Kontak.
- Kanal komunikasi.
- Tanggal dan waktu.
- Pengguna yang berkomunikasi.
- Isi atau ringkasan komunikasi.
- Lampiran.
- Terkait aktivitas apa.
- Tindak lanjut.
- Deadline tindak lanjut.

**D. Aturan Penggunaan**

1. CS menjadi pengguna utama fitur komunikasi klien.
2. Legal dapat mengakses komunikasi yang berkaitan dengan kewajiban atau persoalan hukum.
3. Manager Operasional dapat melihat komunikasi yang berkaitan dengan kebutuhan operasional.
4. Direktur dapat melihat ringkasan komunikasi dan eskalasi.
5. Komunikasi penting harus dapat diubah menjadi tugas atau follow-up.
6. Sistem harus tetap menyediakan input manual apabila integrasi gagal atau tidak mendukung suatu jenis pesan.

**Catatan teknis:** Integrasi WhatsApp harus menggunakan layanan resmi yang sesuai dengan ketentuan WhatsApp Business Platform atau penyedia resmi. Developer harus menjelaskan biaya layanan, biaya pesan, keterbatasan API, dan kebutuhan persetujuan template pesan sebelum menentukan teknologi.

**7\. Akses Klien**

**Keputusan Perusahaan: Klien tidak diberikan akun aplikasi.**

Implikasi:

- Tidak ada Client Portal pada tahap awal.
- Klien tidak dapat login.
- Seluruh aktivitas dilakukan oleh pengguna internal.
- Dokumen dan progres klien dikelola melalui CS.
- Informasi disampaikan melalui WhatsApp atau email.
- Tidak diperlukan fitur registrasi klien, pengaturan password klien, atau dashboard eksternal.

Arsitektur sistem tetap boleh dikembangkan agar memungkinkan penambahan Client Portal pada masa mendatang, tetapi fitur tersebut tidak masuk ruang lingkup pengembangan tahap awal.

**BAGIAN XIV – PEMBARUAN STRUKTUR PENGGUNA DAN MODUL**

**8\. Struktur Pengguna**

| **Peran**           | **Fungsi utama**                             | **Akses**                                                    |
| ------------------- | -------------------------------------------- | ------------------------------------------------------------ |
| Direktur            | Pengawasan dan persetujuan                   | Seluruh modul dan laporan                                    |
| Customer Service    | Hubungan klien dan administrasi proyek       | Klien, produk, proyek, PO, komunikasi, dokumen, follow-up    |
| Legal               | Kontrak dan kewajiban hukum                  | Perjanjian, deadline legal, dokumen legal, risiko            |
| Manager Operasional | Pelaksanaan dan pengawasan operasional       | Produksi, BPOM teknis, persediaan, QC, pengiriman            |
| PIC Teknis          | Pelaksanaan tugas teknis yang ditunjuk       | Tugas teknis yang diberikan                                  |
| Finance             | Penerbitan invoice dan verifikasi pembayaran | Invoice, pembayaran, rekonsiliasi, Deposit sesuai kewenangan |

PIC Teknis dan Finance merupakan akun pelaksana dengan akses terbatas. Keduanya tidak mengubah empat fungsi utama pengawasan.

**9\. Modul Aplikasi yang Diperbarui**

Menu aplikasi:

1. Dashboard.
2. Client Management.
3. Product Management.
4. Project & Agreement.
5. BPOM Monitoring.
6. Purchase Order.
7. Approval Workflow.
8. Production Monitoring.
9. Raw Material Inventory.
10. Packaging Inventory.
11. Quality Control.
12. Invoice & Payment.
13. Deposit & Reconciliation.
14. Delivery & Handover.
15. Document Center.
16. Task & Deadline.
17. WhatsApp & Email Communication.
18. Complaint Management.
19. Reports.
20. User & Access Management.
21. System Configuration.

**10\. Pembaruan Struktur Database**

Developer harus memperhitungkan entitas tambahan berikut:

- suppliers
- raw_materials
- packaging_items
- inventory_locations
- inventory_batches
- inventory_transactions
- stock_allocations
- stock_opname
- purchase_requests
- approval_workflows
- approval_records
- finance_transactions
- communication_channels
- communication_logs
- communication_attachments
- email_accounts
- whatsapp_integrations
- sla_configurations
- system_settings

Struktur ini harus terhubung dengan client, product, PO, production batch, dan dokumen terkait.

**BAGIAN XV – KEPUTUSAN YANG MASIH HARUS DITETAPKAN**

Sebelum developer menyelesaikan desain dan memulai coding, Perusahaan masih perlu menentukan hal berikut:

1. **Matriks persetujuan:** batas nilai dan jenis transaksi yang cukup disetujui Manager Operasional, serta transaksi yang harus disetujui Direktur. Termasuk apakah beberapa transaksi membutuhkan persetujuan keduanya.
2. **SLA internal:** jumlah hari untuk pemeriksaan dokumen, pengembangan formula, sampel, desain kemasan, dan follow-up klien.
3. **Finance:** siapa pengguna atau PIC Finance yang akan diberikan akun, serta apakah Finance dapat menerbitkan invoice tanpa persetujuan Direktur untuk transaksi rutin.
4. **Persediaan:** satuan, metode pencatatan stok, lokasi gudang, batas minimum stok, dan mekanisme stock opname.
5. **Integrasi WhatsApp dan email:** nomor WhatsApp bisnis, alamat email bisnis, penyedia layanan, dan kebijakan penyimpanan komunikasi.
6. **PIC teknis:** mekanisme penunjukan, penggantian, dan penutupan tugas PIC teknis.
7. **Pengadaan:** apakah pembelian bahan baku dan kemasan juga akan dikelola penuh melalui aplikasi, termasuk permintaan pembelian, persetujuan, PO supplier, dan penerimaan barang.

**PENUTUP**

Pembaruan ini menjadi dasar pengembangan sistem Perusahaan dengan pendekatan **internal integrated management system**.

Sistem harus mampu menghubungkan:

- Hubungan klien dan aktivitas komersial.
- Pengelolaan produk dan Notifikasi BPOM.
- Perjanjian dan kewajiban hukum.
- PO dan persetujuan.
- Produksi dan pengendalian mutu.
- Persediaan bahan baku dan kemasan.
- Invoice, pembayaran, dan Deposit.
- Komunikasi dan tindak lanjut.
- Deadline, notifikasi, dan eskalasi.

Seluruh modul harus menggunakan satu sumber data yang saling terhubung sehingga perubahan pada satu aktivitas dapat tercermin pada dashboard dan modul terkait.

**Prinsip pengembangan:** Bangun struktur data, hubungan antarproses, hak akses, dan mesin deadline secara benar sejak awal. Tampilan aplikasi dapat disempurnakan kemudian, tetapi fondasi proses bisnis tidak boleh dibangun berdasarkan asumsi yang belum disepakati.