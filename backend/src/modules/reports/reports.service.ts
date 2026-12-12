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
import type { AppAbility } from '../../common/authz/ability.factory';
import { AbilityFactory } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../../common/settings/settings.service';
import { ClockService } from '../../common/time/clock.service';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service';
import { buildWorkbook } from './excel';
import { PENDING_REPORTS, RAW_TABLES, REPORTS } from './reports.catalog';
import type { ReportFilterDto } from './reports.dto';
import type { Cell, ReportData, Row } from './reports.types';

const TZ = 'Asia/Jakarta';
const EXPORT_LIMIT = 50_000;
const day = (d: Date | null | undefined) =>
  d ? d.toISOString().slice(0, 10) : null;
const DAY_MS = 86_400_000;
const COMPLAINT_TYPE_LABEL: Record<string, string> = {
  kurang_qty: 'Kekurangan qty',
  kemasan_rusak: 'Kemasan rusak',
  cacat_terlihat: 'Cacat terlihat',
  cacat_tersembunyi: 'Cacat tersembunyi',
  lainnya: 'Lainnya',
};
const COMPLAINT_STATUS_LABEL: Record<string, string> = {
  baru: 'Baru',
  investigasi: 'Investigasi',
  menunggu_klien: 'Menunggu klien',
  selesai: 'Selesai',
  ditolak: 'Ditolak',
};
const QUALITY_LABEL: Record<string, string> = {
  karantina: 'Karantina',
  lulus: 'Lulus',
  ditolak: 'Ditolak',
  kedaluwarsa: 'Kedaluwarsa',
};
const OPNAME_LABEL: Record<string, string> = {
  draft: 'Draft',
  dihitung: 'Dihitung',
  disetujui: 'Disetujui',
};
const COMPLAINT_FINAL = ['selesai', 'ditolak'];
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
const INVOICE_LABEL: Record<string, string> = {
  terbit: 'Terbit',
  menunggu: 'Menunggu pembayaran',
  sebagian: 'Dibayar sebagian',
  lunas: 'Lunas',
  terlambat: 'Terlambat',
};
const INVOICE_TYPE_LABEL: Record<string, string> = {
  deposit: 'Deposit',
  uang_muka: 'Uang muka',
  pelunasan: 'Pelunasan',
  bpom: 'BPOM',
  stabilitas: 'Stabilitas',
  desain: 'Desain',
  kirim: 'Pengiriman',
  reimburse: 'Reimburse',
};
const DEPOSIT_LABEL: Record<string, string> = {
  ditagih: 'Ditagih',
  diterima: 'Diterima',
  ditahan: 'Ditahan',
  dalam_pemeriksaan: 'Dalam pemeriksaan',
  siap_kembali: 'Siap dikembalikan',
  dikembalikan: 'Dikembalikan',
  hak_perusahaan: 'Hak perusahaan',
  penyelesaian_lain: 'Penyelesaian lain',
};
/** Deposit yang masih dipegang perusahaan atas nama klien (belum kembali dan belum menjadi hak perusahaan). */
const DEPOSIT_HELD = [
  'diterima',
  'ditahan',
  'dalam_pemeriksaan',
  'siap_kembali',
];
const DEPOSIT_OPEN_REFUND = ['ditahan', 'dalam_pemeriksaan', 'siap_kembali'];
const BATCH_LABEL: Record<string, string> = {
  menunggu: 'Menunggu',
  produksi: 'Dalam produksi',
  tertunda: 'Tertunda',
  selesai: 'Selesai produksi',
  menunggu_qc: 'Menunggu QC',
  lulus: 'Lulus QC',
  gagal: 'Gagal QC',
};
const QC_LABEL: Record<string, string> = {
  menunggu: 'Menunggu',
  pemeriksaan: 'Dalam pemeriksaan',
  lulus: 'Lulus',
  tidak_lulus: 'Tidak lulus',
  ulang: 'Diperiksa ulang',
};
const PO_TYPE_LABEL: Record<string, string> = {
  sekaligus: 'Sekaligus',
  induk: 'Induk',
  parsial: 'Parsial',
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
    private readonly abilities: AbilityFactory,
    private readonly settings: SettingsService,
    private readonly pos: PurchaseOrdersService,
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
      case 'RP-05':
        return this.finance(f, user);
      case 'RP-06':
        return this.deposits(f, user);
      case 'RP-07':
        return this.production(f, user);
      case 'RP-08':
        return f.view === 'opname' ? this.opname(f, user) : this.stock(f, user);
      case 'RP-09':
        return this.complaints(f, user);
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

  /** Batas hari aging dari konfigurasi (`reports.aging_days`); nilai tak valid jatuh ke 30/60/90. */
  private async agingBuckets() {
    const raw = await this.settings.get<unknown>(
      'reports.aging_days',
      [30, 60, 90],
    );
    const ok =
      Array.isArray(raw) &&
      raw.length > 0 &&
      raw.every((n) => Number.isInteger(n) && n > 0);
    return ok ? [...(raw as number[])].sort((a, b) => a - b) : [30, 60, 90];
  }

  private agingLabel(daysOverdue: number, buckets: number[]) {
    if (daysOverdue <= 0) return 'Belum jatuh tempo';
    let prev = 0;
    for (const b of buckets) {
      if (daysOverdue <= b) return `${prev + 1}–${b} hari`;
      prev = b;
    }
    return `> ${prev} hari`;
  }

  private scope<T>(
    ability: AppAbility,
    subject: Parameters<typeof accessibleWhere>[2],
  ) {
    return accessibleWhere(ability, 'read', subject) as T;
  }

  // RP-05 ───────────────────────────────────────────────
  private async finance(
    f: ReportFilterDto,
    user: AuthUser,
  ): Promise<ReportData> {
    const ability = await this.abilities.build(user);
    const today = this.clock.today();
    const buckets = await this.agingBuckets();
    const filters: Prisma.InvoiceWhereInput[] = [
      // cakupan di level query (aturan emas #10): CS hanya invoice miliknya
      this.scope<Prisma.InvoiceWhereInput>(ability, 'Invoice'),
      { deletedAt: null, status: { notIn: ['draft', 'batal'] } },
    ];
    if (f.status) filters.push({ status: f.status });
    if (f.clientId) filters.push({ clientId: BigInt(f.clientId) });
    const range = this.dateRange(f);
    if (range) filters.push({ issueDate: range });
    const invoices = await this.prisma.client.invoice.findMany({
      where: { AND: filters },
      include: {
        po: { select: { poNo: true, totalValue: true } },
        client: { select: { legalName: true } },
      },
      orderBy: [{ issueDate: 'asc' }, { id: 'asc' }],
      take: EXPORT_LIMIT + 1,
    });
    const rows: Row[] = invoices.map((i) => {
      const open = i.outstanding.gt(0);
      const due = i.dueDate;
      const over = due
        ? Math.round((today.getTime() - due.getTime()) / DAY_MS)
        : null;
      return {
        invoiceNo: i.invoiceNo,
        po: i.po.poNo,
        client: i.client.legalName,
        type: INVOICE_TYPE_LABEL[i.invoiceType] ?? i.invoiceType,
        status: INVOICE_LABEL[i.status] ?? i.status,
        issueDate: day(i.issueDate),
        dueDate: day(due),
        poValue: i.po.totalValue.toString(),
        amount: i.amount.toString(),
        paid: i.paidAmount.toString(),
        outstanding: i.outstanding.toString(),
        daysOverdue: open && over !== null && over > 0 ? over : 0,
        aging: !open
          ? 'Lunas'
          : over === null
            ? 'Tanpa jatuh tempo'
            : this.agingLabel(over, buckets),
      };
    });
    return {
      columns: [
        { key: 'invoiceNo', label: 'No. invoice' },
        { key: 'po', label: 'PO' },
        { key: 'client', label: 'Klien' },
        { key: 'type', label: 'Jenis' },
        { key: 'status', label: 'Status' },
        { key: 'issueDate', label: 'Tanggal terbit', type: 'date' },
        { key: 'dueDate', label: 'Jatuh tempo', type: 'date' },
        { key: 'poValue', label: 'Nilai PO (Rp)', type: 'money' },
        { key: 'amount', label: 'Nilai invoice (Rp)', type: 'money' },
        { key: 'paid', label: 'Dibayar terverifikasi (Rp)', type: 'money' },
        { key: 'outstanding', label: 'Sisa tagihan (Rp)', type: 'money' },
        { key: 'daysOverdue', label: 'Hari lewat jatuh tempo', type: 'int' },
        { key: 'aging', label: 'Aging piutang' },
      ],
      rows,
    };
  }

  // RP-06 ───────────────────────────────────────────────
  private async deposits(
    f: ReportFilterDto,
    user: AuthUser,
  ): Promise<ReportData> {
    const ability = await this.abilities.build(user);
    const today = this.clock.today();
    const filters: Prisma.DepositWhereInput[] = [
      this.scope<Prisma.DepositWhereInput>(ability, 'Deposit'),
      { deletedAt: null },
    ];
    if (f.status) filters.push({ status: f.status });
    if (f.clientId)
      filters.push({ masterPo: { clientId: BigInt(f.clientId) } });
    const list = await this.prisma.client.deposit.findMany({
      where: { AND: filters },
      include: {
        masterPo: {
          select: { poNo: true, client: { select: { legalName: true } } },
        },
        invoice: { select: { invoiceNo: true } },
      },
      orderBy: [{ id: 'asc' }],
      take: EXPORT_LIMIT + 1,
    });
    const rows: Row[] = list.map((d) => ({
      client: d.masterPo.client.legalName,
      po: d.masterPo.poNo,
      invoiceNo: d.invoice?.invoiceNo ?? null,
      amount: d.amount.toString(),
      status: DEPOSIT_LABEL[d.status] ?? d.status,
      held: DEPOSIT_HELD.includes(d.status) ? 'Ya' : 'Tidak',
      receivedDate: day(d.receivedDate),
      completedDate: day(d.commitmentCompletedDate),
      refundDue: day(d.refundDueDate),
      daysToRefund:
        d.refundDueDate && DEPOSIT_OPEN_REFUND.includes(d.status)
          ? Math.round((d.refundDueDate.getTime() - today.getTime()) / DAY_MS)
          : null,
    }));
    return {
      columns: [
        { key: 'client', label: 'Klien' },
        { key: 'po', label: 'PO Induk' },
        { key: 'invoiceNo', label: 'No. invoice Deposit' },
        { key: 'amount', label: 'Nilai Deposit (Rp)', type: 'money' },
        { key: 'status', label: 'Status' },
        { key: 'held', label: 'Dikuasai perusahaan' },
        { key: 'receivedDate', label: 'Tanggal diterima', type: 'date' },
        { key: 'completedDate', label: 'Komitmen selesai', type: 'date' },
        { key: 'refundDue', label: 'Jatuh tempo pengembalian', type: 'date' },
        {
          key: 'daysToRefund',
          label: 'Sisa hari pengembalian (negatif = terlewat)',
          type: 'int',
        },
      ],
      rows,
    };
  }

  // RP-07 ───────────────────────────────────────────────
  private async production(
    f: ReportFilterDto,
    user: AuthUser,
  ): Promise<ReportData> {
    const ability = await this.abilities.build(user);
    const filters: Prisma.ProductionBatchWhereInput[] = [
      this.scope<Prisma.ProductionBatchWhereInput>(ability, 'ProductionBatch'),
      { deletedAt: null },
    ];
    if (f.status) filters.push({ status: f.status });
    if (f.clientId)
      filters.push({
        productionRecord: { poItem: { po: { clientId: BigInt(f.clientId) } } },
      });
    const range = this.dateRange(f);
    if (range) filters.push({ productionDate: range });
    const batches = await this.prisma.client.productionBatch.findMany({
      where: { AND: filters },
      include: {
        product: { select: { name: true } },
        qcRecordsByBatch: {
          where: { deletedAt: null },
          orderBy: { attemptNo: 'desc' },
          select: { attemptNo: true, status: true, qcDate: true },
        },
        productionRecord: {
          select: {
            poItem: {
              select: {
                parentItemId: true,
                po: {
                  select: {
                    poNo: true,
                    poType: true,
                    parentPoId: true,
                    parentPo: { select: { poNo: true } },
                    client: { select: { legalName: true } },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: [{ id: 'asc' }],
      take: EXPORT_LIMIT + 1,
    });
    // Sisa komitmen PO Induk per item (dihitung sistem, sama dengan tab komitmen PO), sekali per PO Induk.
    const commitments = new Map<
      bigint,
      Awaited<ReturnType<PurchaseOrdersService['commitment']>>
    >();
    for (const b of batches) {
      const parent = b.productionRecord.poItem.po.parentPoId;
      if (parent && !commitments.has(parent))
        commitments.set(
          parent,
          await this.pos.commitment(this.prisma.client, parent),
        );
    }
    const rows: Row[] = batches.map((b) => {
      const { po, parentItemId } = b.productionRecord.poItem;
      const last = b.qcRecordsByBatch[0];
      const remaining =
        po.parentPoId && parentItemId
          ? commitments
              .get(po.parentPoId)
              ?.find((c) => c.itemId === parentItemId)?.remaining
          : undefined;
      return {
        batchNo: b.batchNo,
        po: po.poNo,
        poType: PO_TYPE_LABEL[po.poType] ?? po.poType,
        parentPo: po.parentPo?.poNo ?? null,
        client: po.client.legalName,
        product: b.product.name,
        productionDate: day(b.productionDate),
        status: BATCH_LABEL[b.status] ?? b.status,
        qtyPlanned: b.qtyPlanned.toString(),
        qtyActual: b.qtyActual?.toString() ?? null,
        qtyDiff: b.qtyActual
          ? b.qtyActual.minus(b.qtyPlanned).toString()
          : null,
        qcAttempts: b.qcRecordsByBatch.length,
        qcLast: last ? (QC_LABEL[last.status] ?? last.status) : null,
        qcDate: day(last?.qcDate),
        commitmentRemaining: remaining?.toString() ?? null,
      };
    });
    return {
      columns: [
        { key: 'batchNo', label: 'No. Batch' },
        { key: 'po', label: 'PO' },
        { key: 'poType', label: 'Jenis PO' },
        { key: 'parentPo', label: 'PO Induk' },
        { key: 'client', label: 'Klien' },
        { key: 'product', label: 'Produk' },
        { key: 'productionDate', label: 'Tanggal produksi', type: 'date' },
        { key: 'status', label: 'Status Batch' },
        { key: 'qtyPlanned', label: 'Qty rencana', type: 'qty' },
        { key: 'qtyActual', label: 'Qty aktual', type: 'qty' },
        { key: 'qtyDiff', label: 'Selisih (aktual − rencana)', type: 'qty' },
        { key: 'qcAttempts', label: 'Percobaan QC', type: 'int' },
        { key: 'qcLast', label: 'Hasil QC terakhir' },
        { key: 'qcDate', label: 'Tanggal QC terakhir', type: 'date' },
        {
          key: 'commitmentRemaining',
          label: 'Sisa komitmen PO Induk (item ini)',
          type: 'qty',
        },
      ],
      rows,
    };
  }

  // RP-08 ───────────────────────────────────────────────
  /** Nama, satuan, dan penanda kemasan khusus untuk lot (item bersifat polimorfik: bahan baku atau kemasan). */
  private async itemInfo(
    lots: { itemType: string; itemId: bigint }[],
  ): Promise<
    Map<
      string,
      { code: string; name: string; uom: string | null; client: string | null }
    >
  > {
    const db = this.prisma.client;
    const ids = (t: string) => [
      ...new Set(lots.filter((l) => l.itemType === t).map((l) => l.itemId)),
    ];
    const [raws, packs] = await Promise.all([
      db.rawMaterial.findMany({
        where: { id: { in: ids('raw_material') } },
        select: { id: true, code: true, name: true, uom: true },
      }),
      db.packagingItem.findMany({
        where: { id: { in: ids('packaging') } },
        select: {
          id: true,
          code: true,
          name: true,
          isClientSpecific: true,
          client: { select: { legalName: true } },
        },
      }),
    ]);
    const m = new Map<
      string,
      { code: string; name: string; uom: string | null; client: string | null }
    >();
    for (const r of raws)
      m.set(`raw_material:${r.id}`, {
        code: r.code,
        name: r.name,
        uom: r.uom,
        client: null,
      });
    for (const p of packs)
      m.set(`packaging:${p.id}`, {
        code: p.code,
        name: p.name,
        uom: null,
        client: p.isClientSpecific
          ? (p.client?.legalName ?? 'Khusus klien')
          : null,
      });
    return m;
  }

  private itemTypeWhere(f: ReportFilterDto): Prisma.InventoryBatchWhereInput {
    if (f.itemType === 'raw_material') return { itemType: 'raw_material' };
    if (f.itemType === 'packaging') return { itemType: 'packaging' };
    if (f.itemType === 'packaging_client') return { itemType: 'packaging' };
    return {};
  }

  private async stock(f: ReportFilterDto, user: AuthUser): Promise<ReportData> {
    if (f.status && !(f.status in QUALITY_LABEL))
      throw new BadRequestException('Status mutu lot tidak dikenal.');
    const ability = await this.abilities.build(user);
    const today = this.clock.today();
    const lots = await this.prisma.client.inventoryBatch.findMany({
      where: {
        AND: [
          this.scope<Prisma.InventoryBatchWhereInput>(
            ability,
            'InventoryBatch',
          ),
          { deletedAt: null },
          this.itemTypeWhere(f),
          ...(f.status ? [{ qualityStatus: f.status }] : []),
        ],
      },
      include: { location: { select: { name: true } } },
      orderBy: [{ id: 'asc' }],
      take: EXPORT_LIMIT + 1,
    });
    const info = await this.itemInfo(lots);
    const rows: Row[] = [];
    for (const l of lots) {
      const it = info.get(`${l.itemType}:${l.itemId}`);
      if (f.itemType === 'packaging_client' && !it?.client) continue;
      rows.push({
        itemType: l.itemType === 'raw_material' ? 'Bahan baku' : 'Kemasan',
        code: it?.code ?? null,
        item: it?.name ?? `#${l.itemId}`,
        clientSpecific: it?.client ?? null,
        supplierLot: l.supplierLotNo,
        location: l.location?.name ?? null,
        quality: QUALITY_LABEL[l.qualityStatus] ?? l.qualityStatus,
        qtyOnHand: l.qtyOnHand.toString(),
        qtyAllocated: l.qtyAllocated.toString(),
        qtyAvailable: l.qtyOnHand.minus(l.qtyAllocated).toString(),
        receivedDate: day(l.receivedDate),
        expiryDate: day(l.expiryDate),
        daysToExpiry: l.expiryDate
          ? Math.round((l.expiryDate.getTime() - today.getTime()) / DAY_MS)
          : null,
      });
    }
    return {
      columns: [
        { key: 'itemType', label: 'Jenis' },
        { key: 'code', label: 'Kode' },
        { key: 'item', label: 'Barang' },
        { key: 'clientSpecific', label: 'Kemasan khusus klien' },
        { key: 'supplierLot', label: 'Lot pemasok' },
        { key: 'location', label: 'Lokasi' },
        { key: 'quality', label: 'Status mutu' },
        { key: 'qtyOnHand', label: 'Saldo', type: 'qty' },
        { key: 'qtyAllocated', label: 'Teralokasi', type: 'qty' },
        { key: 'qtyAvailable', label: 'Tersedia', type: 'qty' },
        { key: 'receivedDate', label: 'Tanggal terima', type: 'date' },
        { key: 'expiryDate', label: 'Kedaluwarsa', type: 'date' },
        { key: 'daysToExpiry', label: 'Sisa hari ke kedaluwarsa', type: 'int' },
      ],
      rows,
    };
  }

  private async opname(
    f: ReportFilterDto,
    user: AuthUser,
  ): Promise<ReportData> {
    if (f.status && !(f.status in OPNAME_LABEL))
      throw new BadRequestException('Status opname tidak dikenal.');
    const ability = await this.abilities.build(user);
    const lines = await this.prisma.client.stockOpnameLine.findMany({
      where: {
        AND: [
          this.scope<Prisma.StockOpnameLineWhereInput>(
            ability,
            'StockOpnameLine',
          ),
          { deletedAt: null },
          {
            stockOpname: {
              deletedAt: null,
              ...(f.status ? { status: f.status } : {}),
            },
          },
          { inventoryBatch: this.itemTypeWhere(f) },
        ],
      },
      include: {
        stockOpname: {
          select: {
            id: true,
            opnameDate: true,
            status: true,
            location: { select: { name: true } },
          },
        },
        inventoryBatch: {
          select: { itemType: true, itemId: true, supplierLotNo: true },
        },
      },
      orderBy: [{ stockOpnameId: 'asc' }, { id: 'asc' }],
      take: EXPORT_LIMIT + 1,
    });
    const info = await this.itemInfo(lines.map((l) => l.inventoryBatch));
    const rows: Row[] = [];
    for (const l of lines) {
      const it = info.get(
        `${l.inventoryBatch.itemType}:${l.inventoryBatch.itemId}`,
      );
      if (f.itemType === 'packaging_client' && !it?.client) continue;
      rows.push({
        opnameId: String(l.stockOpname.id),
        opnameDate: day(l.stockOpname.opnameDate),
        location: l.stockOpname.location?.name ?? null,
        status: OPNAME_LABEL[l.stockOpname.status] ?? l.stockOpname.status,
        item: it?.name ?? `#${l.inventoryBatch.itemId}`,
        supplierLot: l.inventoryBatch.supplierLotNo,
        qtySystem: l.qtySystem.toString(),
        qtyCounted: l.qtyCounted?.toString() ?? null,
        variance: l.variance?.toString() ?? null,
      });
    }
    return {
      columns: [
        { key: 'opnameId', label: 'No. opname' },
        { key: 'opnameDate', label: 'Tanggal opname', type: 'date' },
        { key: 'location', label: 'Lokasi' },
        { key: 'status', label: 'Status opname' },
        { key: 'item', label: 'Barang' },
        { key: 'supplierLot', label: 'Lot pemasok' },
        { key: 'qtySystem', label: 'Qty sistem', type: 'qty' },
        { key: 'qtyCounted', label: 'Qty hitung', type: 'qty' },
        { key: 'variance', label: 'Selisih', type: 'qty' },
      ],
      rows,
    };
  }

  // RP-09 ───────────────────────────────────────────────
  private async complaints(
    f: ReportFilterDto,
    user: AuthUser,
  ): Promise<ReportData> {
    const ability = await this.abilities.build(user);
    const today = this.clock.today();
    const filters: Prisma.ComplaintWhereInput[] = [
      this.scope<Prisma.ComplaintWhereInput>(ability, 'Complaint'),
      { deletedAt: null },
    ];
    if (f.status) filters.push({ status: f.status });
    if (f.clientId) filters.push({ clientId: BigInt(f.clientId) });
    const range = this.dateRange(f);
    if (range) filters.push({ reportedDate: range });
    const rows = await this.prisma.client.complaint.findMany({
      where: { AND: filters },
      include: {
        client: { select: { legalName: true } },
        po: { select: { poNo: true } },
        batch: { select: { batchNo: true } },
      },
      orderBy: [{ reportedDate: 'asc' }, { id: 'asc' }],
      take: EXPORT_LIMIT + 1,
    });
    const days = (a: Date, b: Date) =>
      Math.round((b.getTime() - a.getTime()) / DAY_MS);
    return {
      columns: [
        { key: 'ticketNo', label: 'No. tiket' },
        { key: 'client', label: 'Klien' },
        { key: 'po', label: 'PO' },
        { key: 'batch', label: 'Batch' },
        { key: 'type', label: 'Jenis' },
        { key: 'reportedDate', label: 'Tanggal dilaporkan', type: 'date' },
        { key: 'withinClaim', label: 'Dalam batas klaim' },
        { key: 'status', label: 'Status' },
        { key: 'resolvedDate', label: 'Tanggal selesai', type: 'date' },
        {
          key: 'daysToResolve',
          label: 'Waktu penyelesaian (hari)',
          type: 'int',
        },
        { key: 'daysOpen', label: 'Umur tiket terbuka (hari)', type: 'int' },
      ],
      rows: rows.map((c) => ({
        ticketNo: c.ticketNo,
        client: c.client.legalName,
        po: c.po?.poNo ?? null,
        batch: c.batch?.batchNo ?? null,
        type: COMPLAINT_TYPE_LABEL[c.type] ?? c.type,
        reportedDate: day(c.reportedDate),
        withinClaim: c.withinClaimWindow ? 'Ya' : 'Tidak',
        status: COMPLAINT_STATUS_LABEL[c.status] ?? c.status,
        resolvedDate: day(c.resolvedDate),
        daysToResolve:
          c.status === 'selesai' && c.resolvedDate
            ? days(c.reportedDate, c.resolvedDate)
            : null,
        daysOpen: COMPLAINT_FINAL.includes(c.status)
          ? null
          : days(c.reportedDate, today),
      })),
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
