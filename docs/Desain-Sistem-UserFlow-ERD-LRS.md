# Desain Sistem: User Flow, ERD, LRS & Diagram

Manufacturing Commercial & Operations Monitoring System · 10 Des 2026

## Pengantar

Dokumen ini menerjemahkan BRD v1.0 dan revisi v1.1 menjadi rancangan teknis: peran, peta modul, alur bisnis, user flow per peran, ERD, LRS, state diagram, dan sequence diagram. Developer dapat memakainya sebagai dasar desain database, wireframe, dan estimasi.

Prinsip yang dipegang di seluruh rancangan:

- **Satu sumber data.** Klien, produk, PO, Batch, dan dokumen saling terhubung lewat foreign key, tidak diduplikasi per PO.
- **Aktivitas sebagai inti.** Setiap pekerjaan adalah record `tasks` yang punya PIC, deadline, status, bukti, dan tindak lanjut. Status "Selesai" ditolak jika bukti wajib belum ada.
- **Deadline dihitung dari tanggal peristiwa.** Deadline Engine tidak pernah menghitung dari tanggal input atau dari perkiraan.
- **Aturan bisnis sebagai konfigurasi.** Matriks approval, SLA, checklist kesiapan, jadwal pengingat, dan kalender libur disimpan di tabel konfigurasi, bukan ditanam di kode.
- **Riwayat tidak dihapus.** Koreksi dicatat sebagai aktivitas baru di `activity_logs`. Data penting memakai soft delete dengan otorisasi.

Konvensi diagram: nama tabel memakai snake\_case bahasa Inggris sesuai daftar entitas di BRD. Label status dan peran memakai istilah BRD dalam bahasa Indonesia.

## Peran dan matriks hak akses

Sistem memakai enam peran. Empat adalah peran pengawasan dari BRD v1.0, dan dua adalah akun pelaksana dari v1.1. Matriks di bawah menggabungkan keduanya dan menggantikan matriks Bagian 5 BRD.

| Peran | Jenis | Fungsi utama | Dashboard |
| --- | --- | --- | --- |
| Direktur | Pengawasan | Pengawasan, keputusan, persetujuan, admin sistem | Seluruh perusahaan + Critical Attention |
| Customer Service (CS) | Pengawasan | Hubungan klien, administrasi proyek, komunikasi | Klien, follow-up, invoice, pengiriman |
| Legal | Pengawasan | Kontrak, kewajiban, teguran, risiko | Perjanjian, deadline kontraktual, risiko |
| Manager Operasional | Pengawasan | Produksi, persediaan, QC, penyerahan, delegasi teknis | Kesiapan produksi, Batch, stok |
| PIC Teknis | Pelaksana | Formula, sampel, BPOM, tugas teknis yang ditunjuk | Tugas saya |
| Finance | Pelaksana | Penerbitan invoice, verifikasi pembayaran | Antrean invoice, verifikasi pembayaran |

Keterangan: **K** = Kelola, **L** = Lihat, **L\*** = Lihat terbatas (data terkait tugasnya), **S** = Setujui (sesuai matriks approval), **V** = Verifikasi/periksa, **U** = Usulkan/ajukan, **—** = tanpa akses. **K, S, dan V sudah mencakup Lihat** pada modul yang sama (yang menyetujui atau memeriksa harus bisa melihat recordnya); **U** mencakup Lihat usulan milik sendiri.

| Modul | Direktur | CS | Legal | Mgr Operasional | PIC Teknis | Finance |
| --- | --- | --- | --- | --- | --- | --- |
| Dashboard | K (semua) | L\* | L\* | L\* | L\* | L\* |
| Client Management | L | K | L (rujukan) | L (rujukan) | — | — |
| Product Management | L | K | L (rujukan) | K (teknis) | K\* (teknis) | — |
| Project & Agreement | S | L\* | K | L (rujukan) | — | — |
| BPOM Monitoring | L | K (koordinasi) | V (kewajiban) | K (teknis) | K\* | — |
| Purchase Order | S | K (administratif) | V | V + S | — | — |
| Approval Workflow | S | U | V | U + V + S | U | V |
| Production & Batch | L | — | — | K | K\* | — |
| Raw Material / Packaging Inventory | L | — | — | K | — | — |
| Quality Control | L | — | — | K | K\* | — |
| Invoice & Payment | L + S | U + follow-up | — | V (dasar tagihan) | — | K |
| Deposit & Reconciliation | S | K (koordinasi) | V (ketentuan) | V (data produksi) + S | — | K (keuangan) |
| Delivery & Handover | L | K (koordinasi) | — | K | — | — |
| Document Center | L | K (dok. klien) | K (dok. legal) | K (dok. operasional) | K\* | K (dok. keuangan) |
| Task & Deadline | K | K\* | K\* | K + delegasi | K\* | K\* |
| WhatsApp & Email | L (ringkasan) | K | L\* (legal) | L\* (operasional) | — | — |
| Complaint Management | L | K | — | K (investigasi Batch) | — | — |
| Surat teguran / pengakhiran | S | Koordinasi | K | — (memberi informasi lewat Komunikasi) | — | — |
| Reports | Semua | Terkait klien | Legal | Operasional | — | Keuangan |
| User & Access, System Configuration | K | — | — | K\* (tunjuk PIC Teknis) | — | — |

**Pembaruan matriks (menggantikan versi awal):** peran selain Direktur tidak diberi modul yang hanya bisa dilihat tanpa aksi apa pun. "Rujukan" = Lihat yang dipertahankan karena alur kerja butuh (Legal: klien dan produk untuk proyek/perjanjian; Ops: klien dan proyek untuk menunjuk PIC Teknis). Ini menyimpang dari BRD §5.

Aturan pemisahan tugas: dalam satu permintaan approval, pengguna yang menjadi pengusul atau pemeriksa tidak boleh menjadi pemberi persetujuan. Aturan ini penting karena Manager Operasional bisa menjadi pemeriksa sekaligus approver pada beberapa jenis transaksi.

## Peta modul sistem

Ke-21 modul dikelompokkan menjadi empat domain bisnis yang berdiri di atas satu lapisan inti bersama. Lapisan inti terdiri dari Task & Deadline, Approval, Document Center, Activity Log, Notifikasi, dan Konfigurasi. Semua domain menulis ke lapisan inti, dan dashboard membaca dari sana.

```mermaid
flowchart TB
  subgraph UI["Lapisan tampilan"]
    D1["Dashboard Direktur"]:::ui
    D2["Dashboard CS"]:::ui
    D3["Dashboard Legal"]:::ui
    D4["Dashboard Mgr Operasional"]:::ui
    D5["Tugas Saya: PIC Teknis / Finance"]:::ui
    RP["Reports & Export"]:::ui
  end

  subgraph KOM["Domain Komersial (CS)"]
    CL["Client Management"]
    PR["Product Management"]
    PO["Purchase Order"]
    CM["WhatsApp & Email"]
    CP["Complaint Management"]
  end

  subgraph LEG["Domain Legal"]
    PA["Project & Agreement"]
    BP["BPOM Monitoring"]
    NT["Teguran / Pengakhiran"]
  end

  subgraph OPS["Domain Operasional"]
    PM["Production Monitoring"]
    QC["Quality Control"]
    RM["Raw Material Inventory"]
    PK["Packaging Inventory"]
    DL["Delivery & Handover"]
  end

  subgraph FIN["Domain Keuangan (Finance)"]
    IV["Invoice & Payment"]
    DP["Deposit & Reconciliation"]
  end

  subgraph CORE["Lapisan inti bersama"]
    TK["Task & Deadline"]:::core
    DE["Deadline Engine + Kalender Libur"]:::core
    AP["Approval Workflow"]:::core
    DC["Document Center"]:::core
    NF["Notification & Reminder"]:::core
    AL["Activity Log"]:::core
    CF["System Configuration: SLA, checklist, template"]:::core
    UA["User & Access"]:::core
  end

  KOM --> CORE
  LEG --> CORE
  OPS --> CORE
  FIN --> CORE
  CORE --> UI

  CL --> PR --> BP
  PR --> PO
  PA --> PO
  PO --> PM --> QC --> DL
  RM --> PM
  PK --> PM
  PO --> IV
  IV --> DP
  DL --> CP
  CM -. log komunikasi .-> CL

  classDef core fill:#eef3ff,stroke:#4a6cd4
  classDef ui fill:#f4f4f4,stroke:#888
```

Panah antar modul menunjukkan arah data mengalir, misalnya PO menjadi dasar produksi dan invoice. Setiap modul domain membuat `tasks`, `deadlines`, `documents`, dan `activity_logs` dengan referensi polimorfik ke record asalnya.

## Alur bisnis end-to-end

Satu proyek melewati 11 tahap BRD. Jalurnya bercabang setelah Notifikasi BPOM terbit, menjadi Produksi Sekaligus atau Produksi Parsial. Setiap kotak bertanda peran pelaksananya. Setiap belah ketupat adalah gerbang sistem yang menolak lanjut sebelum syaratnya terpenuhi.

