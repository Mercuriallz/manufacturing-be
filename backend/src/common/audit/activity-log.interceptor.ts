import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable, mergeMap } from 'rxjs';
import { requestContext } from '../context/request-context';
import { ActivityLogService } from './activity-log.service';
import { AUDIT_KEY, AuditMeta, SKIP_AUDIT_KEY } from './audit.decorators';

const WRITE_VERBS: Record<string, string> = {
  POST: 'create',
  PUT: 'update',
  PATCH: 'update',
  DELETE: 'delete',
};

const toId = (v: unknown): bigint | undefined => {
  if (typeof v === 'bigint') return v;
  if (
    (typeof v === 'string' || typeof v === 'number') &&
    /^\d+$/.test(String(v))
  )
    return BigInt(v);
  return undefined;
};

/**
 * Mencatat setiap request tulis yang sukses ke activity_logs (BE spec §13): user, entitas, aksi, diff, request id.
 * Controller menandai entitas dengan @Audit({ entityType }). Bila service sudah menulis entri semantik
 * (ActivityLogService.record), entri generik dilewati. Request tulis tanpa @Audit dan tanpa @SkipAudit
 * dicatat dengan entityType dari path, selama id entitasnya dapat ditentukan.
 */
@Injectable()
export class ActivityLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger(ActivityLogInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly activity: ActivityLogService,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const verb = WRITE_VERBS[req.method];
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (
      !verb ||
      this.reflector.getAllAndOverride<boolean>(SKIP_AUDIT_KEY, targets)
    )
      return next.handle();
    const meta = this.reflector.getAllAndOverride<AuditMeta | undefined>(
      AUDIT_KEY,
      targets,
    );

    return next.handle().pipe(
      mergeMap(async (body: unknown) => {
        try {
          await this.log(req, verb, meta, body);
        } catch (err) {
          // Perubahan bisnis sudah commit; kegagalan log tidak boleh membatalkan respons, tapi harus terlihat.
          this.logger.error(
            { err: err as Error, path: req.path },
            'Gagal menulis activity log',
          );
        }
        return body;
      }),
    );
  }

  private async log(
    req: Request,
    verb: string,
    meta: AuditMeta | undefined,
    body: unknown,
  ) {
    const store = requestContext.get();
    if (store?.activityLogged) return;

    const entityType =
      meta?.entityType ?? req.path.replace(/^\/?api\/v\d+\//, '').split('/')[0];
    const params = req.params as Record<string, unknown>;
    const asRecord =
      body && typeof body === 'object'
        ? (body as Record<string, unknown>)
        : undefined;
    const entityId =
      toId(params.id) ??
      toId(asRecord?.id) ??
      toId((asRecord?.data as Record<string, unknown> | undefined)?.id);
    if (entityId === undefined) {
      this.logger.warn(
        { path: req.path, method: req.method },
        'Activity log dilewati: id entitas tidak dapat ditentukan',
      );
      return;
    }
    await this.activity.record({
      entityType,
      entityId,
      action: meta?.action ?? `${entityType}.${verb}`,
      before: store?.before,
      after: asRecord,
    });
  }
}
