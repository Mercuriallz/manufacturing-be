/**
 * Pembuat dokumen PDF dummy yang menyerupai dokumen aslinya (kop surat, nomor, tabel, kolom tanda tangan) untuk data demo.
 * Perusahaan dan pihak di dalamnya fiktif. Hanya dipakai skrip seed demo; tidak masuk build aplikasi.
 */
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'pdf-lib';

export interface DocCtx {
  docType: string;
  name: string;
  docNumber?: string | null;
  docDate?: string | null;
  client?: {
    name: string;
    address?: string | null;
    nib?: string | null;
    email?: string | null;
  };
  product?: {
    name: string;
    code: string;
    category?: string | null;
    shelfLife?: number | null;
    formulaRef?: string | null;
    spec?: string | null;
  };
  project?: { name: string; code: string };
  agreement?: {
    no: string;
    start?: string | null;
    end?: string | null;
    signed?: string | null;
    status: string;
    clauses: {
      ref?: string | null;
      type?: string | null;
      text?: string | null;
    }[];
  };
  po?: {
    no: string;
    type: string;
    status: string;
    total?: string | null;
    terms?: string | null;
    signed?: string | null;
    items: {
      product: string;
      qty: string;
      uom: string;
      price?: string | null;
      subtotal?: string | null;
    }[];
  };
  bpom?: {
    product: string;
    no?: string | null;
    submitted?: string | null;
    notice?: string | null;
    issued?: string | null;
    expiry?: string | null;
    status: string;
  };
  invoice?: {
    no: string;
    type: string;
    amount: string;
    issue?: string | null;
    due?: string | null;
    status: string;
    paid?: string | null;
    poNo: string;
  };
  payment?: {
    amount: string;
    date: string;
    invoiceNo: string;
    status: string;
  };
  task?: {
    title: string;
    pic?: string | null;
    start?: string | null;
    status: string;
    note?: string | null;
  };
}

const COMPANY = 'PT MAKLON KOSMETIKA NUSANTARA';
const COMPANY_ADDR =
  'Kawasan Industri Contoh Blok C-12, Cikarang, Bekasi 17530  |  Telp (021) 5550 7788';
