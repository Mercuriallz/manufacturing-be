// Harus di-import paling awal di main.ts / worker.ts, sebelum modul lain memakai Date.
// Semua perhitungan tanggal berjalan di Asia/Jakarta (aturan emas #9).
process.env.TZ = process.env.APP_TIMEZONE || 'Asia/Jakarta';