```mermaid
flowchart TD
  A["CS: Terima permintaan, buat Client + Product + Project"] --> B{"Dokumen awal lengkap?"}
  B -- Belum --> B1["CS: Status Menunggu Dokumen Klien"] --> B
  B -- Ya --> C["PIC Teknis: Pengembangan formula dan sampel"]
  C --> C1["CS: Kirim sampel, catat tanggapan klien"]
  C1 --> C2{"Sampel disetujui?"}
  C2 -- Revisi --> C
  C2 -- Ya --> C3["CS: Unggah BA Persetujuan Sampel"]
  C3 --> K["Mgr Ops: Desain dan pengadaan kemasan"]
  K --> K1{"Desain + biaya kemasan khusus disetujui?"}
  K1 -- Belum --> K
  K1 -- Ya --> E["PIC Teknis: Pengajuan Notifikasi BPOM"]
  C3 --> E
  E --> E1{"Status BPOM"}
  E1 -- Perlu Perbaikan --> E
  E1 -- Diterbitkan --> E2["Catat tgl pemberitahuan + tgl terbit"]
  E2 --> DL1(["Deadline Engine: produksi pertama paling lambat 6 bulan"])
  E2 --> M{"CS: Mekanisme produksi?"}

  M -- Sekaligus --> S1["CS: Buat PO Produksi Sekaligus"]
  S1 --> S2["Legal + Mgr Ops: Verifikasi PO"]
  S2 --> S3["Approval PO + tanda tangan klien"]
  S3 --> S4["Finance: Invoice uang muka 50%"]
  S4 --> R

  M -- Parsial --> P1["CS: Buat PO Induk, komitmen total"]
  P1 --> P2["Approval PO Induk + tanda tangan klien"]
  P2 --> P3["Finance: Invoice Deposit 30%"]
  P3 --> P4["CS: Buat PO Produksi Parsial tahap N"]
  P4 --> P5["Finance: Invoice uang muka 50% tahap N"]
  P5 --> R

  R{"Mgr Ops: Checklist kesiapan produksi terpenuhi?"}
  R -- Belum --> R0["Status Belum Siap Produksi + alasan"] --> R
  R -- Ya --> R1["Siap Produksi: mulai hitung 30 Hari Kerja"]
  R1 --> X["Mgr Ops: Produksi per Batch"]
  X --> Q{"QC lulus?"}
  Q -- Tidak --> Q1["Pemeriksaan ulang / penyimpangan"] --> Q
  Q -- Ya --> T{"Qty aktual vs PO, toleransi ±10%"}
  T -- Selisih --> T1["Rekonsiliasi + approval"] --> L
  T -- Sesuai --> L["Finance: Invoice pelunasan 50%"]
  L --> L1{"Pelunasan terverifikasi?"}
  L1 -- Belum --> L
  L1 -- Ya --> H["Mgr Ops: Penyerahan + BA Serah Terima"]
  H --> H1(["Deadline Engine: batas klaim 7 Hari Kalender"])
  H --> Z{"Parsial dan masih ada sisa komitmen?"}
  Z -- Ya --> P4
  Z -- Tidak, Parsial selesai --> DP{"Semua tagihan lunas?"}
  DP -- Ya --> DP1["Approval pengembalian Deposit, 7 Hari Kerja"]
  DP -- Belum --> L
  Z -- Tidak, Sekaligus --> END(["Proyek: Dalam Monitoring"])
  DP1 --> END
```

Dua jalur pengecualian berjalan di luar alur utama:

- **Pembatalan (BRD 34).** Pembuatan tahap baru dibekukan, lalu Legal memeriksa kontrak. Mgr Ops menginventarisasi pekerjaan dan stok, kemudian Direktur memutuskan status Deposit. Deposit tidak pernah ditetapkan otomatis.
- **Pengakhiran kerja sama (BRD 35).** Legal mencatat tanggal pemberitahuan dan sistem menghitung tanggal efektif (180 Hari Kalender). Mgr Ops menginventarisasi, lalu sistem membuat deadline instruksi sisa kemasan 30 Hari Kalender sejak inventarisasi.

## User flow per peran

Semua peran masuk lewat login individual, lalu diarahkan ke dashboard perannya. Dari dashboard, setiap kartu atau baris membuka record terkait. Setiap aksi tulis tercatat di Activity Log.

### Direktur

Direktur bekerja dari antrean pengecualian: Critical Attention dan Approval Inbox. Ia jarang menginput data harian.

```mermaid
flowchart LR
  L["Login"] --> D["Dashboard Direktur"]
  D --> CA["Critical Attention"]
  D --> AI["Approval Inbox"]
  D --> KPI["Ringkasan: klien, PO, produksi, invoice, Deposit"]
  D --> RP["Reports"]
  D --> ADM["User & Access / Konfigurasi"]

  CA --> CA1["Buka item terlambat / berisiko"]
  CA1 --> CA2["Lihat penyebab keterlambatan + PIC"]
  CA2 --> CA3{"Tindakan"}
  CA3 --> CA4["Beri instruksi / catatan ke PIC"]
  CA3 --> CA5["Ganti PIC"]

  AI --> A1["Buka permintaan: PO, biaya tambahan, refund, Deposit, teguran"]
  A1 --> A2["Review nilai, dokumen, catatan pemeriksa"]
  A2 --> A3{"Keputusan"}
  A3 -- Setujui --> A4["Status Disetujui, alur lanjut"]
  A3 -- Tolak --> A5["Status Ditolak + alasan"]
  A3 -- Revisi --> A6["Kembali ke pengusul"]

  ADM --> AD1["Kelola user, peran, matriks approval, SLA, kalender libur"]
  RP --> RP1["Filter, lalu ekspor Excel/PDF"]
```

### Customer Service

CS menjadi pintu masuk data klien dan penggerak follow-up. Daftar follow-up hari ini adalah layar kerja utamanya.

```mermaid
flowchart LR
  L["Login"] --> D["Dashboard CS"]
  D --> F["Follow-up hari ini"]
  D --> N["+ Lead baru"]
  D --> W["Menunggu klien: dokumen, sampel, PO"]
  D --> INV["Invoice perlu ditindaklanjuti"]
  D --> CP["Komplain terbuka"]

  N --> N1["Buat Client + kontak"] --> N2["Tambah Product, bisa banyak"] --> N3["Buat Project, tetapkan PIC CS/Legal/Ops"] --> N4["Unggah dokumen awal"] --> N5["Sistem buat daftar tugas lanjutan"]

  W --> W1["Kirim pengingat via WA/Email dari template"] --> W2["Catat ke Communication Log"] --> W3["Jadikan follow-up + deadline"]
  W --> W4["Catat persetujuan sampel/desain + unggah BA"]

  D --> PO["Buat PO"] --> PO1{"Jenis"}
  PO1 --> PO2["Sekaligus"]
  PO1 --> PO3["PO Induk"]
  PO1 --> PO4["Parsial: pilih PO Induk"]
  PO2 & PO3 & PO4 --> PO5["Isi item produk, qty, harga, jadwal"] --> PO6["Ajukan verifikasi + approval"]

  INV --> I1["Buat Invoice Request ke Finance"] --> I2["Kirim invoice terbit ke klien"] --> I3["Unggah bukti transfer dari klien"]

  CP --> C1["Buat tiket: tautkan PO + Batch"] --> C2["Teruskan ke Mgr Ops / Legal"] --> C3["Tutup dengan resolusi"]
```

### Legal

Legal memantau dari kalender deadline kontraktual. Ia bertindak lewat verifikasi dan surat.

```mermaid
flowchart LR
  L["Login"] --> D["Dashboard Legal"]
  D --> AG["Perjanjian: akan berakhir / belum TTD"]
  D --> PV["PO perlu pemeriksaan"]
  D --> DL["Deadline kontraktual, termasuk 6 bulan BPOM"]
  D --> RK["Risiko wanprestasi / teguran berjalan"]

  AG --> AG1["Buat/ubah Agreement + klausul"] --> AG2["Isi pasal sumber tiap kewajiban"] --> AG3["Unggah dokumen + addendum, versi baru"] --> AG4["Ajukan approval Direktur"]

  PV --> PV1["Bandingkan PO dengan klausul perjanjian"] --> PV2{"Sesuai?"}
  PV2 -- Ya --> PV3["Verifikasi OK"]
  PV2 -- Tidak --> PV4["Perlu Revisi + catatan risiko"]

  RK --> RK1{"Jenis peristiwa"}
  RK1 --> T1["Teguran: deadline perbaikan 14 hari"]
  RK1 --> T2["Force Majeure: pemberitahuan 14 hari"]
  RK1 --> T3["Pengakhiran: tanggal efektif 180 hari"]
  RK1 --> T4["Pembatalan: periksa ketentuan Deposit"]
  T1 & T2 & T3 & T4 --> S1["Susun surat dari template"] --> S2["Approval Direktur"] --> S3["Catat tanggal kirim/terima sebagai tanggal peristiwa"]
```

Tenggat legal pada diagram (teguran, Force Majeure, pengakhiran) dihitung dalam Hari Kalender sesuai tabel 19 BRD.

### Manager Operasional

Manager Operasional bekerja dari papan kesiapan produksi. Ia mendelegasikan tugas teknis ke PIC Teknis.