const NAVY = rgb(0.12, 0.23, 0.37);
const GREY = rgb(0.4, 0.45, 0.5);
const MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export const tgl = (v?: string | null) => {
  if (!v) return '-';
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? v
    : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
export const rp = (v?: string | null) => {
  if (v === null || v === undefined || v === '') return '-';
  const [i, f] = String(v).split('.');
  return `Rp ${i.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${f && Number(f) ? ',' + f : ',00'}`;
};
/** Teks WinAnsi saja (Helvetica standar): karakter di luar itu diganti. */
const safe = (s: string) => s.replace(/[^\x20-\x7E -ÿ]/g, '-');

class Doc {
  pdf!: PDFDocument;
  font!: PDFFont;
  bold!: PDFFont;
  italic!: PDFFont;
  page!: PDFPage;
  y = 0;
  readonly W = 595;
  readonly H = 842;
  readonly M = 56;
  pageNo = 0;
  constructor(private readonly footer: string) {}

  static async create(footer: string) {
    const d = new Doc(footer);
    d.pdf = await PDFDocument.create();
    d.font = await d.pdf.embedFont(StandardFonts.Helvetica);
    d.bold = await d.pdf.embedFont(StandardFonts.HelveticaBold);
    d.italic = await d.pdf.embedFont(StandardFonts.HelveticaOblique);
    d.pdf.setTitle(footer);
    d.pdf.setAuthor(COMPANY);
    d.newPage(true);
    return d;
  }

  newPage(letterhead = false) {
    this.page = this.pdf.addPage([this.W, this.H]);
    this.pageNo++;
    this.y = this.H - 56;
    if (letterhead) {
      this.page.drawText(COMPANY, {
        x: this.M,
        y: this.y,
        size: 15,
        font: this.bold,
        color: NAVY,
      });
      this.y -= 14;
      this.page.drawText(safe(COMPANY_ADDR), {
        x: this.M,
        y: this.y,
        size: 8,
        font: this.font,
        color: GREY,
      });
      this.y -= 8;
      this.page.drawLine({
        start: { x: this.M, y: this.y },
        end: { x: this.W - this.M, y: this.y },
        thickness: 1.5,
        color: NAVY,
      });
      this.y -= 26;
    }
    this.page.drawText(
      safe(`${this.footer}  |  Dokumen demo, bukan dokumen asli`),
      { x: this.M, y: 28, size: 7, font: this.font, color: GREY },
    );
    this.page.drawText(`Halaman ${this.pageNo}`, {
      x: this.W - this.M - 40,
      y: 28,
      size: 7,
      font: this.font,
      color: GREY,
    });
  }
  ensure(h: number) {
    if (this.y - h < 50) this.newPage();
  }
  wrap(text: string, size: number, width: number, font = this.font) {
    const lines: string[] = [];
    for (const para of safe(text).split('\n')) {
      let line = '';
      for (const w of para.split(' ')) {
        const t = line ? `${line} ${w}` : w;
        if (font.widthOfTextAtSize(t, size) > width && line) {
          lines.push(line);
          line = w;
        } else line = t;
      }
      lines.push(line);
    }
    return lines;
  }
  title(t: string, sub?: string) {
    this.ensure(50);
    const w = this.bold.widthOfTextAtSize(safe(t), 13);
    this.page.drawText(safe(t), {
      x: (this.W - w) / 2,
      y: this.y,
      size: 13,
      font: this.bold,
    });
    this.y -= 16;
    if (sub) {
      const sw = this.font.widthOfTextAtSize(safe(sub), 10);
      this.page.drawText(safe(sub), {
        x: (this.W - sw) / 2,
        y: this.y,
        size: 10,
        font: this.font,
      });
      this.y -= 16;
    }
    this.y -= 8;
  }
  p(
    text: string,
    o: {
      size?: number;
      bold?: boolean;
      indent?: number;
      gap?: number;
      italic?: boolean;
    } = {},
  ) {
    const size = o.size ?? 10;
    const font = o.bold ? this.bold : o.italic ? this.italic : this.font;
    const width = this.W - 2 * this.M - (o.indent ?? 0);
    for (const l of this.wrap(text, size, width, font)) {
      this.ensure(size + 4);
      this.page.drawText(l, {
        x: this.M + (o.indent ?? 0),
        y: this.y,
        size,
        font,
      });
      this.y -= size + 3.5;
    }
    this.y -= o.gap ?? 4;
  }
  kv(rows: [string, string][], labelW = 130) {
    for (const [k, v] of rows) {
      const lines = this.wrap(v || '-', 10, this.W - 2 * this.M - labelW - 10);
      this.ensure(lines.length * 13 + 2);
      this.page.drawText(safe(k), {
        x: this.M,
        y: this.y,
        size: 10,
        font: this.font,
        color: GREY,
      });
      this.page.drawText(':', {
        x: this.M + labelW,
        y: this.y,
        size: 10,
        font: this.font,
      });
      for (const l of lines) {
        this.page.drawText(l, {
          x: this.M + labelW + 10,
          y: this.y,
          size: 10,
          font: this.bold,
        });
        this.y -= 13;
      }
    }
    this.y -= 6;
  }
  table(
    head: string[],
    rows: string[][],
    widths: number[],
    align: ('l' | 'r')[] = [],
  ) {
    const total = this.W - 2 * this.M;
    const sum = widths.reduce((a, b) => a + b, 0);
    const cw = widths.map((w) => (w / sum) * total);
    const drawRow = (cells: string[], bold: boolean, fill?: boolean) => {
      const wrapped = cells.map((c, i) =>
        this.wrap(c, 8.5, cw[i] - 8, bold ? this.bold : this.font),
      );
      const h = Math.max(...wrapped.map((w) => w.length)) * 11 + 8;
      this.ensure(h + 2);
      let x = this.M;
      if (fill)
        this.page.drawRectangle({
          x,
          y: this.y - h + 11,
          width: total,
          height: h,
          color: rgb(0.9, 0.93, 0.96),
        });
      wrapped.forEach((lines, i) => {
        lines.forEach((l, k) => {
          const tw = (bold ? this.bold : this.font).widthOfTextAtSize(l, 8.5);
          const tx = align[i] === 'r' ? x + cw[i] - 4 - tw : x + 4;
          this.page.drawText(l, {
            x: tx,
            y: this.y - 2 - k * 11,
            size: 8.5,
            font: bold ? this.bold : this.font,
          });
        });
        x += cw[i];
      });
      this.page.drawRectangle({
        x: this.M,
        y: this.y - h + 11,
        width: total,
        height: h,
        borderColor: rgb(0.7, 0.75, 0.8),
        borderWidth: 0.5,
      });
      this.y -= h;
    };
    drawRow(head, true, true);
    rows.forEach((r) => drawRow(r, false));
    this.y -= 10;
  }
  signatures(left: [string, string], right: [string, string], signed = false) {
    this.ensure(110);
    const colW = (this.W - 2 * this.M) / 2;
    [left, right].forEach(([role, who], i) => {
      const x = this.M + i * colW;
      this.page.drawText(safe(role), {
        x,
        y: this.y,
        size: 10,
        font: this.font,
      });
      if (signed) {
        this.page.drawText(safe(who.split(' ')[0] + ' (ttd)'), {
          x: x + 8,
          y: this.y - 42,
          size: 16,
          font: this.italic,
          color: rgb(0.1, 0.2, 0.6),
        });
        this.page.drawEllipse({
          x: x + 55,
          y: this.y - 38,
          xScale: 52,
          yScale: 18,
          borderColor: rgb(0.1, 0.2, 0.6),
          borderWidth: 0.7,
          opacity: 0.5,
        });
      }
      this.page.drawLine({
        start: { x, y: this.y - 62 },
        end: { x: x + 150, y: this.y - 62 },
        thickness: 0.6,
      });
      this.page.drawText(safe(who), {
        x,
        y: this.y - 74,
        size: 10,
        font: this.bold,
      });
    });
    this.y -= 92;
  }
  async save() {
    return this.pdf.save();
  }
}

const num = (c: DocCtx, prefix: string) =>
  c.docNumber ||
  `${prefix}/${(c.docDate ?? '2026-12-01').slice(0, 4)}/${String((Math.abs(hash(c.name)) % 900) + 100)}`;
const hash = (s: string) =>
  [...s].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) | 0, 7);
