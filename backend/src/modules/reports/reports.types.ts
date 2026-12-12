export type ColType = 'text' | 'date' | 'int' | 'percent' | 'money' | 'qty';
export interface Col {
  key: string;
  label: string;
  type?: ColType;
}
export type Cell = string | number | null;
export type Row = Record<string, Cell>;
export interface ReportData {
  columns: Col[];
  rows: Row[];
}

export interface FilterDef {
  key:
    | 'from'
    | 'to'
    | 'status'
    | 'picUserId'
    | 'clientId'
    | 'party'
    | 'table'
    | 'view'
    | 'itemType';
  label: string;
  type: 'date' | 'select' | 'user' | 'client';
  options?: { value: string; label: string }[];
}

export interface ReportDef {
  code: string;
  name: string;
  description: string;
  /** Peran yang boleh membuka laporan ini (PRD, bagian Laporan dan ekspor). */
  roles: string[];
  filters: FilterDef[];
}