```mermaid
flowchart LR
  L["Login"] --> D["Dashboard Mgr Ops"]
  D --> RD["Belum siap / siap produksi"]
  D --> SC["Jadwal produksi hari ini"]
  D --> QC["Batch menunggu / gagal QC"]
  D --> ST["Peringatan stok"]
  D --> DG["Delegasi tugas teknis"]

  RD --> R1["Buka checklist kesiapan per PO item"] --> R2["Cek kebutuhan vs stok bahan + kemasan"]
  R2 --> R3{"Cukup?"}
  R3 -- Tidak --> R4["Buat Purchase Request"]
  R3 -- Ya --> R5["Alokasikan stok ke PO"]
  R5 --> R6{"Semua prasyarat terpenuhi?"}
  R6 -- Ya --> R7["Set Siap Produksi"]

  SC --> B1["Buat Batch: no. Batch, qty rencana"] --> B2["Catat pemakaian bahan sebagai transaksi"] --> B3["Input qty aktual + kendala"] --> B4["Selesai Produksi, Menunggu QC"]
  QC --> Q1["Isi form QC + unggah hasil"] --> Q2["Catat retained sample"]
  Q1 --> Q3{"Lulus?"}
  Q3 -- Ya --> H1["Siapkan penyerahan"] --> H2["Unggah BA Serah Terima / bukti kirim"]
  Q3 -- Tidak --> Q4["Catat penyimpangan, Pemeriksaan Ulang"]

  DG --> G1["Pilih aktivitas, tunjuk PIC Teknis, set deadline"]
  D --> AP["Approval Inbox: sesuai matriks"]
```

### PIC Teknis

PIC Teknis hanya melihat tugas yang ditugaskan kepadanya dan record yang terkait langsung dengan tugas itu.

```mermaid
flowchart LR
  L["Login"] --> T["Tugas Saya"]
  T --> T1["Buka tugas: formula, sampel, BPOM, QC"]
  T1 --> T2["Terima tugas"] --> T3["Update status + catatan kerja"]
  T3 --> T4{"Terhambat?"}
  T4 -- Ya --> T5["Pilih penyebab keterlambatan"] --> T3
  T4 -- Tidak --> T6["Unggah bukti / dokumen hasil"]
  T6 --> T7["Tandai Selesai"]
  T7 --> T8{"Bukti wajib lengkap?"}
  T8 -- Tidak --> T6
  T8 -- Ya --> T9["Selesai, notifikasi ke Mgr Ops"]
```

### Finance

Finance bekerja dari dua antrean: permintaan invoice dan pembayaran yang perlu diverifikasi.

```mermaid
flowchart LR
  L["Login"] --> D["Dashboard Finance"]
  D --> Q1["Antrean Invoice Request"]
  D --> Q2["Pembayaran perlu verifikasi"]
  D --> Q3["Rekonsiliasi / Deposit"]

  Q1 --> I1["Periksa dasar tagihan: PO, jenis, nilai"] --> I2{"Valid?"}
  I2 -- Tidak --> I3["Kembalikan ke CS + catatan"]
  I2 -- Ya --> I4["Terbitkan invoice: nomor, tgl, jatuh tempo"] --> I5["Status Diterbitkan, CS diberi notifikasi"]

  Q2 --> P1["Cocokkan bukti transfer dengan mutasi"] --> P2{"Sesuai?"}
  P2 -- Ya --> P3["Catat payment, status invoice otomatis"]
  P2 -- Sebagian --> P4["Dibayar Sebagian, sisa tagihan"]
  P2 -- Tidak --> P5["Tolak + catatan ke CS"]

  Q3 --> R1["Hitung penyesuaian"] --> R2["Ajukan approval"] --> R3["Catat refund / pengembalian Deposit + bukti"]
```

## ERD per domain

ERD dibagi menjadi lima domain agar tetap terbaca. Domain-domain itu saling bertemu di tabel `clients`, `products`, `purchase_orders`, `purchase_order_items`, dan `production_batches`. Semua tabel memiliki kolom audit `created_at`, `created_by`, `updated_at`, `updated_by`, dan `deleted_at` (soft delete). Kolom audit itu tidak ditulis ulang di diagram.

### ERD 1 — Master klien, produk, proyek, perjanjian, BPOM

Data BPOM hanya disimpan di `bpom_notifications`, satu baris per pengajuan per produk. Tabel `products` cukup menunjuk ke notifikasi yang aktif, sehingga riwayat pengajuan ulang tetap utuh.

```mermaid
erDiagram
  clients ||--o{ client_contacts : memiliki
  clients ||--o{ products : memiliki
  clients ||--o{ projects : memiliki
  projects ||--o{ project_products : mencakup
  products ||--o{ project_products : termasuk
  projects ||--o{ agreements : diatur
  agreements ||--o{ agreement_clauses : berisi
  agreements ||--o{ agreement_amendments : diubah
  agreements ||--o{ legal_notices : dikenai
  products ||--o{ sample_iterations : dikembangkan
  products ||--o{ packaging_designs : didesain
  products ||--o{ bpom_notifications : diajukan
  products ||--o{ product_boms : resep

  clients {
    bigint id PK
    string client_code UK
    string legal_name
    enum entity_type "badan_usaha|perorangan"
    string brand_name
    string nib
    text address
    string phone
    string email
    enum relationship_status "lead|aktif|nonaktif|diakhiri"
  }
  client_contacts {
    bigint id PK
    bigint client_id FK
    string name
    string position
    string phone_wa
    string email
    bool is_primary
  }
  products {
    bigint id PK
    string product_code UK
    bigint client_id FK
    string name
    string category
    text specification
    string formula_ref
    enum sample_status "belum|pengembangan|siap|menunggu|revisi|disetujui|batal"
    bigint active_bpom_id FK "nullable"
    int shelf_life_months
    date usage_period_end "masa penggunaan per kerja sama"
  }
  sample_iterations {
    bigint id PK
    bigint product_id FK
    int iteration_no
    date sent_date
    date client_response_date
    enum result "menunggu|revisi|disetujui|ditolak"
    text revision_notes
    bigint approval_doc_id FK "BA Persetujuan Sampel"
  }
  packaging_designs {
    bigint id PK
    bigint product_id FK
    int version_no
    bool is_custom
    enum status "draft|dikirim|revisi|disetujui"
    bool cost_approved
    bigint approval_doc_id FK
    bigint design_po_id FK "PO Desain, nullable"
  }
  bpom_notifications {
    bigint id PK
    bigint product_id FK
    bigint pic_user_id FK
    bigint bpom_po_id FK "PO pengurusan BPOM"
    string notification_no
    date submitted_date
    date notice_date "tgl pemberitahuan, dasar deadline 6 bln"
    date issued_date "tgl terbit di dokumen"
    date expiry_date
    enum status "persiapan|siap|diajukan|perbaikan|menunggu_dok|terbit|tidak_lanjut|khusus"
  }
  projects {
    bigint id PK
    string project_code UK
    bigint client_id FK
    string name
    date start_date
    bigint pic_cs_id FK
    bigint pic_legal_id FK
    bigint pic_ops_id FK
    enum intake_status "lead_baru|pemeriksaan|menunggu_dok|siap|tidak_lanjut"
    enum status "aktif|produksi|menunggu_selesai|selesai|monitoring|khusus|diakhiri"
    text notes
  }
  project_products {
    bigint project_id PK,FK
    bigint product_id PK,FK
  }
  agreements {
    bigint id PK
    bigint project_id FK
    string agreement_no UK
    date signed_date
    date start_date
    date end_date
    enum sign_status "draft|review|menunggu_ttd|ditandatangani"
    date termination_notice_date
    date termination_effective_date
    text special_terms
  }
  agreement_clauses {
    bigint id PK
    bigint agreement_id FK
    string article_ref "pasal"
    string obligation_type
    bigint deadline_rule_id FK "override aturan default"
    int days_override
    enum unit_override "HK|HKal|bulan"
    text clause_text
  }
  agreement_amendments {
    bigint id PK
    bigint agreement_id FK
    string amendment_no
    date effective_date
    text summary
  }
  legal_notices {
    bigint id PK
    bigint agreement_id FK
    enum notice_type "teguran|force_majeure|pengakhiran"
    enum status "draft|menunggu_approval|disetujui|berjalan|inventarisasi|selesai|batal"
    text description
    date event_date "teguran diterima / FM terjadi / pemberitahuan pengakhiran; diisi setelah surat disetujui (BR-05)"
    date effective_date "pengakhiran: tanggal efektif, minimal event_date + masa DL-07"
    date inventory_date "pengakhiran: dasar DL-06"
    text resolution
    date resolved_date
    bigint pic_user_id FK
    bigint approval_request_id FK
  }
  product_boms {
    bigint id PK
    bigint product_id FK
    enum item_type "raw_material|packaging"
    bigint item_id FK
    decimal qty_per_unit
    string uom
  }
```

### ERD 2 — Purchase Order, produksi, QC, penyerahan, komplain

PO Parsial selalu menunjuk ke PO Induk lewat `parent_po_id`, dan aturan ini dijaga oleh constraint. Sisa komitmen dihitung dari qty item PO Induk dikurangi jumlah qty item PO Parsial yang sudah diserahkan.