const place = (c: DocCtx) =>
  `Bekasi, ${tgl(c.docDate ?? new Date().toISOString().slice(0, 10))}`;

async function beritaAcaraSampel(c: DocCtx) {
  const d = await Doc.create(c.name);
  d.title('BERITA ACARA PERSETUJUAN SAMPEL', `Nomor: ${num(c, 'BA-SMP')}`);
  d.p(
    `Pada hari ini, ${tgl(c.docDate)}, yang bertanda tangan di bawah ini menyatakan bahwa sampel produk berikut telah diuji, dievaluasi, dan DISETUJUI oleh klien untuk dilanjutkan ke tahap berikutnya.`,
    { gap: 8 },
  );
  d.kv([
    ['Klien', c.client?.name ?? '-'],
    ['Produk', c.product?.name ?? '-'],
    ['Kode produk', c.product?.code ?? '-'],
    ['Kategori', c.product?.category ?? '-'],
    ['Referensi formula', c.product?.formulaRef ?? '-'],
    [
      'Masa simpan',
      c.product?.shelfLife ? `${c.product.shelfLife} bulan` : '-',
    ],
  ]);
  d.p('Hasil evaluasi sampel', { bold: true });
  d.table(
    ['No', 'Parameter', 'Hasil', 'Keterangan'],
    [
      ['1', 'Aroma', 'Sesuai', 'Sesuai permintaan klien'],
      ['2', 'Warna', 'Sesuai', 'Homogen'],
      ['3', 'Tekstur / viskositas', 'Sesuai', 'Dalam rentang spesifikasi'],
      ['4', 'pH', '5,5 (standar 5,0-6,0)', 'Memenuhi'],
      ['5', 'Uji stabilitas awal', 'Lulus', 'Tidak ada pemisahan fase'],
    ],
    [1, 4, 4, 5],
  );
  d.p(
    'Dengan ditandatanganinya berita acara ini, klien menyetujui sampel sebagai acuan produksi. Perubahan formula atau spesifikasi setelah ini dilakukan melalui kesepakatan tertulis.',
  );
  d.p(place(c), { gap: 10 });
  d.signatures(
    ['Pihak Klien', c.client?.name ?? 'Perwakilan Klien'],
    ['Pihak Pabrik', 'Manager Operasional'],
    true,
  );
  return d.save();
}

