import { readFileSync } from 'node:fs';
import { Prisma } from '../../generated/prisma/client';
import { MODEL_TABLES } from './model-tables';
import {
  ACTION_MAP,
  MODULE_SUBJECTS,
  REFERENCE_READ_SUBJECTS,
  VIRTUAL_SUBJECTS,
} from './modules';

describe('peta modul → subject CASL', () => {
  it('setiap subject non-virtual adalah nama model Prisma yang nyata (salah ketik = izin tidak pernah berlaku)', () => {
    const models = new Set(Object.keys(Prisma.ModelName));
    const all = [
      ...Object.values(MODULE_SUBJECTS).flat(),
      ...REFERENCE_READ_SUBJECTS,
    ].filter((s) => !VIRTUAL_SUBJECTS.has(s));
    expect(all.filter((s) => !models.has(s))).toEqual([]);
  });

  it('MODEL_TABLES (generated) mencakup semua model Prisma; jalankan scripts/generate-meta.py bila gagal', () => {
    expect(Object.keys(MODEL_TABLES).sort()).toEqual(
      Object.keys(Prisma.ModelName).sort(),
    );
  });

  it('`manage` tidak memberi hapus permanen (BR-21)', () => {
    expect(ACTION_MAP.manage).not.toContain('delete');
  });

  it('menu per peran di seed hanya memuat modul yang dikenal dan tidak memberi aksi CASL', () => {
    const seed = readFileSync(`${__dirname}/../../../prisma/seed.ts`, 'utf8');
    const block = seed.slice(
      seed.indexOf('const MENU'),
      seed.indexOf('const ACTION'),
    );
    const modules = [...block.matchAll(/'(\w+)'/g)].map((m) => m[1]);
    expect(modules.length).toBeGreaterThan(40);
    const unknown = modules.filter(
      (m) => !(m in MODULE_SUBJECTS) && !/^[A-Z_]+$/.test(m),
    );
    expect(unknown).toEqual([]);
    expect(ACTION_MAP.menu).toEqual([]);
  });

  it('menu per peran di seed hanya memuat modul yang peran itu punya izinnya di MATRIX (tanpa menu tanpa akses)', () => {
    const seed = readFileSync(`${__dirname}/../../../prisma/seed.ts`, 'utf8');
    const roles = ['DIR', 'CS', 'LEGAL', 'OPS', 'PIC_TEKNIS', 'FINANCE'];
    const matrixBlock = seed.slice(
      seed.indexOf('const MATRIX'),
      seed.indexOf('const MENU'),
    );
    const cells = new Map<string, string[]>();
    for (const m of matrixBlock.matchAll(/^\s{2}(\w+): \[(.*?)\]/gm))
      cells.set(
        m[1],
        [...m[2].matchAll(/'([^']*)'/g)].map((c) => c[1]),
      );
    const menuBlock = seed.slice(
      seed.indexOf('const MENU'),
      seed.indexOf('const ACTION'),
    );
    const orphan: string[] = [];
    for (const m of menuBlock.matchAll(/^\s{2}(\w+): \[(.*?)\],/gms)) {
      const roleIdx = roles.indexOf(m[1]);
      for (const mod of m[2].matchAll(/'(\w+)'/g))
        if ((cells.get(mod[1]) ?? [])[roleIdx] === '-' || !cells.has(mod[1]))
          orphan.push(`${m[1]}:${mod[1]}`);
    }
    expect(orphan).toEqual([]);
  });

  it('semua module di seed role_permissions terpetakan', () => {
    const seed = readFileSync(`${__dirname}/../../../prisma/seed.ts`, 'utf8');
    const block = seed.slice(
      seed.indexOf('const MATRIX'),
      seed.indexOf('const MENU'),
    );
    const modules = [...block.matchAll(/^\s{2}(\w+): \[/gm)].map((m) => m[1]);
    expect(modules.length).toBeGreaterThan(15);
    expect(modules.filter((m) => !(m in MODULE_SUBJECTS))).toEqual([]);
  });
});