```mermaid
erDiagram
  purchase_orders ||--o{ purchase_order_items : berisi
  purchase_orders ||--o{ purchase_orders : "Induk ke Parsial"
  purchase_order_items ||--o{ purchase_order_items : "item Induk ke item Parsial"
  purchase_orders ||--o{ production_stages : direncanakan
  production_stages |o--o| purchase_orders : "direalisasi PO Parsial"
  purchase_order_items ||--o{ production_records : diproduksi
  production_records ||--o{ readiness_checks : diperiksa
  production_records ||--o{ production_batches : terdiri
  production_batches ||--o{ qc_records : diuji
  production_batches ||--o| retained_samples : disimpan
  purchase_orders ||--o{ deliveries : diserahkan
  deliveries ||--o{ delivery_items : berisi
  production_batches ||--o{ delivery_items : dari
  deliveries ||--o| handover_records : dibuktikan
  purchase_orders ||--o{ complaints : terkait
  production_batches ||--o{ complaints : terkait

  purchase_orders {
    bigint id PK
    string po_no UK
    enum po_type "sekaligus|induk|parsial|bpom|desain|tambahan"
    bigint parent_po_id FK "wajib jika parsial"
    bigint client_id FK
    bigint project_id FK
    bigint agreement_id FK
    int stage_no "untuk parsial"
    decimal total_value
    decimal deposit_pct "induk: 30"
    decimal dp_pct "sekaligus/parsial: 50"
    text payment_terms
    date client_signed_date
    date approved_date
    bigint approval_request_id FK
    enum status "draft|verifikasi|menunggu_approval|menunggu_ttd_klien|aktif|dalam_pembatalan|selesai|batal"
    bool frozen "BR-14, BRD 34: true = tahap/PO Parsial baru diblokir"
    datetime legal_verified_at "verifikasi Legal"
    bigint legal_verified_by FK
    datetime ops_verified_at "verifikasi Manager Operasional"
    bigint ops_verified_by FK
  }
  purchase_order_items {
    bigint id PK
    bigint po_id FK
    bigint product_id FK
    bigint parent_item_id FK "item PO Induk"
    decimal qty_ordered
    string uom
    decimal unit_price
    decimal subtotal
    decimal tolerance_pct "default 10"
    date planned_production_date
    date planned_delivery_date
    decimal qty_delivered "turunan"
    enum status "menunggu|siap|produksi|qc|siap_serah|diserahkan"
  }
  production_stages {
    bigint id PK
    bigint master_po_id FK
    int stage_no
    decimal planned_qty
    date planned_date
    bigint partial_po_id FK "nullable"
    enum status "rencana|po_dibuat|selesai|dibekukan|batal"
  }
  production_records {
    bigint id PK
    bigint po_item_id FK
    bigint checklist_template_id FK
    enum readiness "belum_siap|siap"
    datetime ready_at "mulai hitung 30 HK"
    date target_finish
    date actual_finish
    enum status "menunggu|siap|produksi|tertunda|selesai|menunggu_qc|lulus|gagal"
    bigint delay_reason_id FK
  }
  readiness_checks {
    bigint id PK
    bigint production_record_id FK
    bigint template_item_id FK
    bool is_met
    enum source "otomatis|manual"
    datetime met_at "tanggal peristiwa"
    bigint evidence_doc_id FK
  }
  production_batches {
    bigint id PK
    string batch_no UK
    bigint production_record_id FK
    bigint product_id FK
    decimal qty_planned
    decimal qty_actual
    date production_date
    enum status "menunggu|produksi|tertunda|selesai|menunggu_qc|lulus|gagal"
    text deviation_notes
    bool excess_client_approved
    bigint delay_reason_id FK "penyebab kendala (F3-c)"
    text delay_note
  }
  qc_records {
    bigint id PK
    bigint batch_id FK
    int attempt_no
    date qc_date
    text result
    enum status "menunggu|pemeriksaan|lulus|tidak_lulus|ulang"
    bigint result_doc_id FK
  }
  retained_samples {
    bigint id PK
    bigint batch_id FK
    decimal qty
    bigint location_id FK
    date retain_until
  }
  deliveries {
    bigint id PK
    bigint po_id FK
    enum method "diambil_klien|dikirim"
    date planned_date
    string location
    enum status "disiapkan|dikirim|diterima"
  }
  delivery_items {
    bigint id PK
    bigint delivery_id FK
    bigint po_item_id FK
    bigint batch_id FK
    decimal qty
  }
  handover_records {
    bigint id PK
    bigint delivery_id FK
    date received_date "dasar klaim 7 hari"
    string receiver_name
    bigint ba_doc_id FK
  }
  complaints {
    bigint id PK
    string ticket_no UK
    bigint client_id FK
    bigint po_id FK
    bigint batch_id FK
    bigint delivery_id FK
    enum type "kurang_qty|kemasan_rusak|cacat_terlihat|cacat_tersembunyi|lainnya"
    date reported_date
    bool within_claim_window "turunan"
    enum status "baru|investigasi|menunggu_klien|selesai|ditolak"
    text description "uraian keluhan, wajib"
    text resolution
    date resolved_date "diisi sistem saat selesai/ditolak"
  }
```

### ERD 3 — Persediaan bahan baku dan kemasan

Stok tidak pernah diubah langsung. `inventory_batches.qty_on_hand` adalah saldo hasil penjumlahan `inventory_transactions`. Alokasi ke PO mengurangi stok tersedia, tetapi tidak mengurangi stok fisik.

```mermaid
erDiagram
  suppliers ||--o{ raw_materials : memasok
  suppliers ||--o{ packaging_items : memasok
  raw_materials ||--o{ inventory_batches : "lot (item_type=raw)"
  packaging_items ||--o{ inventory_batches : "lot (item_type=pack)"
  inventory_locations ||--o{ inventory_batches : menyimpan
  inventory_batches ||--o{ inventory_transactions : bergerak
  inventory_batches ||--o{ stock_allocations : dialokasikan
  purchase_order_items ||--o{ stock_allocations : membutuhkan
  production_batches ||--o{ inventory_transactions : memakai
  stock_opname ||--o{ stock_opname_lines : berisi
  inventory_batches ||--o{ stock_opname_lines : dihitung
  purchase_requests ||--o{ purchase_request_items : berisi

  suppliers {
    bigint id PK
    string name
    string contact
  }
  raw_materials {
    bigint id PK
    string code UK
    string name
    string category
    text specification
    string uom
    bigint default_supplier_id FK
    decimal min_stock
  }
  packaging_items {
    bigint id PK
    string code UK
    string name
    string packaging_type
    string size
    bigint supplier_id FK
    bool is_client_specific
    bigint client_id FK "jika khusus"
    bigint product_id FK "jika khusus"
    decimal min_stock
  }
  inventory_locations {
    bigint id PK
    string code UK
    string name
  }
  inventory_batches {
    bigint id PK
    enum item_type "raw_material|packaging"
    bigint item_id FK
    string supplier_lot_no
    date received_date
    date expiry_date
    bigint location_id FK
    decimal qty_on_hand "saldo dari transaksi"
    decimal qty_allocated "turunan"
    enum quality_status "karantina|lulus|ditolak|kedaluwarsa"
  }
  inventory_transactions {
    bigint id PK
    bigint inventory_batch_id FK
    datetime txn_date
    enum txn_type "masuk|keluar|pakai|retur|penyesuaian|rusak|kedaluwarsa|pindah|opname"
    decimal qty "+/-"
    string uom
    bigint po_id FK
    bigint production_batch_id FK
    bigint pic_user_id FK
    bigint evidence_doc_id FK
    text notes
  }
  stock_allocations {
    bigint id PK
    bigint inventory_batch_id FK
    bigint po_item_id FK
    decimal qty
    enum status "aktif|dipakai|dilepas"
  }
  stock_opname {
    bigint id PK
    date opname_date
    bigint location_id FK
    enum status "draft|dihitung|disetujui"
    bigint approval_request_id FK "selisih jadi transaksi opname hanya setelah disetujui"
  }
  stock_opname_lines {
    bigint id PK
    bigint stock_opname_id FK
    bigint inventory_batch_id FK
    decimal qty_system
    decimal qty_counted
    decimal variance "turunan"
  }
  purchase_requests {
    bigint id PK
    string pr_no UK
    bigint requested_by FK
    bigint po_item_id FK "kebutuhan produksi"
    bigint approval_request_id FK
    enum status "draft|diajukan|disetujui|dipesan|diterima|batal"
  }
  purchase_request_items {
    bigint id PK
    bigint purchase_request_id FK
    enum item_type "raw_material|packaging"
    bigint item_id FK
    decimal qty
  }
```

### ERD 4 — Invoice, pembayaran, Deposit, rekonsiliasi

Deposit disimpan di tabel sendiri dan tidak pernah dicatat sebagai pembayaran tahap. Status invoice ditentukan dari pembayaran yang sudah diverifikasi Finance, bukan diubah manual.