async function perjanjian(c: DocCtx) {
  const a = c.agreement;
  const d = await Doc.create(c.name);
  d.title(
    'PERJANJIAN KERJA SAMA MAKLON KOSMETIK',
    `Nomor: ${a?.no ?? num(c, 'PKS')}`,
  );
  const signedTxt = a?.signed
    ? `pada tanggal ${tgl(a.signed)}`
    : 'pada tanggal yang tercantum di bagian akhir';
  d.p(`Perjanjian ini dibuat ${signedTxt} oleh dan antara:`, { gap: 6 });
  d.p(
    `1. ${COMPANY}, berkedudukan di Cikarang, Bekasi, selanjutnya disebut "PIHAK PERTAMA" (pabrik).`,
    { indent: 10 },
  );
  d.p(
    `2. ${c.client?.name ?? 'Klien'}${c.client?.address ? `, beralamat di ${c.client.address}` : ''}, selanjutnya disebut "PIHAK KEDUA" (pemilik merek).`,
    { indent: 10, gap: 8 },
  );
  d.kv([
    ['Proyek', c.project?.name ?? '-'],
    ['Masa berlaku', `${tgl(a?.start)} s.d. ${tgl(a?.end)}`],
    [
      'Status dokumen',
      a?.status === 'ditandatangani'
        ? 'Ditandatangani'
        : a?.status === 'draft'
          ? 'Draf'
          : (a?.status ?? '-'),
    ],
  ]);
  d.p('Para pihak sepakat mengikatkan diri dalam ketentuan berikut:', {
    gap: 6,
  });
  const clauses = a?.clauses?.length
    ? a.clauses
    : [
        {
          ref: 'Pasal 1',
          type: 'ruang lingkup',
          text: 'PIHAK PERTAMA memproduksi produk kosmetik sesuai formula dan spesifikasi yang disetujui PIHAK KEDUA.',
        },
      ];
  clauses.forEach((cl, i) => {
    d.p(
      `${cl.ref ?? `Pasal ${i + 1}`}${cl.type ? ` - ${cl.type[0].toUpperCase()}${cl.type.slice(1)}` : ''}`,
      { bold: true, gap: 1 },
    );
    d.p(cl.text ?? 'Ketentuan sebagaimana disepakati para pihak.', {
      indent: 10,
    });
  });
  d.p('Pasal Penutup', { bold: true, gap: 1 });
  d.p(
    'Hal-hal yang belum diatur dalam perjanjian ini akan dibicarakan secara musyawarah dan dituangkan dalam addendum yang merupakan satu kesatuan dengan perjanjian ini. Perjanjian dibuat rangkap dua bermaterai cukup.',
    { indent: 10, gap: 10 },
  );
  d.p(place(c), { gap: 8 });
  d.signatures(
    ['PIHAK PERTAMA', 'Direktur Utama'],
    ['PIHAK KEDUA', c.client?.name ?? 'Klien'],
    a?.status === 'ditandatangani',
  );
  return d.save();
}

