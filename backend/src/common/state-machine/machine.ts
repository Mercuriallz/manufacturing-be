import { ForbiddenException } from '@nestjs/common';
import { BusinessRuleError, Reason } from '../errors/business-rule.error';

/** Hasil guard: `true` bila lolos, atau daftar alasan blokir (bahasa Indonesia) bila gagal. */
export type GuardResult = true | Reason[];

export interface TransitionDef<S extends string, C> {
  to: S;
  /** Bila ada dan false, aksi tidak relevan untuk record ini: tidak ditawarkan dan ditolak seperti aksi yang tidak ada (bukan "diblokir"). */
  applies?: (ctx: C) => boolean;
  /** Aturan bisnis yang harus terpenuhi. Mengembalikan alasan, bukan sekadar false, agar UI bisa menjelaskannya. */
  guard?: (ctx: C) => GuardResult | Promise<GuardResult>;
  /** Izin CASL yang dibutuhkan untuk aksi ini (mis. { action: 'approve', subject: 'PurchaseOrder' }). */
  permission?: { action: string; subject: string };
  /** Kode & pesan error 422 bila guard gagal (mis. PRODUCTION_NOT_READY). */
  blockedCode?: string;
  blockedMessage?: string;
}

export type MachineDef<S extends string, C> = {
  [K in S]?: Record<string, TransitionDef<S, C>>;
};

export interface Can {
  can(action: string, subject: string): boolean;
}

export interface AvailableTransition<S extends string> {
  action: string;
  to: S;
  /** false bila guard gagal; `reasons` menjelaskan kenapa tombol harus dinonaktifkan. */
  allowed: boolean;
  reasons: Reason[];
}

export class Machine<S extends string, C> {
  constructor(
    readonly name: string,
    private readonly def: MachineDef<S, C>,
  ) {}

  /** Izin yang diminta transisi (untuk pemeriksaan scope pada record). Undefined bila aksi tidak ada atau tanpa izin. */
  permissionOf(state: S, action: string) {
    return this.def[state]?.[action]?.permission;
  }

  /** Semua aksi yang terdefinisi pada state ini (tanpa memeriksa izin/guard). */
  actionsFor(state: S): string[] {
    return Object.keys(this.def[state] ?? {});
  }

  private permitted(t: TransitionDef<S, C>, ability?: Can) {
    return (
      !t.permission ||
      !ability ||
      ability.can(t.permission.action, t.permission.subject)
    );
  }

  private async evaluate(t: TransitionDef<S, C>, ctx: C): Promise<Reason[]> {
    if (!t.guard) return [];
    const r = await t.guard(ctx);
    return r === true ? [] : r;
  }

  /** Aksi yang boleh dilihat user pada state ini. Aksi tanpa izin disembunyikan; aksi yang diblokir guard tetap ada dengan alasannya. */
  async available(
    state: S,
    ctx: C,
    ability?: Can,
  ): Promise<AvailableTransition<S>[]> {
    const out: AvailableTransition<S>[] = [];
    for (const [action, t] of Object.entries<TransitionDef<S, C>>(
      this.def[state] ?? {},
    )) {
      if (t.applies && !t.applies(ctx)) continue;
      if (!this.permitted(t, ability)) continue;
      const reasons = await this.evaluate(t, ctx);
      out.push({ action, to: t.to, allowed: reasons.length === 0, reasons });
    }
    return out;
  }

  /** Validasi satu transisi; mengembalikan state tujuan atau melempar 403 (tanpa izin) / 422 (tidak valid atau guard gagal). */
  async resolve(state: S, action: string, ctx: C, ability?: Can): Promise<S> {
    const found = this.def[state]?.[action];
    const t =
      found && (!found.applies || found.applies(ctx)) ? found : undefined;
    if (!t) {
      throw new BusinessRuleError(
        'INVALID_TRANSITION',
        `Aksi "${action}" tidak dapat dilakukan pada status "${state}".`,
        [
          {
            code: 'INVALID_TRANSITION',
            message: `Aksi "${action}" tidak tersedia pada status "${state}".`,
          },
        ],
      );
    }
    if (!this.permitted(t, ability))
      throw new ForbiddenException('Anda tidak berhak melakukan aksi ini.');
    const reasons = await this.evaluate(t, ctx);
    if (reasons.length) {
      throw new BusinessRuleError(
        t.blockedCode ?? 'TRANSITION_BLOCKED',
        t.blockedMessage ??
          'Aksi tidak dapat dilakukan karena aturan bisnis belum terpenuhi.',
        reasons,
      );
    }
    return t.to;
  }
}

/** Definisikan state machine entitas (BE spec §6.1). Status hanya boleh berubah lewat `Machine.resolve`. */
export function defineMachine<S extends string, C>(
  name: string,
  def: MachineDef<S, C>,
): Machine<S, C> {
  return new Machine(name, def);
}