```mermaid
erDiagram
  purchase_orders ||--o{ invoice_requests : ditagihkan
  invoice_requests ||--o| invoices : diterbitkan
  purchase_orders ||--o{ invoices : terkait
  invoices ||--o{ payments : dibayar
  purchase_orders ||--o| deposits : "PO Induk"
  invoices ||--o| deposits : "invoice Deposit"
  purchase_orders ||--o{ reconciliations : disesuaikan
  production_batches ||--o{ reconciliations : dasar
  deposits ||--o{ reconciliations : diselesaikan
  reconciliations ||--o{ finance_transactions : menghasilkan
  deposits ||--o{ finance_transactions : dikembalikan

  invoice_requests {
    bigint id PK
    bigint po_id FK
    bigint requested_by FK "CS"
    enum invoice_type "deposit|uang_muka|pelunasan|bpom|stabilitas|desain|kirim|reimburse"
    decimal amount
    text billing_basis
    bigint basis_confirmed_by FK "Mgr Ops, jika perlu"
    enum status "diajukan|diperiksa|dikembalikan|diterbitkan"
  }
  invoices {
    bigint id PK
    string invoice_no UK
    bigint invoice_request_id FK
    bigint po_id FK
    bigint client_id FK
    enum invoice_type
    decimal amount
    date issue_date
    date due_date
    date sent_to_client_date
    decimal paid_amount "turunan"
    decimal outstanding "turunan"
    enum status "draft|terbit|menunggu|sebagian|lunas|terlambat|batal"
    bigint issued_by FK "Finance"
  }
  payments {
    bigint id PK
    bigint invoice_id FK
    decimal amount
    date payment_date
    bigint proof_doc_id FK
    bigint input_by FK
    bigint verified_by FK "Finance"
    datetime verified_at
    enum status "menunggu_verifikasi|terverifikasi|ditolak"
  }
  deposits {
    bigint id PK
    bigint master_po_id FK
    bigint invoice_id FK
    decimal amount "30% nilai komitmen"
    date received_date
    enum status "ditagih|diterima|ditahan|dalam_pemeriksaan|siap_kembali|dikembalikan|hak_perusahaan|penyelesaian_lain"
    date commitment_completed_date
    date refund_due_date "7 HK"
    bigint decision_approval_id FK
  }
  reconciliations {
    bigint id PK
    bigint po_id FK
    bigint batch_id FK
    bigint deposit_id FK
    enum recon_type "kurang|lebih|biaya_tambahan|refund|rebate|deposit"
    text calculation_basis
    decimal qty_initial
    decimal qty_actual
    decimal qty_diff
    decimal adjustment_value
    bigint approval_request_id FK
    date settled_date
    enum status "draft|menunggu_approval|disetujui|selesai"
  }
  finance_transactions {
    bigint id PK
    enum txn_type "refund|pengembalian_deposit|rebate|biaya_tambahan"
    bigint reconciliation_id FK
    bigint deposit_id FK
    decimal amount
    date txn_date
    bigint proof_doc_id FK
  }
```

### ERD 5 — Lapisan inti: pengguna, tugas, deadline, approval, dokumen, komunikasi

Tabel inti memakai referensi polimorfik (`entity_type` + `entity_id`), sehingga satu mekanisme melayani semua modul. Relasi polimorfik tidak bisa digambar di ERD. Tabel `document_links` dan kolom `entity_*` adalah penghubungnya ke ERD 1–4.

```mermaid
erDiagram
  roles ||--o{ user_roles : diberikan
  users ||--o{ user_roles : memiliki
  roles ||--o{ role_permissions : berisi
  users ||--o{ users : "atasan (supervisor_id)"
  users ||--o{ tasks : "PIC"
  tasks ||--o{ task_assignments : "riwayat PIC"
  tasks ||--o| deadlines : dibatasi
  deadline_rules ||--o{ deadlines : menghasilkan
  deadline_rules ||--o{ reminder_schedules : mengingatkan
  deadlines ||--o{ notifications : memicu
  users ||--o{ notifications : menerima
  delay_reasons ||--o{ tasks : menjelaskan
  approval_workflows ||--o{ approval_workflow_steps : bertahap
  approval_workflows ||--o{ approval_requests : mengatur
  approval_requests ||--o{ approval_records : diputuskan
  documents ||--o{ document_versions : berversi
  documents ||--o{ document_links : ditautkan
  communication_channels ||--o{ communication_logs : lewat
  communication_logs ||--o{ communication_attachments : lampiran
  communication_logs ||--o| tasks : "jadi follow-up"
  users ||--o{ activity_logs : melakukan
  users ||--o{ sessions : "login aktif"
  users ||--o| user_signatures : "tanda tangan gambar"
  users ||--o{ document_signatures : menandatangani
  documents ||--o{ document_signatures : "dicap elektronik"
  checklist_templates ||--o{ checklist_template_items : berisi

  users {
    bigint id PK
    string name
    string email UK
    string phone_wa
    enum user_kind "pengawasan|pelaksana"
    bigint supervisor_id FK
    bool is_active
    string password_hash "argon2; tidak pernah keluar API"
    string totp_secret "disiapkan untuk 2FA (belum aktif)"
    bool totp_enabled
    int failed_login_count "kunci akun sementara"
    datetime locked_until
    datetime last_login_at
  }
  sessions {
    bigint id PK
    bigint user_id FK
    string token_hash UK "hash token; token asli tidak disimpan"
    datetime expires_at
    datetime last_seen_at
    string ip
    string user_agent
    datetime revoked_at
  }
  user_signatures {
    bigint id PK
    bigint user_id FK,UK "satu tanda tangan gambar per pengguna"
    text image_png "data URL PNG, maks sekitar 200 KB"
  }
  roles {
    bigint id PK
    string code UK "DIR|CS|LEGAL|OPS|PIC_TEKNIS|FINANCE"
    string name
  }
  role_permissions {
    bigint id PK
    bigint role_id FK
    string module
    string action "view|manage|verify|approve|submit|delegate|menu"
    string scope "all|assigned|own"
  }
  user_roles {
    bigint user_id PK,FK
    bigint role_id PK,FK
  }
  tasks {
    bigint id PK
    string entity_type
    bigint entity_id
    string activity_code
    string title
    bigint pic_user_id FK
    date start_date
    bigint deadline_id FK
    enum status "belum|proses|menunggu_klien|menunggu_internal|revisi|selesai|batal"
    bool is_overdue "dihitung sistem"
    bool evidence_required
    bigint delay_reason_id FK
    text delay_note
    bigint next_task_id FK "tindak lanjut"
    datetime completed_at
  }
  task_assignments {
    bigint id PK
    bigint task_id FK
    bigint assignee_id FK
    bigint assigned_by FK
    datetime assigned_at
    datetime ended_at
  }
  deadline_rules {
    bigint id PK
    string code UK
    enum kind "kontraktual|sla"
    string name
    string base_event "mis. bpom_notice_date"
    enum direction "setelah|sebelum"
    int amount
    enum unit "hari_kerja|hari_kalender|bulan"
    string default_article_ref
    bigint responsible_role_id FK
    bool is_active
  }
  deadlines {
    bigint id PK
    bigint rule_id FK
    bigint clause_id FK "pasal sumber"
    bigint source_doc_id FK
    string entity_type
    bigint entity_id
    date event_date "tanggal peristiwa"
    date due_date "hasil hitung"
    enum status "berjalan|terpenuhi|terlewat|dibatalkan"
    datetime fulfilled_at
  }
  reminder_schedules {
    bigint id PK
    bigint rule_id FK
    int offset_days "-14,-7,-3,-1,0,+1,+3,+7"
    enum level "pengingat|peringatan|terlambat|eskalasi"
    string recipients "pic|atasan|direktur"
  }
  notifications {
    bigint id PK
    bigint user_id FK
    bigint deadline_id FK
    string entity_type
    bigint entity_id
    enum channel "in_app|email|wa"
    string message
    int offset_days "idempoten per (deadline_id, offset_days, user_id)"
    datetime sent_at
    datetime read_at
  }
  holidays {
    bigint id PK
    date holiday_date UK
    string name
    enum type "libur_nasional|cuti_bersama|libur_perusahaan"
  }
  delay_reasons {
    bigint id PK
    string name
    enum party "klien|perusahaan|eksternal"
    bool requires_note
  }
  approval_workflows {
    bigint id PK
    string transaction_type
    decimal min_value
    decimal max_value
    enum mode "salah_satu|semua_berurutan"
    bool is_active
  }
  approval_workflow_steps {
    bigint id PK
    bigint workflow_id FK
    int step_no
    enum step_kind "periksa|setujui"
    bigint role_id FK
  }
  approval_requests {
    bigint id PK
    bigint workflow_id FK
    string entity_type
    bigint entity_id
    decimal amount
    bigint proposer_id FK
    int current_step
    enum status "draft|diajukan|menunggu_periksa|menunggu_setuju|disetujui|ditolak|revisi|batal"
    datetime requested_at
    datetime decided_at
  }
  approval_records {
    bigint id PK
    bigint approval_request_id FK
    int step_no
    bigint actor_id FK
    enum decision "periksa_ok|setuju|tolak|revisi"
    text notes
    datetime decided_at
  }
  documents {
    bigint id PK
    string name
    string doc_type
    string doc_category "klien|produk|kerja_sama|keuangan|operasional"
    string doc_number
    date doc_date
    string issuer
    enum status "draft|aktif|diganti|kedaluwarsa"
    string access_level
    int current_version
  }
  document_versions {
    bigint id PK
    bigint document_id FK
    int version_no
    string storage_path
    string mime_type
    bigint uploaded_by FK
    datetime uploaded_at
    text notes
  }
  document_links {
    bigint id PK
    bigint document_id FK
    string entity_type "client|product|agreement|po|batch|..."
    bigint entity_id
  }
  communication_channels {
    bigint id PK
    enum kind "whatsapp|email|telepon|tatap_muka|manual"
    string account_ref
  }
  communication_logs {
    bigint id PK
    bigint channel_id FK
    bigint client_id FK
    bigint contact_id FK
    string entity_type
    bigint entity_id
    enum direction "keluar|masuk"
    enum topic "umum|legal|operasional|keuangan"
    datetime occurred_at
    bigint user_id FK
    string subject
    text body_or_summary
    string provider_msg_id
    string delivery_status
    bigint follow_up_task_id FK
  }
  communication_attachments {
    bigint id PK
    bigint communication_log_id FK
    bigint document_id FK
  }
  activity_logs {
    bigint id PK
    datetime occurred_at
    bigint user_id FK
    string entity_type
    bigint entity_id
    string action
    json before_data
    json after_data
    text note
    bigint corrects_log_id FK "koreksi"
    string request_id "korelasi satu request HTTP"
  }
  outbox_events {
    bigint id PK
    string event_type
    string aggregate_type
    bigint aggregate_id
    json payload
    datetime published_at "kosong = belum dipublish"
    int attempts
  }
  document_signatures {
    bigint id PK
    bigint document_id FK
    int source_version_no "versi sebelum dicap"
    int signed_version_no "versi baru hasil cap"
    bigint signer_id FK
    string signer_name "snapshot saat tanda tangan"
    string signer_role
    text reason
    string source_sha256
    string signed_sha256
    string verify_token UK "dipakai QR, halaman publik /verifikasi/token"
    datetime signed_at
  }
  checklist_templates {
    bigint id PK
    string work_type
    string name
    bool is_active
  }
  checklist_template_items {
    bigint id PK
    bigint template_id FK
    string code
    string label
    bool is_auto "otomatis dari data / manual berbukti"
    bool is_required
  }
  system_settings {
    string key PK
    json value "mis. konvensi Hari Kerja, tenggat default"
  }
```