async function purchaseOrder(c: DocCtx, signedCopy: boolean) {
  const po = c.po;
  const d = await Doc.create(c.name);
  const label =
    po?.type === 'induk'
      ? 'PURCHASE ORDER INDUK'
      : po?.type === 'parsial'
        ? 'PURCHASE ORDER PRODUKSI PARSIAL'
        : 'PURCHASE ORDER PRODUKSI';
  d.title(label, `Nomor: ${po?.no ?? num(c, 'PO')}`);
  d.kv([
    ['Kepada', COMPANY],
    ['Dari (klien)', c.client?.name ?? '-'],
    ['Alamat klien', c.client?.address ?? '-'],
    ['Tanggal PO', tgl(c.docDate)],
    ['Termin pembayaran', po?.terms ?? '-'],
  ]);
  d.p('Mohon diproduksi barang-barang berikut:', { gap: 6 });
  const rows = (po?.items ?? []).map((it, i) => [
    String(i + 1),
    it.product,
    `${it.qty} ${it.uom}`,
    rp(it.price),
    rp(it.subtotal),
  ]);
  d.table(
    ['No', 'Produk', 'Jumlah', 'Harga satuan', 'Subtotal'],
    rows.length ? rows : [['1', c.product?.name ?? '-', '-', '-', '-']],
    [1, 6, 3, 3, 3],
    ['l', 'l', 'r', 'r', 'r'],
  );
  d.p(`Total nilai PO: ${rp(po?.total)}`, { bold: true, gap: 8 });
  d.p(
    'Catatan: toleransi jumlah produksi sesuai perjanjian. Jadwal produksi mengikuti kesiapan bahan dan persetujuan sampel. Pembayaran dan serah terima mengikuti perjanjian kerja sama yang berlaku.',
    { size: 9, gap: 10 },
  );
  d.p(place(c), { gap: 8 });
  d.signatures(
    ['Disetujui oleh klien', c.client?.name ?? 'Klien'],
    ['Diterima oleh pabrik', 'Customer Service'],
    signedCopy,
  );
  return d.save();
}

async function bpomDoc(c: DocCtx) {
  const b = c.bpom;
  const d = await Doc.create(c.name);
  d.title(
    'LEMBAR PENGAJUAN NOTIFIKASI KOSMETIK',
    'Dokumen pendukung pengurusan notifikasi BPOM',
  );
  d.kv(
    [
      ['Produk', b?.product ?? c.product?.name ?? '-'],
      ['Pemohon (pemilik merek)', c.client?.name ?? '-'],
      ['Nomor notifikasi', b?.no ?? 'Belum terbit'],
      ['Tanggal pengajuan', tgl(b?.submitted)],
      ['Tanggal pemberitahuan', tgl(b?.notice)],
      ['Tanggal terbit (pada dokumen)', tgl(b?.issued)],
      ['Berlaku s.d.', tgl(b?.expiry)],
      ['Status', b?.status ?? '-'],
    ],
    160,
  );
  d.p('Kelengkapan dokumen', { bold: true });
  d.table(
    ['No', 'Dokumen', 'Status'],
    [
      ['1', 'Formula lengkap dan fungsi bahan', 'Lengkap'],
      ['2', 'Cara pembuatan dan CPKB pabrik', 'Lengkap'],
      ['3', 'Desain kemasan dan penandaan', 'Lengkap'],
      ['4', 'Hasil uji mikrobiologi dan cemaran logam berat', 'Lengkap'],
      ['5', 'Surat pernyataan pemilik merek', 'Lengkap'],
    ],
    [1, 8, 3],
  );
  d.p(
    'Catatan penting: tanggal pemberitahuan menjadi dasar penghitungan tenggat produksi pertama, bukan tanggal terbit.',
    { italic: true, size: 9 },
  );
  return d.save();
}

