# Usulan Skema Barcode untuk Pengecekan Stok

Status: **usulan, belum dikerjakan**. Sumber: notes meeting 12 Desember 2026, poin 4 ("Skema barcode untuk pengecekan stok di kemasan atau bahan baku real time"). Menunggu jawaban gudang/klien atas pertanyaan terbuka di bagian akhir.

## Prinsip

- Saldo stok hanya berubah lewat `inventory_transactions` (aturan emas 7, BR-17). "Real time" berarti **scan langsung membuat transaksi**, bukan mengedit saldo.
- Aturan bisnis tetap di backend. Lot berstatus karantina tidak boleh dipakai, apa pun cara input-nya (scan atau manual).
- Tidak ada logika baru di UI; layar scan hanya memanggil API.

## Rancangan

1. **Label per lot** (`inventory_batches`).
   - Isi kode: token pendek unik per lot (bukan ID database mentah).
   - Format: QR untuk kamera HP, Code128 untuk scanner laser.
   - Label dicetak dari PDF lewat Gotenberg (sudah ada di stack).
2. **Label lokasi** (opsional). Scan lokasi lalu scan lot menghasilkan perpindahan stok antar lokasi.
3. **Tiga aksi dari hasil scan**
   - **Cek**: tampil bahan/kemasan, saldo, status mutu (karantina/lulus), lokasi, alokasi ke PO.
   - **Keluar/pakai**: scan, isi qty, lalu transaksi `issue`.
   - **Hitung stok (opname)**: scan lot, isi qty fisik, masuk draft stock opname yang tetap butuh approval (selisih menjadi transaksi `opname` hanya setelah disetujui).
4. **Perangkat**
   - Kamera HP lewat browser (tanpa aplikasi).
   - Scanner USB/Bluetooth: bertindak seperti keyboard, cukup satu kolom input yang fokus.

## Perubahan teknis yang dibutuhkan

| Area | Perubahan |
| --- | --- |
| Database | Kolom `scan_token` (unik) pada `inventory_batches`; bila label per kardus, tabel unit baru. Bila ada label lokasi, `scan_token` pada lokasi. |
| API | `GET /inventory/lots/by-code/:code`; kunci idempotensi pada `POST /inventory/transactions` agar scan ganda tidak memotong stok dua kali; endpoint cetak label (PDF). |
| FE | Layar scan di `/persediaan` (kamera via `BarcodeDetector` atau pustaka ZXing, plus input keyboard untuk scanner), tombol cetak label di detail lot. |
| Izin | Modul persediaan yang sudah ada; aksi scan mengikuti hak `create` transaksi. Peran dan cakupan diatur di Hak Akses Modul. |
| Tes | Negatif: scan lot karantina untuk `issue` ditolak; scan ganda dengan kunci yang sama tidak menggandakan transaksi; qty melebihi saldo ditolak; pengguna tanpa izin ditolak. |

## Tahapan dan perkiraan

1. Label per lot + cek saldo + aksi keluar: sekitar 1 sampai 1,5 minggu.
2. Opname dengan scan: tambahan setelah tahap 1.
3. Label lokasi + perpindahan: opsional.
4. Mode offline (bila diperlukan): pekerjaan terpisah dan cukup besar.

## Pertanyaan terbuka untuk gudang/klien

- Satu label per lot, atau per kardus/pallet? Per kardus butuh tabel unit baru.
- Apakah pemasok sudah memberi barcode (GS1/EAN) yang ingin dipakai, atau kita cetak sendiri?
- Perangkat apa yang ada di gudang: HP, scanner, atau belum ada? Apakah sinyal gudang stabil? Bila tidak, perlu mode offline.
- Yang discan hanya penerimaan dan pemakaian, atau juga perpindahan lokasi?
- Pemakaian parsial: sisa lot dicatat dari qty yang diinput, bukan dihitung otomatis. Apakah itu cukup?

## Asumsi sementara (bila belum ada jawaban)

Label per lot, dicetak sendiri, kamera HP atau scanner USB, tanpa offline, aksi cek + keluar + opname.