Tabel konfigurasi yang tidak digambar karena tidak punya relasi penting: `message_templates`, `email_accounts`, dan `whatsapp_integrations`. `checklist_templates`, `checklist_template_items`, dan `system_settings` digambar di atas.

Catatan implementasi lapisan inti:

- **`outbox_events`** menampung event domain dalam transaksi yang sama dengan perubahan data. Event dipublish ke listener setelah commit (BR-18 dan aturan lintas domain). `published_at` kosong berarti belum terkirim, `attempts` menghitung percobaan ulang.
- **`sessions`** menyimpan hash token sesi, bukan token asli. Logout atau pencabutan mengisi `revoked_at`. Login gagal berulang menaikkan `users.failed_login_count` dan mengisi `locked_until`.
- **`user_signatures` + `document_signatures`**: tanda tangan elektronik internal. Setiap penandatanganan membuat versi dokumen baru (`signed_version_no`) berisi lembar tanda tangan dan QR. Baris `document_signatures` tidak punya endpoint ubah/hapus. Tanda tangan klien tetap dilakukan di luar aplikasi, lalu dokumen bertanda tangan diunggah sebagai versi baru.
- **`activity_logs`** dan **`inventory_transactions`** append-only (REVOKE UPDATE/DELETE di migrasi).

## LRS (Logical Record Structure)

LRS adalah hasil transformasi ERD menjadi struktur record. Setiap record hanya menampilkan primary key, foreign key, dan atribut pembeda, dengan kardinalitas di setiap relasi. Atribut lengkap ada di ERD. Relasi M:N `projects`–`products` sudah dipecah menjadi record penghubung `project_products`.

### LRS 1 — Tulang punggung komersial dan operasional

```mermaid
classDiagram
  direction LR
  class clients {
    +id PK
    client_code
    legal_name
  }
  class client_contacts {
    +id PK
    #client_id FK
  }
  class products {
    +id PK
    #client_id FK
    #active_bpom_id FK
  }
  class projects {
    +id PK
    #client_id FK
    #pic_cs_id FK
    #pic_legal_id FK
    #pic_ops_id FK
  }
  class project_products {
    +project_id PK FK
    +product_id PK FK
  }
  class agreements {
    +id PK
    #project_id FK
    agreement_no
  }
  class agreement_clauses {
    +id PK
    #agreement_id FK
    #deadline_rule_id FK
  }
  class bpom_notifications {
    +id PK
    #product_id FK
    #bpom_po_id FK
    notice_date
  }
  class purchase_orders {
    +id PK
    #client_id FK
    #project_id FK
    #agreement_id FK
    #parent_po_id FK
    po_type
  }
  class purchase_order_items {
    +id PK
    #po_id FK
    #product_id FK
    #parent_item_id FK
  }
  class production_records {
    +id PK
    #po_item_id FK
    ready_at
  }
  class production_batches {
    +id PK
    #production_record_id FK
    #product_id FK
    batch_no
  }
  class qc_records {
    +id PK
    #batch_id FK
  }
  class retained_samples {
    +id PK
    #batch_id FK
  }
  class deliveries {
    +id PK
    #po_id FK
  }
  class delivery_items {
    +id PK
    #delivery_id FK
    #po_item_id FK
    #batch_id FK
  }
  class handover_records {
    +id PK
    #delivery_id FK
    received_date
  }
  class invoices {
    +id PK
    #po_id FK
    #invoice_request_id FK
  }
  class payments {
    +id PK
    #invoice_id FK
  }
  class deposits {
    +id PK
    #master_po_id FK
    #invoice_id FK
  }
  class complaints {
    +id PK
    #po_id FK
    #batch_id FK
  }

  clients "1" -- "0..*" client_contacts
  clients "1" -- "0..*" products
  clients "1" -- "0..*" projects
  projects "1" -- "1..*" project_products
  products "1" -- "0..*" project_products
  projects "1" -- "0..*" agreements
  agreements "1" -- "0..*" agreement_clauses
  products "1" -- "0..*" bpom_notifications
  projects "1" -- "0..*" purchase_orders
  purchase_orders "1" -- "0..*" purchase_orders : Induk-Parsial
  purchase_orders "1" -- "1..*" purchase_order_items
  products "1" -- "0..*" purchase_order_items
  purchase_order_items "1" -- "0..*" production_records
  production_records "1" -- "1..*" production_batches
  production_batches "1" -- "1..*" qc_records
  production_batches "1" -- "0..1" retained_samples
  purchase_orders "1" -- "0..*" deliveries
  deliveries "1" -- "1..*" delivery_items
  production_batches "1" -- "0..*" delivery_items
  deliveries "1" -- "0..1" handover_records
  purchase_orders "1" -- "0..*" invoices
  invoices "1" -- "0..*" payments
  purchase_orders "1" -- "0..1" deposits
  production_batches "1" -- "0..*" complaints
```

### LRS 2 — Persediaan dan lapisan inti

```mermaid
classDiagram
  direction LR
  class suppliers {
    +id PK
  }
  class raw_materials {
    +id PK
    #default_supplier_id FK
  }
  class packaging_items {
    +id PK
    #supplier_id FK
    #client_id FK
    #product_id FK
  }
  class inventory_batches {
    +id PK
    item_type
    #item_id FK
    #location_id FK
  }
  class inventory_transactions {
    +id PK
    #inventory_batch_id FK
    #po_id FK
    #production_batch_id FK
  }
  class stock_allocations {
    +id PK
    #inventory_batch_id FK
    #po_item_id FK
  }
  class users {
    +id PK
    #supervisor_id FK
  }
  class roles {
    +id PK
  }
  class user_roles {
    +user_id PK FK
    +role_id PK FK
  }
  class tasks {
    +id PK
    entity_type
    entity_id
    #pic_user_id FK
    #deadline_id FK
    #delay_reason_id FK
  }
  class task_assignments {
    +id PK
    #task_id FK
    #assignee_id FK
    #assigned_by FK
  }
  class deadline_rules {
    +id PK
    kind
  }
  class deadlines {
    +id PK
    #rule_id FK
    #clause_id FK
    entity_type
    entity_id
    event_date
  }
  class notifications {
    +id PK
    #user_id FK
    #deadline_id FK
  }
  class approval_workflows {
    +id PK
  }
  class approval_requests {
    +id PK
    #workflow_id FK
    #proposer_id FK
    entity_type
    entity_id
  }
  class approval_records {
    +id PK
    #approval_request_id FK
    #actor_id FK
  }
  class documents {
    +id PK
  }
  class document_versions {
    +id PK
    #document_id FK
  }
  class document_links {
    +id PK
    #document_id FK
    entity_type
    entity_id
  }
  class communication_logs {
    +id PK
    #channel_id FK
    #client_id FK
    #follow_up_task_id FK
  }
  class activity_logs {
    +id PK
    #user_id FK
    entity_type
    entity_id
  }

  suppliers "1" -- "0..*" raw_materials
  suppliers "1" -- "0..*" packaging_items
  raw_materials "1" -- "0..*" inventory_batches
  packaging_items "1" -- "0..*" inventory_batches
  inventory_batches "1" -- "1..*" inventory_transactions
  inventory_batches "1" -- "0..*" stock_allocations
  users "1" -- "1..*" user_roles
  roles "1" -- "0..*" user_roles
  users "1" -- "0..*" tasks
  tasks "1" -- "1..*" task_assignments
  deadline_rules "1" -- "0..*" deadlines
  tasks "0..*" -- "0..1" deadlines
  deadlines "1" -- "0..*" notifications
  users "1" -- "0..*" notifications
  approval_workflows "1" -- "0..*" approval_requests
  approval_requests "1" -- "0..*" approval_records
  documents "1" -- "1..*" document_versions
  documents "1" -- "1..*" document_links
  communication_logs "0..1" -- "0..1" tasks
  users "1" -- "0..*" activity_logs
```

