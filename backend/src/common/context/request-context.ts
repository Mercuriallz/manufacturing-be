import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestStore {
  requestId?: string;
  userId?: bigint;
  ip?: string;
  /** Sudah ada entri activity_log semantik untuk request ini. */
  activityLogged?: boolean;
  /** Snapshot sebelum perubahan, diisi service lewat ActivityLogService.captureBefore(). */
  before?: unknown;
}

const storage = new AsyncLocalStorage<RequestStore>();

/** Konteks per request (user, request id), dipakai Prisma extension untuk created_by/updated_by dan audit log. */
export const requestContext = {
  run<T>(store: RequestStore, fn: () => T): T {
    return storage.run(store, fn);
  },
  get(): RequestStore | undefined {
    return storage.getStore();
  },
  setUser(userId: bigint | undefined) {
    const s = storage.getStore();
    if (s) s.userId = userId;
  },
};
