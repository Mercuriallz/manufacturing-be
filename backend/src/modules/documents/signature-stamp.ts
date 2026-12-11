import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import * as QRCode from 'qrcode';
import { formatInTimeZone } from 'date-fns-tz';

const MARK = 'ttd-sheet=';
const PER_PAGE = 8; // 2 kolom × 4 baris
const BOX_W = 250;
const BOX_H = 140;

export interface StampInput {
  signerName: string;
  signerRoleLabel: string;
  signedAt: Date;
  reason?: string | null;
  /** PNG tanda tangan gambar tangan; kosong bila pengguna belum punya. */
  imagePng: Buffer | null;
  /** Alamat verifikasi yang dikodekan ke QR. */
  verifyUrl: string;
  token: string;
}

/** Font standar PDF hanya mengenal WinAnsi; karakter lain diganti agar penulisan tidak gagal. */
const safe = (t: string) => t.replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');

function wrap(font: PDFFont, text: string, size: number, width: number) {
  const lines: string[] = [];
  let cur = '';
  for (const w of safe(text).split(/\s+/)) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > width && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Jumlah kotak tanda tangan yang sudah ada pada lembar, dibaca dari penanda di metadata PDF. -1 bila tidak ada lembar. */
function existingBoxes(pdf: PDFDocument) {
  const kw = pdf.getKeywords() ?? '';
  const m = new RegExp(`${MARK}(\\d+)`).exec(kw);
  return m ? Number(m[1]) : -1;
}

function addSheet(pdf: PDFDocument, font: PDFFont, bold: PDFFont) {
  const page = pdf.addPage([595, 842]);
  page.drawText('LEMBAR TANDA TANGAN ELEKTRONIK', {
    x: 48,
    y: 790,
    size: 14,
    font: bold,
    color: rgb(0.1, 0.1, 0.1),
  });
  const note =
    'Dokumen ini ditandatangani secara elektronik di sistem Monitoring Maklon (tanda tangan internal, bukan tanda tangan elektronik tersertifikasi). Periksa keasliannya dengan memindai kode QR pada kotak tanda tangan.';
  wrap(font, note, 8.5, 500).forEach((l, i) =>
    page.drawText(l, {
      x: 48,
      y: 770 - i * 11,
      size: 8.5,
      font,
      color: rgb(0.35, 0.35, 0.35),
    }),
  );
  return page;
}

function drawBox(
  page: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  slot: number,
  s: StampInput,
  img: Awaited<ReturnType<PDFDocument['embedPng']>> | null,
  qr: Awaited<ReturnType<PDFDocument['embedPng']>>,
) {
  const col = slot % 2;
  const row = Math.floor(slot / 2);
  const x = 48 + col * (BOX_W + 0);
  const top = 730 - row * (BOX_H + 12);
  const y = top - BOX_H;
  page.drawRectangle({
    x,
    y,
    width: BOX_W - 10,
    height: BOX_H,
    borderColor: rgb(0.6, 0.6, 0.6),
    borderWidth: 0.8,
  });
  page.drawText('Ditandatangani secara elektronik', {
    x: x + 8,
    y: top - 14,
    size: 7,
    font,
    color: rgb(0.4, 0.4, 0.4),
  });
  if (img) {
    const scale = Math.min(110 / img.width, 44 / img.height, 1);
    page.drawImage(img, {
      x: x + 8,
      y: top - 24 - img.height * scale,
      width: img.width * scale,
      height: img.height * scale,
    });
  }
  page.drawLine({
    start: { x: x + 8, y: top - 74 },
    end: { x: x + 130, y: top - 74 },
    thickness: 0.5,
    color: rgb(0.5, 0.5, 0.5),
  });
  page.drawText(safe(s.signerName).slice(0, 34), {
    x: x + 8,
    y: top - 86,
    size: 9,
    font: bold,
  });
  page.drawText(safe(s.signerRoleLabel).slice(0, 40), {
    x: x + 8,
    y: top - 97,
    size: 7.5,
    font,
    color: rgb(0.3, 0.3, 0.3),
  });
  page.drawText(
    `${formatInTimeZone(s.signedAt, 'Asia/Jakarta', 'dd/MM/yyyy HH:mm')} WIB`,
    { x: x + 8, y: top - 107, size: 7.5, font, color: rgb(0.3, 0.3, 0.3) },
  );
  if (s.reason)
    wrap(font, `Catatan: ${s.reason}`, 6.5, 125)
      .slice(0, 2)
      .forEach((l, i) =>
        page.drawText(l, {
          x: x + 8,
          y: top - 117 - i * 8,
          size: 6.5,
          font,
          color: rgb(0.4, 0.4, 0.4),
        }),
      );
  page.drawImage(qr, { x: x + 142, y: top - 98, width: 88, height: 88 });
  page.drawText(`ID ${s.token.slice(0, 12)}`, {
    x: x + 148,
    y: top - 108,
    size: 6,
    font,
    color: rgb(0.4, 0.4, 0.4),
  });
}

/**
 * Tempelkan satu tanda tangan elektronik pada lembar tanda tangan di akhir PDF. Isi asli dokumen tidak disentuh:
 * lembar dibuat sebagai halaman baru (atau diteruskan bila dokumen sudah punya lembar), supaya tidak menimpa teks.
 */
export async function stampPdf(src: Buffer, s: StampInput): Promise<Buffer> {
  const pdf = await PDFDocument.load(src, { ignoreEncryption: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const count = existingBoxes(pdf);
  const n = count < 0 ? 0 : count;
  const slot = n % PER_PAGE;
  const page =
    count >= 0 && slot !== 0
      ? pdf.getPage(pdf.getPageCount() - 1)
      : addSheet(pdf, font, bold);
  const img = s.imagePng ? await pdf.embedPng(s.imagePng) : null;
  const qr = await pdf.embedPng(
    await QRCode.toBuffer(s.verifyUrl, { margin: 1, width: 240 }),
  );
  drawBox(page, font, bold, slot, s, img, qr);
  const kw = (pdf.getKeywords() ?? '').replace(new RegExp(`${MARK}\\d+`), '');
  pdf.setKeywords([kw.trim(), `${MARK}${n + 1}`].filter(Boolean));
  return Buffer.from(await pdf.save());
}