Notasi: `+` adalah primary key, `#` adalah foreign key. Atribut tanpa tanda adalah atribut kunci bisnis atau pembeda, seperti `po_type`, `event_date`, dan `notice_date`. Pasangan `entity_type` + `entity_id` adalah foreign key polimorfik yang integritasnya dijaga di lapisan aplikasi.

Ketentuan integritas yang wajib diterapkan di database atau service:

| Aturan | Implementasi |
| --- | --- |
| PO Parsial wajib punya PO Induk | `CHECK (po_type <> 'parsial' OR parent_po_id IS NOT NULL)` dan induknya harus ber-`po_type = 'induk'` |
| Total qty PO Parsial ≤ komitmen PO Induk | Validasi service saat item Parsial dibuat |
| Satu nomor Batch unik | `UNIQUE (batch_no)` |
| BPOM per produk, bukan per klien | FK `bpom_notifications.product_id` NOT NULL |
| Deadline 6 bulan tidak dibuat tanpa `notice_date` | Trigger pembuatan deadline hanya saat `notice_date` terisi |
| Stok hanya berubah lewat transaksi | `qty_on_hand` dihitung atau di-update oleh `inventory_transactions`, tanpa endpoint edit langsung |
| Activity log append-only | Tidak ada izin UPDATE/DELETE pada `activity_logs` untuk peran aplikasi |

## State diagram

Setiap transisi di bawah dijaga oleh guard di service layer. Pengguna tidak bisa melompati status hanya dengan memilih dari dropdown. Status "Terlambat" tidak termasuk di sini karena dihitung oleh sistem dari deadline, bukan disimpan sebagai status manual.

### Purchase Order

```mermaid
stateDiagram-v2
  [*] --> Draft : CS buat PO
  Draft --> Verifikasi : ajukan
  Verifikasi --> Draft : Legal / Mgr Ops minta revisi
  Verifikasi --> MenungguApproval : verifikasi OK
  MenungguApproval --> Draft : Perlu Revisi
  MenungguApproval --> Batal : Ditolak
  MenungguApproval --> MenungguTTDKlien : Disetujui
  MenungguTTDKlien --> Aktif : TTD klien diunggah
  Aktif --> Selesai : semua item diserahkan
  Aktif --> DalamPembatalan : klien minta batal
  DalamPembatalan --> Batal : keputusan Direktur
  Selesai --> [*]
  Batal --> [*]
  note right of Aktif
    PO Induk: Selesai bila sisa komitmen = 0
    PO Parsial: wajib punya parent_po_id
  end note
```

### Notifikasi BPOM

```mermaid
stateDiagram-v2
  [*] --> PersiapanDokumen
  PersiapanDokumen --> SiapDiajukan : sampel disetujui + dokumen lengkap
  SiapDiajukan --> DalamPengajuan : catat tanggal pengajuan
  DalamPengajuan --> PerluPerbaikan : permintaan regulator
  DalamPengajuan --> MenungguDokumen : butuh dokumen tambahan
  PerluPerbaikan --> DalamPengajuan : perbaikan dikirim
  MenungguDokumen --> DalamPengajuan : dokumen dikirim
  DalamPengajuan --> Diterbitkan : nomor + notice_date + issued_date diisi
  DalamPengajuan --> DalamPenangananKhusus
  DalamPenangananKhusus --> DalamPengajuan
  PersiapanDokumen --> TidakDilanjutkan
  DalamPengajuan --> TidakDilanjutkan
  Diterbitkan --> [*]
  TidakDilanjutkan --> [*]
  note right of Diterbitkan
    Memicu deadline produksi pertama
    notice_date + 6 bulan
  end note
```

### Produksi, Batch, dan QC

```mermaid
stateDiagram-v2
  [*] --> MenungguKesiapan
  MenungguKesiapan --> SiapProduksi : semua checklist terpenuhi
  SiapProduksi --> DalamProduksi : Batch dimulai
  DalamProduksi --> Tertunda : kendala + penyebab wajib
  Tertunda --> DalamProduksi : kendala selesai
  DalamProduksi --> SelesaiProduksi : qty aktual diinput
  SelesaiProduksi --> MenungguQC
  MenungguQC --> DalamPemeriksaan
  DalamPemeriksaan --> LulusQC : hasil + dokumen diunggah
  DalamPemeriksaan --> TidakLulusQC
  TidakLulusQC --> PemeriksaanUlang : penyimpangan dicatat
  PemeriksaanUlang --> DalamPemeriksaan
  LulusQC --> SiapDiserahkan : pelunasan terverifikasi + qty tercatat
  SiapDiserahkan --> Diserahkan : BA Serah Terima
  Diserahkan --> [*]
```

### Invoice

```mermaid
stateDiagram-v2
  [*] --> Draft : Invoice Request dari CS
  Draft --> Diterbitkan : Finance terbitkan
  Draft --> Dibatalkan : Finance kembalikan
  Diterbitkan --> MenungguPembayaran : dikirim ke klien
  MenungguPembayaran --> DibayarSebagian : payment terverifikasi < tagihan
  DibayarSebagian --> Lunas : sisa = 0
  MenungguPembayaran --> Lunas : payment terverifikasi = tagihan
  Diterbitkan --> Dibatalkan : approval pembatalan
  Lunas --> [*]
  Dibatalkan --> [*]
  note right of MenungguPembayaran
    Flag Terlambat dihitung otomatis
    jika hari ini > due_date dan belum Lunas
  end note
```

### Approval Workflow

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Diajukan : pengusul submit
  Diajukan --> MenungguPemeriksaan : ada langkah periksa
  Diajukan --> MenungguPersetujuan : tanpa langkah periksa
  MenungguPemeriksaan --> MenungguPersetujuan : semua pemeriksa OK
  MenungguPemeriksaan --> PerluRevisi
  MenungguPersetujuan --> Disetujui : sesuai mode salah_satu / semua
  MenungguPersetujuan --> Ditolak
  MenungguPersetujuan --> PerluRevisi
  PerluRevisi --> Diajukan : diajukan ulang
  Draft --> Dibatalkan
  PerluRevisi --> Dibatalkan
  Disetujui --> [*]
  Ditolak --> [*]
  Dibatalkan --> [*]
```

### Deposit (Produksi Parsial)

```mermaid
stateDiagram-v2
  [*] --> Ditagih : invoice Deposit 30% terbit
  Ditagih --> Diterima : pembayaran terverifikasi
  Diterima --> Ditahan : produksi tahap berjalan
  Ditahan --> SiapDikembalikan : komitmen selesai DAN semua invoice lunas
  SiapDikembalikan --> Dikembalikan : approval + bukti transfer, maks 7 HK
  Ditahan --> DalamPemeriksaan : pembatalan / tidak dilanjutkan
  DalamPemeriksaan --> HakPerusahaan : Legal periksa + Direktur setujui
  DalamPemeriksaan --> PenyelesaianLain : Legal periksa + Direktur setujui
  DalamPemeriksaan --> Dikembalikan : Legal periksa + Direktur setujui
  Dikembalikan --> [*]
  HakPerusahaan --> [*]
  PenyelesaianLain --> [*]
```

Tidak ada transisi otomatis dari `Ditahan` ke `HakPerusahaan`. Jalur itu selalu melewati `DalamPemeriksaan`, sesuai BRD bagian 15 dan 34.

### Surat Hukum (teguran, Force Majeure, pengakhiran)

Tabel `legal_notices`, satu tabel dengan `notice_type` = `teguran | force_majeure | pengakhiran`. Aksi `record_inventory` hanya muncul untuk jenis pengakhiran (guard `applies` di state machine).

```mermaid
stateDiagram-v2
  [*] --> Draft : Legal buat entri
  Draft --> MenungguApproval : ajukan (surat wajib terlampir)
  MenungguApproval --> Draft : Direktur menolak / minta revisi
  MenungguApproval --> Disetujui : Direktur setuju
  Disetujui --> Berjalan : catat tanggal kirim / terima (eventDate)
  Berjalan --> Inventarisasi : pengakhiran: catat inventarisasi (membuka DL-06)
  Berjalan --> Selesai : teguran / FM: selesai (butuh resolusi)
  Inventarisasi --> Selesai : selesai
  Draft --> Batal : batalkan (butuh catatan)
  Disetujui --> Batal : batalkan
  Berjalan --> Batal : batalkan
  Selesai --> [*]
  Batal --> [*]
  note right of Berjalan
    Teguran: DL-10 dari tanggal kirim
    Force Majeure: DL-08 dan batas DL-09
    Pengakhiran: tanggal efektif = eventDate + DL-07,
    mengisi agreements.termination_*
  end note
```

### Penyerahan dan Berita Acara Serah Terima

```mermaid
stateDiagram-v2
  [*] --> Disiapkan : Ops/CS buat penyerahan per Batch
  Disiapkan --> Dikirim : kirim (metode dikirim)
  Disiapkan --> Diterima : diambil klien + BA
  Dikirim --> Diterima : BA (tanggal terima, penerima, dokumen)
  Diterima --> [*]
  note right of Disiapkan
    Ditolak bila QC belum lulus, qty aktual kosong,
    atau pelunasan belum lunas (BR-09/10)
  end note
  note right of Diterima
    Item PO menjadi diserahkan, membuka DL-05
    (klaim 7 Hari Kalender dari tanggal terima)
  end note
