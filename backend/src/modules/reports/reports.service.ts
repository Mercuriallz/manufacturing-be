import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { formatInTimeZone } from 'date-fns-tz';
import { Prisma } from '../../generated/prisma/client';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { buildWorkbook } from './excel';
import { PENDING_REPORTS, RAW_TABLES, REPORTS } from './reports.catalog';
import type { ReportFilterDto } from './reports.dto';
import type { Cell, ReportData, Row } from './reports.types';

const TZ = 'Asia/Jakarta';
const EXPORT_LIMIT = 50_000;
const day = (d: Date | null | undefined) =>
  d ? d.toISOString().slice(0, 10) : null;
const DAY_MS = 86_400_000;
const CLOSED = ['selesai', 'batal'];
const PARTY_LABEL: Record<string, string> = {
  klien: 'Klien',
  perusahaan: 'Perusahaan',
  eksternal: 'Eksternal',
};
const TASK_STATUS_LABEL: Record<string, string> = {
  belum: 'Belum dimulai',
  proses: 'Dalam proses',
  menunggu_klien: 'Menunggu klien',
  menunggu_internal: 'Menunggu internal',
  revisi: 'Revisi',
  selesai: 'Selesai',
  batal: 'Dibatalkan',
};
const SAMPLE_LABEL: Record<string, string> = {
  belum: 'Belum dimulai',
  pengembangan: 'Dalam pengembangan',
  siap: 'Sampel siap',
  menunggu: 'Menunggu tanggapan klien',
  revisi: 'Perlu revisi',
  disetujui: 'Disetujui',
  batal: 'Dibatalkan',
};
const BPOM_LABEL: Record<string, string> = {
  persiapan: 'Persiapan dokumen',
  siap: 'Siap diajukan',
  diajukan: 'Dalam pengajuan',
  perbaikan: 'Perlu perbaikan',
  menunggu_dok: 'Menunggu dokumen tambahan',
  terbit: 'Diterbitkan',
  tidak_lanjut: 'Tidak dilanjutkan',
  khusus: 'Penanganan khusus',
};
const PO_LABEL: Record<string, string> = {
  draft: 'Draft',
  verifikasi: 'Verifikasi Legal & Ops',
  menunggu_approval: 'Menunggu approval Direktur',
  menunggu_ttd_klien: 'Menunggu TTD klien',
  aktif: 'Aktif',
  dalam_pembatalan: 'Dalam pembatalan',
  selesai: 'Selesai',
  batal: 'Batal',
};
const DEADLINE_LABEL: Record<string, string> = {
  berjalan: 'Berjalan',
  terpenuhi: 'Terpenuhi',
  terlewat: 'Terlewat',
  dibatalkan: 'Dibatalkan',
};
const ENTITY_LABEL: Record<string, string> = {
  clients: 'Klien',
  products: 'Produk',
  projects: 'Proyek',
  agreements: 'Perjanjian',
  bpom_notifications: 'Notifikasi BPOM',
  purchase_orders: 'Purchase Order',
};

