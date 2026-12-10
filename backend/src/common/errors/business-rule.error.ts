export interface Reason {
  code: string;
  /** Bahasa Indonesia, ditampilkan ke pengguna. */
  message: string;
  ref?: { type: string; id: string };
}

/** Pelanggaran aturan bisnis → HTTP 422 BUSINESS_RULE_VIOLATION + reasons[] (BE spec §6.3). */
export class BusinessRuleError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly reasons: Reason[] = [],
  ) {
    super(message);
    this.name = 'BusinessRuleError';
  }
}
