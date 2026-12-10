export interface AuthUser {
  id: bigint;
  email: string;
  name: string;
  userKind: string;
  /** Kode peran: DIR | CS | LEGAL | OPS | PIC_TEKNIS | FINANCE */
  roles: string[];
  roleIds: bigint[];
  sessionId: bigint;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}