async function buktiTugas(c: DocCtx) {
  const t = c.task;
  const d = await Doc.create(c.name);
  d.title('LAPORAN BUKTI PELAKSANAAN TUGAS', `Nomor: ${num(c, 'BKT')}`);
  d.kv([
    ['Tugas', t?.title ?? c.name],
    ['PIC pelaksana', t?.pic ?? '-'],
    ['Tanggal mulai', tgl(t?.start)],
    ['Tanggal laporan', tgl(c.docDate)],
    ['Status tugas', t?.status ?? '-'],
  ]);
  d.p('Ringkasan pelaksanaan', { bold: true });
  d.p(
    `Kegiatan "${t?.title ?? c.name}" telah dilaksanakan sesuai instruksi kerja. Seluruh langkah dicatat dan hasilnya dilampirkan sebagai bukti penyelesaian tugas.`,
    { gap: 8 },
  );
  d.table(
    ['No', 'Langkah', 'Hasil'],
    [
      ['1', 'Persiapan bahan dan alat', 'Selesai'],
      ['2', 'Pelaksanaan kegiatan', 'Selesai'],
      ['3', 'Pemeriksaan hasil', 'Sesuai standar'],
      ['4', 'Pencatatan dan pelaporan', 'Selesai'],
    ],
    [1, 7, 4],
  );
  d.p(place(c), { gap: 8 });
  d.signatures(
    ['Pelaksana', t?.pic ?? 'PIC'],
    ['Mengetahui', 'Manager Operasional'],
    true,
  );
  return d.save();
}

async function dokumenKlien(c: DocCtx) {
  const d = await Doc.create(c.name);
  const npwp = c.name.toLowerCase().includes('npwp');
  d.title(
    npwp
      ? 'KARTU NOMOR POKOK WAJIB PAJAK (SALINAN)'
      : 'NOMOR INDUK BERUSAHA (SALINAN)',
    'Salinan dokumen legalitas klien',
  );
  d.kv(
    [
      ['Nama pelaku usaha', c.client?.name ?? '-'],
      [npwp ? 'NPWP' : 'NIB', c.client?.nib ?? '9100000000000'],
      ['Alamat', c.client?.address ?? '-'],
      ['Email', c.client?.email ?? '-'],
      ['Tanggal terbit', tgl(c.docDate)],
      ['Bidang usaha', 'Industri kosmetik / perdagangan produk kosmetik'],
    ],
    140,
  );
  d.p(
    'Salinan ini dikumpulkan pada tahap intake klien sebagai kelengkapan legalitas sebelum penyusunan perjanjian kerja sama.',
    { italic: true, size: 9 },
  );
  return d.save();
}

async function dokumenProduk(c: DocCtx) {
  const p = c.product;
  const d = await Doc.create(c.name);
  d.title('SPESIFIKASI PRODUK', `Kode: ${p?.code ?? '-'}`);
  d.kv([
    ['Nama produk', p?.name ?? '-'],
    ['Klien', c.client?.name ?? '-'],
    ['Kategori', p?.category ?? '-'],
    ['Referensi formula', p?.formulaRef ?? '-'],
    ['Masa simpan', p?.shelfLife ? `${p.shelfLife} bulan` : '-'],
  ]);
  d.p('Parameter mutu', { bold: true });
  d.table(
    ['Parameter', 'Spesifikasi', 'Metode'],
    [
      ['Penampilan', 'Sesuai standar sampel', 'Organoleptik'],
      ['pH', '5,0 - 6,5', 'pH meter'],
      ['Viskositas', '2.000 - 8.000 cP', 'Viskometer'],
      ['Cemaran mikroba (ALT)', '< 1.000 koloni/g', 'Cawan tuang'],
      ['Logam berat (Pb)', '< 20 ppm', 'AAS'],
    ],
    [4, 4, 3],
  );
  d.p(
    p?.spec ??
      'Produk dibuat sesuai formula yang disetujui klien dan standar CPKB.',
    { size: 9, italic: true },
  );
  return d.save();
}

async function generic(c: DocCtx) {
  const d = await Doc.create(c.name);
  d.title(c.name.toUpperCase(), `Nomor: ${num(c, 'DOK')}`);
  d.kv([
    ['Klien', c.client?.name ?? '-'],
    ['Proyek', c.project?.name ?? '-'],
    ['Tanggal', tgl(c.docDate)],
  ]);
  d.p(
    'Dokumen ini adalah contoh lampiran untuk keperluan demonstrasi aplikasi. Isinya meniru format dokumen sebenarnya agar alur unggah, pencarian, dan unduh dapat dicoba.',
  );
  return d.save();
}