```

### Komplain

```mermaid
stateDiagram-v2
  [*] --> Baru : CS catat tiket KMP-YYYY-NNNNN
  Baru --> Investigasi : mulai (terlihat butuh penyerahan diterima, tersembunyi butuh bukti)
  Investigasi --> MenungguKlien : minta informasi klien
  MenungguKlien --> Investigasi : klien membalas
  Investigasi --> Selesai : resolusi wajib diisi
  Baru --> Ditolak : ditolak
  Investigasi --> Ditolak : ditolak
  MenungguKlien --> Ditolak : ditolak
  Selesai --> [*]
  Ditolak --> [*]
```

### Rekonsiliasi

```mermaid
stateDiagram-v2
  [*] --> Draft : dibuat otomatis bila produksi selesai dengan qty kurang, atau manual
  Draft --> MenungguApproval : ajukan
  MenungguApproval --> Draft : Direktur menolak
  MenungguApproval --> Disetujui : Direktur setuju
  Disetujui --> Selesai : penyelesaian berbukti
  Selesai --> [*]
  note right of Draft
    Selisih qty dihitung sistem,
    tidak diinput manual
  end note
```

## Sequence diagram

### Deadline Engine: dari tanggal peristiwa sampai eskalasi

Deadline dibuat oleh event, bukan oleh input manual. Pengingat dan eskalasi dijalankan oleh scheduler harian yang membaca `reminder_schedules`.

```mermaid
sequenceDiagram
  autonumber
  actor PIC as PIC Teknis / Mgr Ops
  participant BP as BPOM Service
  participant DE as Deadline Engine
  participant CAL as Kalender Kerja (holidays)
  participant TK as Task Service
  participant SCH as Scheduler harian
  participant NF as Notification Service
  actor DIR as Direktur

  PIC->>BP: Set status Diterbitkan + notice_date + issued_date
  BP->>BP: Validasi notice_date terisi
  BP->>DE: Event bpom.issued (product_id, notice_date)
  DE->>DE: Ambil deadline_rule PROD_PERTAMA + override klausul perjanjian
  alt unit = hari_kerja
    DE->>CAL: Hitung N hari kerja dari event_date
    CAL-->>DE: due_date (lewati Sabtu, Minggu, libur)
  else unit = bulan / hari_kalender
    DE->>DE: event_date + N
  end
  DE->>TK: Buat task Produksi pertama (PIC, deadline_id)
  DE-->>BP: deadline_id

  loop Setiap hari 07.00 WIB
    SCH->>DE: Ambil deadline berjalan
    DE->>DE: Hitung selisih hari ke due_date
    alt offset cocok dengan reminder_schedules
      DE->>NF: Kirim ke PIC (H-14, H-7, H-3, H-1, H)
      opt H+1 dan task belum Selesai
        DE->>TK: Tandai is_overdue = true
        NF->>PIC: Terlambat, minta penyebab keterlambatan
      end
      opt H+3 / H+7 eskalasi
        NF->>DIR: Eskalasi ke atasan / Direktur + penyebab
      end
    end
  end

  PIC->>TK: Tandai Selesai + unggah bukti
  TK->>TK: Cek evidence_required
  TK->>DE: deadline.fulfilled
  DE->>SCH: Hentikan pengingat
```

### Penerbitan invoice dan verifikasi pembayaran

```mermaid
sequenceDiagram
  autonumber
  actor CS
  actor OPS as Mgr Operasional
  actor FIN as Finance
  participant SYS as Sistem
  actor KL as Klien (di luar sistem)

  SYS->>CS: Notifikasi: transaksi memenuhi syarat tagih
  CS->>SYS: Buat Invoice Request (PO, jenis, nilai, dasar)
  opt Tagihan berbasis qty aktual / pelunasan
    SYS->>OPS: Minta konfirmasi data produksi
    OPS->>SYS: Konfirmasi qty aktual
  end
  SYS->>FIN: Masuk antrean Invoice Request
  alt Data tidak valid
    FIN->>SYS: Kembalikan + catatan
    SYS->>CS: Notifikasi revisi
  else Valid
    FIN->>SYS: Terbitkan invoice (nomor, tgl, jatuh tempo, PDF)
    SYS->>SYS: Buat deadline jatuh tempo + pengingat
    SYS->>CS: Invoice siap dikirim
    CS->>KL: Kirim via WA / email dari template
    SYS->>SYS: Catat communication_log + sent_to_client_date
  end
  KL-->>CS: Bukti transfer
  CS->>SYS: Unggah bukti, payment menunggu verifikasi
  SYS->>FIN: Antrean verifikasi
  FIN->>SYS: Verifikasi vs mutasi rekening
  SYS->>SYS: Hitung paid_amount, outstanding, status invoice
  SYS->>OPS: Jika uang muka: centang prasyarat kesiapan produksi
  SYS->>OPS: Jika pelunasan: Batch boleh Siap Diserahkan
```

### Approval berbasis matriks

Matriks dibaca dari `approval_workflows` berdasarkan jenis transaksi dan rentang nilai. Ini menerjemahkan frasa "Manager Operasional dan/atau Direktur" menjadi konfigurasi, bukan kode.

```mermaid
sequenceDiagram
  autonumber
  actor P as Pengusul (CS / Mgr Ops)
  participant AP as Approval Service
  participant CFG as approval_workflows
  actor V as Pemeriksa (Legal / Finance / Mgr Ops)
  actor A1 as Mgr Operasional
  actor A2 as Direktur

  P->>AP: Ajukan (entity, jenis, nilai, dokumen)
  AP->>CFG: Cari workflow: jenis + min_value <= nilai <= max_value
  CFG-->>AP: Langkah periksa + approver + mode
  AP->>AP: Tolak jika approver = pengusul / pemeriksa
  loop Setiap langkah periksa
    AP->>V: Minta pemeriksaan
    V->>AP: periksa_ok / revisi
  end
  alt mode = salah_satu
    AP->>A1: Minta persetujuan
    AP->>A2: Minta persetujuan
    A1-->>AP: Keputusan pertama yang masuk berlaku
  else mode = semua_berurutan
    AP->>A1: Minta persetujuan
    A1->>AP: setuju
    AP->>A2: Minta persetujuan
    A2->>AP: setuju / tolak
  end
  AP->>AP: Simpan approval_records + activity_log
  AP-->>P: Status akhir, entity lanjut ke status berikutnya
```

## Asumsi desain dan hal terbuka

Rancangan ini mengambil asumsi di bawah agar desain bisa berjalan. Setiap asumsi disimpan sebagai konfigurasi, sehingga bisa diubah tanpa migrasi skema.

| Topik | Asumsi dalam rancangan | Perlu dikonfirmasi |
| --- | --- | --- |
| Entitas tambahan | `sample_iterations`, `packaging_designs`, `product_boms`, `invoice_requests`, `readiness_checks`, `delay_reasons`, `deadline_rules` ditambahkan karena dibutuhkan alur BRD | Developer menyetujui penambahan ini |
| Toleransi ±10% | `tolerance_pct` per item PO, default 10. Selisih di dalam toleransi masuk rekonsiliasi. Selisih di luar toleransi juga masuk rekonsiliasi, ditambah approval Direktur | Perlakuan selisih di luar 10% |
| Dasar pelunasan | Pelunasan dihitung dari qty aktual yang diserahkan | Dari qty PO atau qty aktual |
| Hitungan "6 bulan" | Tanggal yang sama 6 bulan kemudian. Jika tanggal itu tidak ada, dipakai hari terakhir bulan tersebut (31 Agu → 28/29 Feb) | Konvensi Legal |
| Hari Kerja | Senin–Jumat, dikurangi `holidays` termasuk cuti bersama | Apakah cuti bersama dihitung libur. Apakah Sabtu hari kerja |
| Titik mulai 30 Hari Kerja | `ready_at` = tanggal prasyarat terakhir (dokumen, bahan, uang muka) terpenuhi, diambil otomatis dari `readiness_checks.met_at` | Konfirmasi Legal |
| Matriks approval | Mode `salah_satu` atau `semua_berurutan` per jenis transaksi dan rentang nilai | Batas nilai per approver (BRD XV.1) |
| Pengadaan | Tabel `purchase_requests` disiapkan. PO ke supplier dan penerimaan barang belum dimodelkan penuh | Ruang lingkup pengadaan (BRD XV.7) |
| Masa berlaku BPOM | Kolom `expiry_date` disediakan untuk deadline perpanjangan | Aturan perpanjangan notifikasi kosmetik yang berlaku |
| Komplain | Field dan status diusulkan di ERD 2 karena BRD belum merinci | Alur dan SLA penanganan komplain |
| Zona waktu | Semua tanggal disimpan dalam WIB (Asia/Jakarta). Scheduler berjalan 07.00 WIB | — |

Urutan kerja yang disarankan setelah dokumen ini disepakati:

1. Konfirmasi tabel asumsi di atas bersama Direktur, Legal, dan Finance.
2. Kunci skema ERD 1, ERD 5, dan ERD 2 lebih dulu, karena Tahap 1–3 pengembangan bergantung pada ketiganya.
3. Buat wireframe per dashboard berdasarkan user flow di atas.
4. Ubah 8 skenario uji BRD menjadi test case yang memeriksa guard di setiap state diagram.
