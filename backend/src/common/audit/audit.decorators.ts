import { SetMetadata } from '@nestjs/common';

export const AUDIT_KEY = 'audit_meta';
export const SKIP_AUDIT_KEY = 'skip_audit';

export interface AuditMeta {
  /** Nama entitas di activity_logs.entity_type. Konvensi: nama tabel (mis. `clients`), sama dengan tasks.entity_type. */
  entityType: string;
  /** Aksi semantik (mis. `client.created`). Bila kosong: `<entityType>.create|update|delete`. */
  action?: string;
}

/** Tandai controller/handler agar request tulisnya dicatat ke activity_logs. */
export const Audit = (meta: AuditMeta) => SetMetadata(AUDIT_KEY, meta);
/** Lewati pencatatan generik (mis. login/logout). */
export const SkipAudit = () => SetMetadata(SKIP_AUDIT_KEY, true);