const INVOICE_LABEL: Record<string, string> = {
  deposit: 'Deposit PO Induk',
  uang_muka: 'Uang muka produksi',
  pelunasan: 'Pelunasan produksi',
  bpom: 'Pengurusan Notifikasi BPOM',
  stabilitas: 'Uji stabilitas',
  desain: 'Desain kemasan',
  kirim: 'Biaya pengiriman',
  reimburse: 'Penggantian biaya',
};

async function invoiceDoc(c: DocCtx) {
  const v = c.invoice;
  const d = await Doc.create(c.name);
  d.title('INVOICE', `Nomor: ${v?.no ?? '-'}`);
  d.kv([
    ['Ditagihkan kepada', c.client?.name ?? '-'],
    ['Alamat', c.client?.address ?? '-'],
    ['Nomor PO', v?.poNo ?? '-'],
    ['Tanggal terbit', tgl(v?.issue)],
    ['Jatuh tempo', tgl(v?.due)],
  ]);
  d.table(
    ['No', 'Keterangan', 'Jumlah'],
    [
      [
        '1',
        `${INVOICE_LABEL[v?.type ?? ''] ?? v?.type ?? 'Tagihan'} (PO ${v?.poNo ?? '-'})`,
        rp(v?.amount),
      ],
    ],
    [1, 8, 3],
    ['l', 'l', 'r'],
  );
  d.p(`Total tagihan: ${rp(v?.amount)}`, { bold: true, gap: 4 });
  if (v?.paid && Number(v.paid) > 0)
    d.p(`Telah dibayar: ${rp(v.paid)}`, { gap: 4 });
  d.p(
    'Pembayaran ditransfer ke rekening PT Maklon Kosmetika Nusantara: Bank Contoh 000-123-4567 (rekening fiktif untuk data demo). Mohon cantumkan nomor invoice pada berita transfer.',
    { size: 9, gap: 10 },
  );
  d.p(place(c), { gap: 8 });
  d.signatures(
    ['Diterbitkan oleh', 'Finance'],
    ['Diterima oleh', c.client?.name ?? 'Klien'],
    true,
  );
  return d.save();
}

async function buktiTransfer(c: DocCtx) {
  const p = c.payment;
  const d = await Doc.create(c.name);
  d.title('BUKTI TRANSFER', 'Salinan bukti pembayaran dari klien');
  d.kv([
    ['Pengirim', c.client?.name ?? '-'],
    ['Penerima', COMPANY],
    ['Tanggal transfer', tgl(p?.date)],
    ['Nominal', rp(p?.amount)],
    ['Berita transfer', `Pembayaran ${p?.invoiceNo ?? '-'}`],
    ['Status transaksi', 'Berhasil'],
  ]);
  d.p(
    'Bukti ini diunggah sebagai lampiran pembayaran dan diperiksa Finance terhadap mutasi rekening sebelum diverifikasi.',
    { size: 9, italic: true },
  );
  return d.save();
}

export async function renderDocument(c: DocCtx): Promise<Uint8Array> {
  switch (c.docType) {
    case 'berita_acara_sampel':
      return beritaAcaraSampel(c);
    case 'perjanjian':
      return perjanjian(c);
    case 'po_bertanda_tangan':
      return purchaseOrder(c, true);
    case 'po':
      return purchaseOrder(c, false);
    case 'dokumen_bpom':
      return bpomDoc(c);
    case 'bukti':
    case 'bukti_tugas':
      return buktiTugas(c);
    case 'invoice':
      return invoiceDoc(c);
    case 'bukti_transfer':
      return buktiTransfer(c);
    case 'dokumen_klien':
      return dokumenKlien(c);
    case 'dokumen_produk':
      return dokumenProduk(c);
    default:
      return generic(c);
  }
}
