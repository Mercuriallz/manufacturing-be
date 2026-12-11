import { PDFDocument } from 'pdf-lib';
import { stampPdf, StampInput } from './signature-stamp';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const input = (n: number, over: Partial<StampInput> = {}): StampInput => ({
  signerName: `Penanda ${n}`,
  signerRoleLabel: 'Direktur',
  signedAt: new Date('2026-12-11T03:00:00Z'),
  imagePng: PNG,
  verifyUrl: `https://app.test/verifikasi/token${n}`,
  token: `token${n}abcdefghijkl`,
  ...over,
});

async function blank(pages = 2) {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < pages; i++) pdf.addPage([595, 842]);
  return Buffer.from(await pdf.save());
}

describe('stampPdf', () => {
  it('menambah satu lembar tanda tangan tanpa mengubah halaman asli', async () => {
    const src = await blank(2);
    const out = await stampPdf(src, input(1));
    const pdf = await PDFDocument.load(out);
    expect(pdf.getPageCount()).toBe(3);
    expect(pdf.getKeywords()).toContain('ttd-sheet=1');
    expect(out.equals(src)).toBe(false);
  });

  it('tanda tangan berikutnya masuk ke lembar yang sama; kotak ke-9 membuka lembar baru', async () => {
    let buf: Buffer = await blank(1);
    for (let i = 1; i <= 8; i++) buf = await stampPdf(buf, input(i));
    let pdf = await PDFDocument.load(buf);
    expect(pdf.getPageCount()).toBe(2); // 1 asli + 1 lembar berisi 8 kotak
    expect(pdf.getKeywords()).toContain('ttd-sheet=8');
    buf = await stampPdf(buf, input(9));
    pdf = await PDFDocument.load(buf);
    expect(pdf.getPageCount()).toBe(3);
    expect(pdf.getKeywords()).toContain('ttd-sheet=9');
  });

  it('nama non-Latin dan catatan panjang tidak membuat pencapan gagal; tanpa gambar tetap dicap', async () => {
    const out = await stampPdf(
      await blank(1),
      input(1, {
        signerName: 'Dewi 山田 Ayu',
        reason: 'Catatan sangat panjang '.repeat(30),
        imagePng: null,
      }),
    );
    expect((await PDFDocument.load(out)).getPageCount()).toBe(2);
  });

  it('menolak berkas yang bukan PDF', async () => {
    await expect(
      stampPdf(Buffer.from('bukan pdf'), input(1)),
    ).rejects.toThrow();
  });
});
