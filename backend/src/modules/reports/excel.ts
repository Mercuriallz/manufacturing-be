import ExcelJS from 'exceljs';
import type { ReportData } from './reports.types';

export interface ExcelMeta {
  title: string;
  code: string;
  generatedAt: string;
  generatedBy: string;
  filters: [string, string][];
  totalRows: number;
}

/** Bangun berkas .xlsx: sheet data (judul kolom dibekukan, filter otomatis) dan sheet "Info" (asal dan filter). */
export async function buildWorkbook(
  data: ReportData,
  meta: ExcelMeta,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Monitoring Maklon';
  wb.created = new Date();
  const ws = wb.addWorksheet(meta.code);
  ws.columns = data.columns.map((c) => ({
    header: c.label,
    key: c.key,
    width: Math.min(
      60,
      Math.max(
        c.label.length + 2,
        12,
        ...data.rows
          .slice(0, 200)
          .map((r) => String(r[c.key] ?? '').length + 2),
      ),
    ),
  }));
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1F3A5F' },
  };
  header.alignment = { vertical: 'middle', wrapText: true };
  for (const r of data.rows) {
    const out: Record<string, string | number | Date | null> = {};
    for (const c of data.columns) {
      const v = r[c.key] ?? null;
      if (
        c.type === 'date' &&
        typeof v === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(v)
      ) {
        out[c.key] = new Date(`${v}T00:00:00.000Z`);
      } else if (
        (c.type === 'money' || c.type === 'qty') &&
        typeof v === 'string'
      ) {
        // API mengirim desimal sebagai string; Excel butuh angka agar bisa dijumlahkan. Hanya untuk tampilan berkas.
        out[c.key] = Number(v);
      } else out[c.key] = v;
    }
    ws.addRow(out);
  }
  data.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.type === 'date') col.numFmt = 'dd-mm-yyyy';
    if (c.type === 'percent') col.numFmt = '0.0"%"';
    if (c.type === 'money') col.numFmt = '#,##0.00';
    if (c.type === 'qty') col.numFmt = '#,##0.###';
    if (
      c.type === 'int' ||
      c.type === 'percent' ||
      c.type === 'money' ||
      c.type === 'qty'
    )
      col.alignment = { horizontal: 'right' };
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  if (data.columns.length)
    ws.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: data.columns.length },
    };

  const info = wb.addWorksheet('Info');
  info.columns = [{ width: 22 }, { width: 70 }];
  info.addRows([
    ['Laporan', `${meta.code} · ${meta.title}`],
    ['Dibuat', meta.generatedAt],
    ['Dibuat oleh', meta.generatedBy],
    ['Jumlah baris', meta.totalRows],
    ...meta.filters,
  ]);
  info.getColumn(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