/** Konversi nilai mentah Prisma (bigint, Date, Decimal) menjadi sel Excel/JSON yang aman. */
function toCell(v: unknown): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'Ya' : 'Tidak';
  if (Prisma.Decimal.isDecimal(v)) return v.toString(); // Decimal tetap string (aturan emas #9)
  return JSON.stringify(v);
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly activity: ActivityLogService,
  ) {}

  catalog(user: AuthUser) {
    return {
      data: REPORTS.filter((r) => r.roles.some((x) => user.roles.includes(x))),
      pending: PENDING_REPORTS,
    };
  }

  private def(code: string, user: AuthUser) {
    const def = REPORTS.find((r) => r.code === code);
    if (!def) throw new NotFoundException('Laporan tidak ditemukan.');
    if (!def.roles.some((x) => user.roles.includes(x)))
      throw new ForbiddenException('Anda tidak berhak membuka laporan ini.');
    return def;
  }

  async preview(
    code: string,
    f: ReportFilterDto,
    page: { page: number; pageSize: number },
    user: AuthUser,
  ) {
    const def = this.def(code, user);
    const data = await this.build(code, f, user);
    const start = (page.page - 1) * page.pageSize;
    return {
      code,
      name: def.name,
      columns: data.columns,
      rows: data.rows.slice(start, start + page.pageSize),
      meta: {
        page: page.page,
        pageSize: page.pageSize,
        total: data.rows.length,
      },
    };
  }

  async export(code: string, f: ReportFilterDto, user: AuthUser) {
    const def = this.def(code, user);
    const data = await this.build(code, f, user);
    if (data.rows.length > EXPORT_LIMIT)
      throw new BadRequestException(
        `Data terlalu besar untuk satu berkas (${data.rows.length} baris). Persempit filter.`,
      );
    const now = this.clock.now();
    const filters = Object.entries(f)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => [k, String(v)] as [string, string]);
    await this.activity.record({
      entityType: 'reports',
      entityId: 0n,
      action: 'report.exported',
      note: `${code} ${def.name}: ${data.rows.length} baris`,
      after: { code, filters: f, rows: data.rows.length },
    });
    const file = await buildWorkbook(data, {
      title: def.name,
      code,
      generatedAt: formatInTimeZone(now, TZ, 'dd-MM-yyyy HH:mm') + ' WIB',
      generatedBy: user.name,
      filters,
      totalRows: data.rows.length,
    });
    return {
      file,
      filename: `laporan-${code.toLowerCase()}-${formatInTimeZone(now, TZ, 'yyyyMMdd')}.xlsx`,
    };
  }

  private build(code: string, f: ReportFilterDto, user: AuthUser) {
    switch (code) {
      case 'RP-01':
        return this.delays(f, user);
      case 'RP-02':
        return this.picPerformance(f);
      case 'RP-03':
        return this.productStatus(f);
      case 'RP-04':
        return this.deadlines(f);
      default:
        return this.raw(f);
    }
  }

  /** Kode/nomor tampilan entitas polimorfik (tugas dan deadline menunjuk entitas lewat jenis + id). */
  private async labels(pairs: { entityType: string; entityId: bigint }[]) {
    const db = this.prisma.client;
    const ids = (t: string) => [
      ...new Set(
        pairs.filter((p) => p.entityType === t).map((p) => p.entityId),
      ),
    ];
    const where = (t: string) => ({ id: { in: ids(t) } });
    const [clients, products, projects, agreements, bpom, pos] =
      await Promise.all([
        db.client.findMany({
          where: where('clients'),
          select: { id: true, clientCode: true },
        }),
        db.product.findMany({
          where: where('products'),
          select: { id: true, productCode: true },
        }),
        db.project.findMany({
          where: where('projects'),
          select: { id: true, projectCode: true },
        }),
        db.agreement.findMany({
          where: where('agreements'),
          select: { id: true, agreementNo: true },
        }),
        db.bpomNotification.findMany({
          where: where('bpom_notifications'),
          select: { id: true, notificationNo: true },
        }),
        db.purchaseOrder.findMany({
          where: where('purchase_orders'),
          select: { id: true, poNo: true },
        }),
      ]);
    const m = new Map<string, string>();
    clients.forEach((x) => m.set(`clients:${x.id}`, x.clientCode));
    products.forEach((x) => m.set(`products:${x.id}`, x.productCode));
    projects.forEach((x) => m.set(`projects:${x.id}`, x.projectCode));
    agreements.forEach((x) => m.set(`agreements:${x.id}`, x.agreementNo));
    bpom.forEach((x) =>
      m.set(`bpom_notifications:${x.id}`, x.notificationNo ?? `#${x.id}`),
    );
    pos.forEach((x) => m.set(`purchase_orders:${x.id}`, x.poNo));
    return (t: string, id: bigint) =>
      `${ENTITY_LABEL[t] ?? t} ${m.get(`${t}:${id}`) ?? `#${id}`}`;
  }

  private dateRange(f: ReportFilterDto) {
    const r: { gte?: Date; lte?: Date } = {};
    if (f.from) r.gte = new Date(`${f.from}T00:00:00.000Z`);
    if (f.to) r.lte = new Date(`${f.to}T00:00:00.000Z`);
    return Object.keys(r).length ? r : undefined;
  }

  // RP-01 ───────────────────────────────────────────────
  private async delays(
    f: ReportFilterDto,
    user: AuthUser,
  ): Promise<ReportData> {
    const sees_all = user.roles.some((r) => r === 'DIR' || r === 'OPS');
    const today = this.clock.today();
    const tasks = await this.prisma.client.task.findMany({
      where: {
        status: { notIn: CLOSED },
        OR: [
          { isOverdue: true },
          { status: { in: ['menunggu_klien', 'menunggu_internal', 'revisi'] } },
        ],
        // cakupan di level query (aturan emas #10): selain Direktur/Ops hanya tugas miliknya
        ...(sees_all ? {} : { picUserId: user.id }),
        ...(f.picUserId && sees_all ? { picUserId: BigInt(f.picUserId) } : {}),
        ...(this.dateRange(f) ? { startDate: this.dateRange(f) } : {}),
        ...(f.party === 'belum'
          ? { delayReasonId: null }
          : f.party
            ? { delayReason: { party: f.party } }
            : {}),
      },
      include: {
        picUser: { select: { name: true } },
        deadline: {
          select: { dueDate: true, rule: { select: { name: true } } },
        },
        delayReason: { select: { name: true, party: true } },
      },
      orderBy: [{ id: 'asc' }],
      take: EXPORT_LIMIT + 1,
    });
    const label = await this.labels(tasks);
    const rows: Row[] = tasks.map((t) => {
      const due = t.deadline?.dueDate ?? null;
      const late =
        due && due < today
          ? Math.round((today.getTime() - due.getTime()) / DAY_MS)
          : 0;
      return {
        id: String(t.id),
        title: t.title,
        entity: label(t.entityType, t.entityId),
        pic: t.picUser?.name ?? null,
        status: TASK_STATUS_LABEL[t.status] ?? t.status,
        overdue: t.isOverdue ? 'Ya' : 'Tidak',
        startDate: day(t.startDate),
        rule: t.deadline?.rule.name ?? null,
        dueDate: day(due),
        daysLate: late,
        reason: t.delayReason?.name ?? null,
        party: t.delayReason
          ? (PARTY_LABEL[t.delayReason.party] ?? t.delayReason.party)
          : 'Belum dicatat',
        note: t.delayNote,
      };
    });
    return {
      columns: [
        { key: 'id', label: 'No. tugas' },
        { key: 'title', label: 'Tugas' },
        { key: 'entity', label: 'Terkait' },
        { key: 'pic', label: 'PIC' },
        { key: 'status', label: 'Status' },
        { key: 'overdue', label: 'Terlambat' },
        { key: 'startDate', label: 'Tanggal mulai', type: 'date' },
        { key: 'rule', label: 'Deadline' },
        { key: 'dueDate', label: 'Jatuh tempo', type: 'date' },
        { key: 'daysLate', label: 'Hari terlambat', type: 'int' },
        { key: 'reason', label: 'Penyebab' },
        { key: 'party', label: 'Pihak penyebab' },
        { key: 'note', label: 'Catatan penyebab' },
      ],
      rows,
    };
  }

  // RP-02 ───────────────────────────────────────────────
  private async picPerformance(f: ReportFilterDto): Promise<ReportData> {
    const tasks = await this.prisma.client.task.findMany({
      where: {
        status: { not: 'batal' },
        picUserId: { not: null },
        ...(this.dateRange(f) ? { startDate: this.dateRange(f) } : {}),
      },
      select: {
        picUserId: true,
        status: true,
        isOverdue: true,
        completedAt: true,
        picUser: { select: { name: true } },
        deadline: { select: { dueDate: true } },
      },
    });
    const by = new Map<
      string,
      {
        name: string;
        total: number;
        onTime: number;
        late: number;
        noDl: number;
        open: number;
        overdue: number;
      }
    >();
    for (const t of tasks) {
      const k = String(t.picUserId);
      const a = by.get(k) ?? {
        name: t.picUser?.name ?? `#${k}`,
        total: 0,
        onTime: 0,
        late: 0,
        noDl: 0,
        open: 0,
        overdue: 0,
      };
      a.total++;
      if (t.status === 'selesai') {
        if (!t.deadline) a.noDl++;
        else {
          const done = t.completedAt
            ? formatInTimeZone(t.completedAt, TZ, 'yyyy-MM-dd')
            : null;
          if (done && done <= day(t.deadline.dueDate)!) a.onTime++;
          else a.late++;
        }
      } else {
        a.open++;
        if (t.isOverdue) a.overdue++;
      }
      by.set(k, a);
    }
    const rows: Row[] = [...by.values()]
      .sort((x, y) => x.name.localeCompare(y.name))
      .map((a) => {
        const judged = a.onTime + a.late;
        return {
          pic: a.name,
          total: a.total,
          onTime: a.onTime,
          late: a.late,
          noDl: a.noDl,
          open: a.open,
          overdue: a.overdue,
          pct: judged ? Math.round((a.onTime / judged) * 1000) / 10 : null,
        };
      });
    return {
      columns: [
        { key: 'pic', label: 'PIC' },
        { key: 'total', label: 'Total tugas', type: 'int' },
        { key: 'onTime', label: 'Selesai tepat waktu', type: 'int' },
        { key: 'late', label: 'Selesai terlambat', type: 'int' },
        { key: 'noDl', label: 'Selesai tanpa deadline', type: 'int' },
        { key: 'open', label: 'Masih berjalan', type: 'int' },
        { key: 'overdue', label: 'Terlambat (berjalan)', type: 'int' },
        { key: 'pct', label: '% tepat waktu', type: 'percent' },
      ],
      rows,
    };
  }

  // RP-03 ───────────────────────────────────────────────
  private async productStatus(f: ReportFilterDto): Promise<ReportData> {
    const products = await this.prisma.client.product.findMany({
      where: {
        ...(f.clientId ? { clientId: BigInt(f.clientId) } : {}),
        ...(f.status ? { sampleStatus: f.status } : {}),
      },
      include: {
        client: { select: { legalName: true } },
        activeBpom: {
          select: { status: true, notificationNo: true, expiryDate: true },
        },
        projectProductsByProduct: {
          include: { project: { select: { projectCode: true, name: true } } },
        },
        purchaseOrderItemsByProduct: {
          include: { po: { select: { poNo: true, status: true } } },
        },
      },
      orderBy: { id: 'asc' },
      take: EXPORT_LIMIT + 1,
    });
    const rows: Row[] = products.map((p) => {
      const pos = new Map(
        p.purchaseOrderItemsByProduct.map((i) => [i.po.poNo, i.po.status]),
      );
      return {
        code: p.productCode,
        name: p.name,
        client: p.client.legalName,
        sample: SAMPLE_LABEL[p.sampleStatus] ?? p.sampleStatus,
        bpom: p.activeBpom
          ? (BPOM_LABEL[p.activeBpom.status] ?? p.activeBpom.status)
          : null,
        bpomNo: p.activeBpom?.notificationNo ?? null,
        bpomExpiry: day(p.activeBpom?.expiryDate),
        projects:
          p.projectProductsByProduct
            .map((x) => `${x.project.projectCode} ${x.project.name}`)
            .join('; ') || null,
        pos:
          [...pos]
            .map(([no, st]) => `${no} (${PO_LABEL[st] ?? st})`)
            .join('; ') || null,
      };
    });
    return {
      columns: [
        { key: 'code', label: 'Kode produk' },
        { key: 'name', label: 'Produk' },
        { key: 'client', label: 'Klien' },
        { key: 'sample', label: 'Status sampel' },
        { key: 'bpom', label: 'Status BPOM' },
        { key: 'bpomNo', label: 'No. Notifikasi BPOM' },
        { key: 'bpomExpiry', label: 'BPOM berlaku s.d.', type: 'date' },
        { key: 'projects', label: 'Proyek' },
        { key: 'pos', label: 'PO terkait (status)' },
      ],
      rows,
    };
  }

  // RP-04 ───────────────────────────────────────────────
  private async deadlines(f: ReportFilterDto): Promise<ReportData> {
    const today = this.clock.today();
    const list = await this.prisma.client.deadline.findMany({
      where: {
        status: f.status ?? { in: ['berjalan', 'terlewat'] },
        ...(this.dateRange(f) ? { dueDate: this.dateRange(f) } : {}),
      },
      include: {
        rule: {
          select: {
            code: true,
            name: true,
            kind: true,
            defaultArticleRef: true,
          },
        },
        clause: { select: { articleRef: true } },
      },
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
      take: EXPORT_LIMIT + 1,
    });
    const label = await this.labels(list);
    const rows: Row[] = list.map((d) => ({
      rule: `${d.rule.code} ${d.rule.name}`,
      kind: d.rule.kind === 'sla' ? 'SLA internal' : 'Kontraktual',
      entity: label(d.entityType, d.entityId),
      article: d.clause?.articleRef ?? d.rule.defaultArticleRef ?? null,
      eventDate: day(d.eventDate),
      dueDate: day(d.dueDate),
      daysLeft: Math.round((d.dueDate.getTime() - today.getTime()) / DAY_MS),
      status: DEADLINE_LABEL[d.status] ?? d.status,
    }));
    return {
      columns: [
        { key: 'rule', label: 'Aturan' },
        { key: 'kind', label: 'Jenis' },
        { key: 'entity', label: 'Terkait' },
        { key: 'article', label: 'Pasal sumber' },
        { key: 'eventDate', label: 'Tanggal peristiwa', type: 'date' },
        { key: 'dueDate', label: 'Jatuh tempo', type: 'date' },
        {
          key: 'daysLeft',
          label: 'Sisa hari (negatif = terlewat)',
          type: 'int',
        },
        { key: 'status', label: 'Status' },
      ],
      rows,
    };
  }

  // RP-10 ───────────────────────────────────────────────
  private async raw(f: ReportFilterDto): Promise<ReportData> {
    const table = f.table;
    if (!table || !RAW_TABLES.includes(table))
      throw new BadRequestException('Pilih tabel yang akan diekspor.');
    const model = (
      {
        clients: 'client',
        products: 'product',
        projects: 'project',
        agreements: 'agreement',
        bpom_notifications: 'bpomNotification',
        purchase_orders: 'purchaseOrder',
        purchase_order_items: 'purchaseOrderItem',
        tasks: 'task',
        deadlines: 'deadline',
      } as const
    )[table];
    const delegate = this.prisma.client[model] as unknown as {
      findMany(a: unknown): Promise<Record<string, unknown>[]>;
    };
    const found = await delegate.findMany({
      orderBy: { id: 'asc' },
      take: EXPORT_LIMIT + 1,
    });
    const keys = found.length ? Object.keys(found[0]) : [];
    return {
      columns: keys.map((k) => ({ key: k, label: k })),
      rows: found.map((r) =>
        Object.fromEntries(keys.map((k) => [k, toCell(r[k])])),
      ),
    };
  }
}
